/**
 * Names and e-mail addresses of the participants (2.99.0, docs/namen-plan.md). Shared by both diensten, like the
 * Gmail account: they use one flow and one key (lib/stroomBericht.ts).
 *
 * A dienst works with names (2.102.0). One that comes from a version before the names still has its codenamen: the
 * planner fills in everyone's name and address, looks at the whole list and confirms it (`zetOm`). Until then the
 * dienst mails nothing (lib/stroomBericht.ts mailTegengehouden). There is no way back inside the app: a version
 * before 2.99.0 puts the codenamen back. An address never reaches a participant's screen (app/api/adresLek.test.ts).
 * The name and address of somebody who left are erased after BEWAAR_MAANDEN, or sooner by hand (lib/namenWissen.ts).
 */

import { addMonths, format, parseISO } from 'date-fns';
import { db } from '@/db/client';
import { schermNaam, standSleutel, VAN_DIENST_SQL, vervangNamen, vrijeCodenaam, zetNamen, type NaamDienst } from '@/db/namenZetten';
import { isUniqueViolation } from './api-errors';
import { leesInstelling, zetInstelling } from './appSettings';
import { writeAuditLog } from './auditLog';
import { localIsoDate } from './localDate';
import { controleerAdres, controleerNaam } from './persoonNaam';
import { GEEN_ROOSTERBUREAU, roosterbureauAdres } from './roosterbureauAdres';
import { revokeAllSessions } from './sessionVersion';

export type { NaamDienst };

/** Whether the codenamen of this dienst have become names. */
export function metNamen(dienst: NaamDienst): boolean {
  return leesInstelling(standSleutel(dienst)) === 'NAMEN';
}

export interface Persoon {
  person_id: string;
  /** What the screens show now: the name, or the codenaam of somebody without one. */
  codenaam: string;
  schuilnaam: string | null;
  voornaam: string | null;
  achternaam: string | null;
  email: string | null;
  /** In a pool of the dienst now or later: these need a name and an address before the codenamen can become names. */
  doet_mee: boolean;
  /** The name as the screens show it once the codenamen are names: "(staf)" or "(AIOS)" behind it when the other dienst has it too (2.101.0). */
  scherm_naam: string | null;
  /** The day the name and address are erased by themselves (2.100.0); null while they take part or when there is nothing to erase. */
  wissen_op: string | null;
  /** Their personal links of the periods that are not over: none sent yet, one that works, or all withdrawn (2.104.0). */
  link: 'GEEN' | 'WERKT' | 'VERVALLEN';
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
  const links = db
    .prepare(
      `SELECT l.person_id, MAX(l.ingetrokken_op IS NULL) AS werkt FROM dienstrooster_person_access_link l
       JOIN dienstrooster_schedule_period sp ON sp.id = l.geldt_voor_periode_id
       WHERE sp.eind_datum >= ? AND sp.verwijderd_op IS NULL GROUP BY l.person_id`
    )
    .all(localIsoDate()) as Array<{ person_id: string; werkt: number }>;
  const link = new Map(links.map((l) => [l.person_id, l.werkt === 1 ? ('WERKT' as const) : ('VERVALLEN' as const)]));
  const rijen = db
    .prepare(
      `SELECT p.id AS person_id, p.codenaam, p.schuilnaam, p.voornaam, p.achternaam, p.email,
         p.actief = 1 AND EXISTS (
           SELECT 1 FROM dienstrooster_pool_membership m JOIN dienstrooster_pool q ON q.id = m.pool_id
           WHERE m.person_id = p.id AND q.type = ? AND m.geldig_tot >= ?) AS doet_mee
       FROM dienstrooster_person p WHERE ${VAN_DIENST_SQL} ORDER BY p.codenaam COLLATE NOCASE`
    )
    .all(dienst, localIsoDate(), dienst) as Array<Omit<Persoon, 'doet_mee' | 'wissen_op' | 'scherm_naam' | 'link'> & { doet_mee: number }>;
  const laatste = rijen.some((r) => !r.doet_mee) ? laatsteDagen() : null;
  return rijen.map((r) => ({
    ...r,
    doet_mee: r.doet_mee === 1,
    scherm_naam: r.voornaam && r.achternaam ? schermNaam(db, dienst, r.person_id, `${r.voornaam} ${r.achternaam}`) : null,
    wissen_op: !r.doet_mee && laatste && heeftGegevens(r) ? wisDag(laatste.get(r.person_id)!) : null,
    link: link.get(r.person_id) ?? 'GEEN',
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
export function codenaamBewaard(codenaam: string): boolean {
  return Boolean(db.prepare('SELECT 1 FROM dienstrooster_person WHERE schuilnaam = ? COLLATE NOCASE').get(codenaam));
}

/** The participant of this dienst with this address. Per dienst: an AIOS who becomes staff is two people here. */
export function metDitAdres(dienst: NaamDienst, email: string, behalve: string | null = null): { id: string; codenaam: string } | undefined {
  return db
    .prepare(`SELECT p.id, p.codenaam FROM dienstrooster_person p WHERE p.id IS NOT ? AND p.email = ? AND ${VAN_DIENST_SQL} LIMIT 1`)
    .get(behalve, email.trim().toLowerCase(), dienst) as { id: string; codenaam: string } | undefined;
}

export const NAAM_BESTAAT = 'Er is al iemand met deze naam. Is het iemand anders? Zet dan een voorletter achter de voornaam, zoals Anna M.';

/**
 * Saves what the planner typed for one person. Before the codenamen are names (`zetOm`) everything may still be
 * empty; after it the screens and the mail need all three. A new name shows at once for whoever goes by a name.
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

  let linksIngetrokken = 0;
  try {
    db.transaction(() => {
      db.prepare('UPDATE dienstrooster_person SET voornaam = ?, achternaam = ?, email = ? WHERE id = ?').run(voornaam, achternaam, email, personId);
      if (namen || (oud.schuilnaam && voornaam && achternaam)) {
        const naam = schermNaam(db, dienst, personId, `${voornaam} ${achternaam}`);
        db.prepare('UPDATE dienstrooster_person SET schuilnaam = COALESCE(schuilnaam, codenaam), codenaam = ? WHERE id = ?').run(naam, personId);
        // Mailings on their way are matched by name, and an old name that stays behind could never be erased (2.100.0).
        if (oud.schuilnaam) vervangNamen(db, [{ van: oud.codenaam, naar: naam }]);
      }
      // The links went to the address of before, which may have been somebody else's (2.104.0).
      if (namen && oud.email !== null && oud.email !== email) linksIngetrokken = trekLinksIn(personId);
      // What changed, not to what: names and addresses do not pile up in the logboek.
      const gewijzigd = [oud.voornaam !== voornaam && 'voornaam', oud.achternaam !== achternaam && 'achternaam', oud.email !== email && 'e-mailadres'].filter(Boolean);
      if (gewijzigd.length > 0) {
        writeAuditLog({ actorId, entiteit: 'person', entiteitId: personId, actie: 'UPDATE', nieuw: { wijziging: 'naam en adres gewijzigd', velden: gewijzigd, links_ingetrokken: linksIngetrokken } });
      }
    })();
  } catch (error) {
    if (isUniqueViolation(error)) return fout(409, 'NAAM_BESTAAT', NAAM_BESTAAT);
    throw error;
  }
  return { ok: true, persoon: personen(dienst).find((p) => p.person_id === personId)! };
}

/**
 * Withdraws every working link of somebody, of every period and kind, and ends the sessions they made. Returns how
 * many links. `na`: only those made after this one (linkGrens, a rowid).
 */
export function trekLinksIn(personId: string, na = 0): number {
  const aantal = db
    .prepare('UPDATE dienstrooster_person_access_link SET ingetrokken_op = ? WHERE person_id = ? AND ingetrokken_op IS NULL AND rowid > ?')
    .run(new Date().toISOString(), personId, na).changes;
  if (aantal > 0) revokeAllSessions(personId);
  return aantal;
}

/** The next free codenaam (staf31, aios07) for someone who is added by name: the way back needs one. */
export const vrijeSchuilnaam = (dienst: NaamDienst) => vrijeCodenaam(db, dienst);

/** Who gets a name by `zetOm`: everyone who takes part, and who left with a name in the app. What the planner checks first. */
export interface LijstRegel {
  person_id: string;
  /** The codenaam somebody has now, also when they were added by name already. */
  van: string;
  naar: string | null;
  email: string | null;
}

export function controlelijst(dienst: NaamDienst): LijstRegel[] {
  return personen(dienst)
    .filter((p) => p.doet_mee || p.scherm_naam !== null)
    .map((p) => ({ person_id: p.person_id, van: p.schuilnaam ?? p.codenaam, naar: p.scherm_naam, email: p.email }));
}

/** Who takes part and has no name or no address yet. */
export function ontbrekendeNamen(dienst: NaamDienst): string[] {
  return personen(dienst).filter((p) => p.doet_mee && !isCompleet(p)).map((p) => p.codenaam);
}

const zelfde = (a: LijstRegel[], b: unknown): boolean => {
  const kaal = (r: Partial<LijstRegel>) => JSON.stringify([r.person_id, r.naar, r.email]);
  if (!Array.isArray(b) || a.length !== b.length) return false;
  const gezien = new Set(b.map((r) => kaal((r ?? {}) as LijstRegel)));
  return a.every((r) => gezien.has(kaal(r)));
};

/**
 * Every codenaam of the dienst becomes the name, at once and for good (2.102.0). `gezien` is the list as the
 * planner had it on the screen: whatever changed since then is looked at again first. Rosters, preferences, saldo
 * and links hang on the person and stay.
 */
export function zetOm(dienst: NaamDienst, gezien: unknown, actorId: string): { ok: true; aantal: number } | NaamFout {
  try {
    return db.transaction((): { ok: true; aantal: number } | NaamFout => {
      if (metNamen(dienst)) return fout(409, 'AL_OMGEZET', 'Deze dienst werkt al met namen.');
      const zonder = ontbrekendeNamen(dienst);
      if (zonder.length > 0) {
        return fout(409, 'NOG_NIET_KLAAR', `Vul eerst de naam en het e-mailadres in van ${zonder.length === 1 ? zonder[0] : `deze ${zonder.length} mensen: ${zonder.join(', ')}`}.`);
      }
      // Without it every swap would wait for an address, while the people read that the roosterbureau knows (2.103.0).
      if (!roosterbureauAdres(dienst)) return fout(409, 'NOG_NIET_KLAAR', GEEN_ROOSTERBUREAU);
      if (!zelfde(controlelijst(dienst), gezien)) return fout(409, 'LIJST_GEWIJZIGD', 'De lijst is intussen gewijzigd. Loop hem nog een keer na en bevestig hem dan.');
      zetInstelling(standSleutel(dienst), 'NAMEN', actorId);
      const aantal = zetNamen(db, dienst);
      writeAuditLog({ actorId, entiteit: 'app_setting', entiteitId: standSleutel(dienst), actie: 'UPDATE', nieuw: { wijziging: 'codenamen omgezet in namen', dienst, aantal } });
      return { ok: true, aantal };
    }).immediate();
  } catch (error) {
    if (isUniqueViolation(error)) return fout(409, 'NAAM_BESTAAT', 'Twee mensen hebben dezelfde naam. Zet bij een van de twee een voorletter achter de voornaam.');
    throw error;
  }
}
