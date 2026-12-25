/**
 * Names and e-mail addresses of the participants (2.99.0, docs/namen-plan.md). Shared by both diensten, like the
 * Gmail account: they use one flow and one key (lib/stroomBericht.ts).
 *
 * Each dienst works either with codenamen (the verzendlijst goes out readable and the flow finds the addresses in
 * its Excel list) or with names (the app has the addresses, and what goes out is encrypted). The planner fills in
 * the names at any time; nothing changes until the beheerder switches the dienst over (`stapOver`), and that can
 * be undone (`terugNaarCodenamen`). An address never reaches a participant's screen (app/api/adresLek.test.ts).
 */

import { db } from '@/db/client';
import { standSleutel, VAN_DIENST_SQL, zetCodenamenTerug, zetNamen, type NaamDienst } from '@/db/namenZetten';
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
}

export function personen(dienst: NaamDienst): Persoon[] {
  const rijen = db
    .prepare(
      `SELECT p.id AS person_id, p.codenaam, p.schuilnaam, p.voornaam, p.achternaam, p.email,
         p.actief = 1 AND EXISTS (
           SELECT 1 FROM dienstrooster_pool_membership m JOIN dienstrooster_pool q ON q.id = m.pool_id
           WHERE m.person_id = p.id AND q.type = ? AND m.geldig_tot >= ?) AS doet_mee
       FROM dienstrooster_person p WHERE ${VAN_DIENST_SQL} ORDER BY p.codenaam COLLATE NOCASE`
    )
    .all(dienst, localIsoDate(), dienst) as Array<Omit<Persoon, 'doet_mee'> & { doet_mee: number }>;
  return rijen.map((r) => ({ ...r, doet_mee: r.doet_mee === 1 }));
}

export const isCompleet = (p: Pick<Persoon, 'voornaam' | 'achternaam' | 'email'>) => Boolean(p.voornaam && p.achternaam && p.email);

export type NaamFout = { ok: false; status: number; code: string; melding: string };
const fout = (status: number, code: string, melding: string): NaamFout => ({ ok: false, status, code, melding });

/** Somebody else with this name (whatever its capitals), also when it is filled in but not in use yet. */
export function metDezeNaam(naam: string, behalve: string | null = null): { id: string } | undefined {
  return db
    .prepare(
      `SELECT id FROM dienstrooster_person
       WHERE id IS NOT ? AND (codenaam = ? COLLATE NOCASE OR voornaam || ' ' || achternaam = ? COLLATE NOCASE) LIMIT 1`
    )
    .get(behalve, naam, naam) as { id: string } | undefined;
}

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
    if (metDezeNaam(naam.naam, personId)) return fout(409, 'NAAM_BESTAAT', NAAM_BESTAAT);
    ({ voornaam, achternaam } = naam);
  }
  if (namen || !leeg(invoer.email)) {
    const adres = controleerAdres(invoer.email);
    if (!adres.ok) return fout(400, 'INVALID_INPUT', adres.melding);
    const ander = metDitAdres(dienst, adres.email, personId);
    if (ander) return fout(409, 'ADRES_BESTAAT', `Dit e-mailadres hoort al bij ${ander.codenaam}.`);
    email = adres.email;
  }

  try {
    db.transaction(() => {
      db.prepare('UPDATE dienstrooster_person SET voornaam = ?, achternaam = ?, email = ? WHERE id = ?').run(voornaam, achternaam, email, personId);
      if (namen) {
        db.prepare('UPDATE dienstrooster_person SET schuilnaam = COALESCE(schuilnaam, codenaam), codenaam = ? WHERE id = ?').run(`${voornaam} ${achternaam}`, personId);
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
export function vrijeSchuilnaam(dienst: NaamDienst): string {
  const voor = dienst === 'AIOS' ? 'aios' : 'staf';
  const alle = db.prepare('SELECT codenaam, schuilnaam FROM dienstrooster_person').all() as Array<{ codenaam: string; schuilnaam: string | null }>;
  const nummers = alle.flatMap((r) => [r.codenaam, r.schuilnaam ?? '']).map((n) => Number(n.match(new RegExp(`^${voor}(\\d{1,6})$`, 'i'))?.[1] ?? 0));
  return `${voor}${String(Math.max(0, ...nummers) + 1).padStart(2, '0')}`;
}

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
