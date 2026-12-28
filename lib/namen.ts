/**
 * Names and e-mail addresses of the participants (2.99.0, docs/namen-plan.md). Shared by both diensten, like the
 * Gmail account: they use one flow and one key (lib/stroomBericht.ts).
 *
 * Each dienst works either with codenamen (the verzendlijst goes out readable and the flow finds the addresses in
 * its Excel list) or with names (the app has the addresses, and what goes out is encrypted). The planner fills in
 * the names at any time; nothing changes until the beheerder switches the dienst over (`stapOver`), and that can
 * be undone (`terugNaarCodenamen`). An address never reaches a participant's screen (app/api/adresLek.test.ts).
 * The name and address of somebody who left are erased after BEWAAR_MAANDEN, or sooner by hand (lib/namenWissen.ts).
 */

import { addMonths, format, parseISO } from 'date-fns';
import { db } from '@/db/client';
import { schermNaam, standSleutel, VAN_DIENST_SQL, vervangNamen, vrijeCodenaam, zetCodenamenTerug, zetNamen, type NaamDienst } from '@/db/namenZetten';
import { isUniqueViolation } from './api-errors';
import { leesInstelling, zetInstelling } from './appSettings';
import { writeAuditLog } from './auditLog';
import { localIsoDate } from './localDate';
import { controleerAdres, controleerNaam } from './persoonNaam';

export type { NaamDienst };

export function metNamen(dienst: NaamDienst): boolean {
  return leesInstelling(standSleutel(dienst)) === 'NAMEN';
}

export interface Persoon {
  person_id: string;
  /** What the screens show now: the codenaam, or the name once the dienst works with names. */
  codenaam: string;
  schuilnaam: string | null;
  voornaam: string | null;
  achternaam: string | null;
  email: string | null;
  /** In a pool of the dienst now or later: these need a name and an address before the dienst can switch. */
  doet_mee: boolean;
  /** The name as the screens show it once the dienst works with names: "(staf)" or "(AIOS)" behind it when the other dienst has it too (2.101.0). */
  scherm_naam: string | null;
  /** The day the name and address are erased by themselves (2.100.0); null while they take part or when there is nothing to erase. */
  wissen_op: string | null;
}

/** How long a name and address stay after somebody left: the user's choice (2.100.0). */
export const BEWAAR_MAANDEN = 24;

/**
 * The last day each person took part: the end of their last membership or their last dienst, or the day the
 * planner last changed or removed a membership when that was later. So a wrong end date typed today erases nobody.
 */
function laatsteDagen(): Map<string, string> {
  const rijen = db
    .prepare(
      `SELECT person_id, MAX(dag) AS dag FROM (
         SELECT person_id, geldig_tot AS dag FROM dienstrooster_pool_membership
         UNION ALL SELECT a.person_id, s.datum FROM dienstrooster_assignment a JOIN dienstrooster_shift_slot s ON s.id = a.slot_id
         UNION ALL SELECT COALESCE(json_extract(nieuw_json, '$.person_id'), json_extract(oud_json, '$.person_id')), substr(tijdstip, 1, 10)
           FROM dienstrooster_audit_log WHERE entiteit = 'pool_membership'
         UNION ALL SELECT id, substr(aangemaakt_op, 1, 10) FROM dienstrooster_person
       ) GROUP BY person_id`
    )
    .all() as Array<{ person_id: string | null; dag: string }>;
  return new Map(rijen.flatMap((r) => (r.person_id ? [[r.person_id, r.dag]] : [])));
}

const heeftGegevens = (p: Pick<Persoon, 'voornaam' | 'achternaam' | 'email'>) => Boolean(p.voornaam || p.achternaam || p.email);

export function personen(dienst: NaamDienst): Persoon[] {
  const rijen = db
    .prepare(
      `SELECT p.id AS person_id, p.codenaam, p.schuilnaam, p.voornaam, p.achternaam, p.email,
         p.actief = 1 AND EXISTS (
           SELECT 1 FROM dienstrooster_pool_membership m JOIN dienstrooster_pool q ON q.id = m.pool_id
           WHERE m.person_id = p.id AND q.type = ? AND m.geldig_tot >= ?) AS doet_mee
       FROM dienstrooster_person p WHERE ${VAN_DIENST_SQL} ORDER BY p.codenaam COLLATE NOCASE`
    )
    .all(dienst, localIsoDate(), dienst) as Array<Omit<Persoon, 'doet_mee' | 'wissen_op' | 'scherm_naam'> & { doet_mee: number }>;
  const laatste = rijen.some((r) => !r.doet_mee) ? laatsteDagen() : null;
  return rijen.map((r) => ({
    ...r,
    doet_mee: r.doet_mee === 1,
    scherm_naam: r.voornaam && r.achternaam ? schermNaam(db, dienst, r.person_id, `${r.voornaam} ${r.achternaam}`) : null,
    wissen_op: !r.doet_mee && laatste && heeftGegevens(r) ? wisDag(laatste.get(r.person_id)!) : null,
  }));
}

const wisDag = (laatsteDag: string) => format(addMonths(parseISO(laatsteDag), BEWAAR_MAANDEN), 'yyyy-MM-dd');

export const isCompleet = (p: Pick<Persoon, 'voornaam' | 'achternaam' | 'email'>) => Boolean(p.voornaam && p.achternaam && p.email);

export type NaamFout = { ok: false; status: number; code: string; melding: string };
const fout = (status: number, code: string, melding: string): NaamFout => ({ ok: false, status, code, melding });

/**
 * Somebody else of this dienst with this name (whatever its capitals), also when it is filled in but not in use yet.
 * The other dienst's people do not count (2.101.0): this planner cannot see or change them, so a refusal led nowhere.
 * That the name is there too does show, by what schermNaam puts behind it.
 */
export function metDezeNaam(dienst: NaamDienst, naam: string, behalve: string | null = null): { id: string } | undefined {
  return db
    .prepare(
      `SELECT p.id FROM dienstrooster_person p
       WHERE p.id IS NOT ? AND (p.codenaam = ? COLLATE NOCASE OR p.voornaam || ' ' || p.achternaam = ? COLLATE NOCASE) AND ${VAN_DIENST_SQL} LIMIT 1`
    )
    .get(behalve, naam, naam, dienst) as { id: string } | undefined;
}

/** Whether this codenaam is kept for somebody who goes by their name now: they get it back (2.100.0). */
export function codenaamBewaard(codenaam: string, behalve: string | null = null): boolean {
  return Boolean(db.prepare('SELECT 1 FROM dienstrooster_person WHERE schuilnaam = ? COLLATE NOCASE AND id IS NOT ?').get(codenaam, behalve));
}
export const CODENAAM_BEWAARD = 'Deze codenaam is nog van iemand die nu met een naam in de app staat. Kies een andere codenaam.';

/** The participant of this dienst with this address. Per dienst: an AIOS who becomes staff is two people here. */
export function metDitAdres(dienst: NaamDienst, email: string, behalve: string | null = null): { id: string; codenaam: string } | undefined {
  return db
    .prepare(`SELECT p.id, p.codenaam FROM dienstrooster_person p WHERE p.id IS NOT ? AND p.email = ? AND ${VAN_DIENST_SQL} LIMIT 1`)
    .get(behalve, email.trim().toLowerCase(), dienst) as { id: string; codenaam: string } | undefined;
}

export const NAAM_BESTAAT = 'Er is al iemand met deze naam. Is het iemand anders? Zet dan een voorletter achter de voornaam, zoals Anna M.';

/**
 * Saves what the planner typed for one person. While the dienst works with codenamen everything may still be
 * empty; with names the screens and the mail need all three, and a new name shows at once.
 */
export function bewaarPersoon(
  dienst: NaamDienst,
  personId: string,
  invoer: { voornaam: unknown; achternaam: unknown; email: unknown },
  actorId: string
): { ok: true; persoon: Persoon } | NaamFout {
  const oud = personen(dienst).find((p) => p.person_id === personId);
  if (!oud) return fout(404, 'PERSON_NOT_FOUND', 'Persoon niet gevonden.');
  const namen = metNamen(dienst);
  const leeg = (v: unknown) => v === undefined || v === null || (typeof v === 'string' && v.trim() === '');

  let voornaam: string | null = null;
  let achternaam: string | null = null;
  let email: string | null = null;
  if (namen || !leeg(invoer.voornaam) || !leeg(invoer.achternaam)) {
    const naam = controleerNaam(invoer.voornaam, invoer.achternaam);
    if (!naam.ok) return fout(400, 'INVALID_INPUT', naam.melding);
    if (metDezeNaam(dienst, naam.naam, personId)) return fout(409, 'NAAM_BESTAAT', NAAM_BESTAAT);
    ({ voornaam, achternaam } = naam);
  }
  if (namen || !leeg(invoer.email)) {
    const adres = controleerAdres(invoer.email);
    if (!adres.ok) return fout(400, 'INVALID_INPUT', adres.melding);
    const ander = metDitAdres(dienst, adres.email, personId);
    if (ander) return fout(409, 'ADRES_BESTAAT', `Dit e-mailadres hoort al bij ${ander.codenaam}.`);
    email = adres.email;
  }
  // Gone longer than the app keeps this: it would be erased again within the hour.
  if (!oud.doet_mee && heeftGegevens({ voornaam, achternaam, email }) && wisDag(laatsteDagen().get(personId)!) <= localIsoDate()) {
    return fout(409, 'BEWAARTERMIJN', `Deze persoon doet al langer dan ${BEWAAR_MAANDEN} maanden niet mee. De app bewaart daarvan geen naam en adres.`);
  }

  try {
    db.transaction(() => {
      db.prepare('UPDATE dienstrooster_person SET voornaam = ?, achternaam = ?, email = ? WHERE id = ?').run(voornaam, achternaam, email, personId);
      if (namen) {
        const naam = schermNaam(db, dienst, personId, `${voornaam} ${achternaam}`);
        db.prepare('UPDATE dienstrooster_person SET schuilnaam = COALESCE(schuilnaam, codenaam), codenaam = ? WHERE id = ?').run(naam, personId);
        // Mailings on their way are matched by name, and an old name that stays behind could never be erased (2.100.0).
        if (oud.schuilnaam) vervangNamen(db, [{ van: oud.codenaam, naar: naam }]);
      }
      // What changed, not to what: names and addresses do not pile up in the logboek.
      const gewijzigd = [oud.voornaam !== voornaam && 'voornaam', oud.achternaam !== achternaam && 'achternaam', oud.email !== email && 'e-mailadres'].filter(Boolean);
      if (gewijzigd.length > 0) {
        writeAuditLog({ actorId, entiteit: 'person', entiteitId: personId, actie: 'UPDATE', nieuw: { wijziging: 'naam en adres gewijzigd', velden: gewijzigd } });
      }
    })();
  } catch (error) {
    if (isUniqueViolation(error)) return fout(409, 'NAAM_BESTAAT', NAAM_BESTAAT);
    throw error;
  }
  return { ok: true, persoon: personen(dienst).find((p) => p.person_id === personId)! };
}

/** The next free codenaam (staf31, aios07) for someone who is added by name: the way back needs one. */
export const vrijeSchuilnaam = (dienst: NaamDienst) => vrijeCodenaam(db, dienst);

/** What still has to happen before this dienst can work with names. The key and the test mail: lib/stroomBericht.ts. */
export function ontbrekendeNamen(dienst: NaamDienst): string[] {
  return personen(dienst).filter((p) => p.doet_mee && !isCompleet(p)).map((p) => p.codenaam);
}

/** Every codenaam becomes the name, and from now on this dienst mails encrypted. The caller checked that it can. */
export function stapOver(dienst: NaamDienst, actorId: string): { ok: true; aantal: number } | NaamFout {
  if (metNamen(dienst)) return fout(409, 'AL_OVER', 'Deze dienst werkt al met namen.');
  try {
    const aantal = db.transaction(() => {
      zetInstelling(standSleutel(dienst), 'NAMEN', actorId);
      const n = zetNamen(db, dienst);
      writeAuditLog({ actorId, entiteit: 'app_setting', entiteitId: standSleutel(dienst), actie: 'UPDATE', nieuw: { wijziging: 'overgestapt op namen', dienst, aantal: n } });
      return n;
    }).immediate();
    return { ok: true, aantal };
  } catch (error) {
    if (isUniqueViolation(error)) return fout(409, 'NAAM_BESTAAT', 'Twee mensen hebben dezelfde naam. Zet bij een van de twee een voorletter achter de voornaam.');
    throw error;
  }
}

/** Back to codenamen and the readable verzendlijst for the flow with the Excel list. Names and addresses stay. */
export function terugNaarCodenamen(dienst: NaamDienst, actorId: string): { ok: true; aantal: number } | NaamFout {
  if (!metNamen(dienst)) return fout(409, 'AL_TERUG', 'Deze dienst werkt al met codenamen.');
  const aantal = db.transaction(() => {
    const n = zetCodenamenTerug(db, dienst);
    zetInstelling(standSleutel(dienst), 'CODENAMEN', actorId);
    writeAuditLog({ actorId, entiteit: 'app_setting', entiteitId: standSleutel(dienst), actie: 'UPDATE', nieuw: { wijziging: 'terug naar codenamen', dienst, aantal: n } });
    return n;
  }).immediate();
  return { ok: true, aantal };
}
