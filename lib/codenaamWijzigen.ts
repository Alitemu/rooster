/**
 * Een codenaam wijzigen (2.9.0, the planner's wish: other codenamen than staf01 and so on). Everything in
 * the app hangs on the person's id, not on the codenaam: their links, sessions, preferences, rosters,
 * saldo and feestdagdiensten over the years stay theirs. What does hang on the codenaam lies outside the
 * app: the mail flow's Excel list maps codenaam to address, so the planner changes it there too (the screen
 * says so).
 *
 * Only a staff member of the achterwacht (a DEELNEMER), never a login, and never to a codenaam someone else
 * has, also not in other capitals (lib/poolLeden.ts reuses a person by codenaam without regard to
 * capitals), or to Planner or Roosterbureau, the flow's own rows (lib/codenaam.ts GERESERVEERDE_CODENAMEN).
 *
 * The copies of their preferences on the disk go under the new one at once (2.27.0). The logboek and the
 * daily copies of the database still know the old one: who changed what must stay readable.
 */
import { db } from '@/db/client';
import { gereserveerdeCodenaamMelding, validateCodenaam } from './codenaam';
import { writeAuditLog } from './auditLog';
import { isUniqueViolation } from './api-errors';
import { codenaamBewaard, CODENAAM_BEWAARD } from './namen';
import { zetHuidigeCodenaamInKopieen } from './preferencesBackup';

export type CodenaamWijziging =
  | { ok: true; oud: string; nieuw: string; gewijzigd: boolean }
  | { ok: false; status: number; code: string; melding: string };

const fout = (status: number, code: string, melding: string): CodenaamWijziging => ({ ok: false, status, code, melding });

export function wijzigCodenaam(personId: string, ruw: unknown, actorId: string): CodenaamWijziging {
  const check = validateCodenaam(ruw);
  if (!check.valid) return fout(400, 'INVALID_INPUT', check.message);
  const nieuw = check.codenaam;
  const persoon = db.prepare('SELECT codenaam, rol FROM dienstrooster_person WHERE id = ?').get(personId) as { codenaam: string; rol: string } | undefined;
  if (!persoon) return fout(404, 'PERSON_NOT_FOUND', 'Persoon niet gevonden');
  if (persoon.rol !== 'DEELNEMER') return fout(409, 'STAFF_ACCOUNT', 'Alleen de codenaam van een staflid kun je hier wijzigen, niet die van een login.');
  if (nieuw === persoon.codenaam) return { ok: true, oud: persoon.codenaam, nieuw, gewijzigd: false };
  // Planner and Roosterbureau are the flow's own rows (lib/codenaam.ts, 2.9.1: Roosterbureau too).
  const gereserveerd = gereserveerdeCodenaamMelding(nieuw);
  if (gereserveerd) return fout(409, 'CODENAAM_GERESERVEERD', gereserveerd);
  const bezet = db.prepare('SELECT 1 FROM dienstrooster_person WHERE codenaam = ? COLLATE NOCASE AND id <> ?').get(nieuw, personId);
  if (bezet) return fout(409, 'CODENAAM_BESTAAT', `De codenaam ${nieuw} is al in gebruik. Kies een andere codenaam.`);
  if (codenaamBewaard(nieuw, personId)) return fout(409, 'CODENAAM_BEWAARD', CODENAAM_BEWAARD);
  try {
    db.transaction(() => {
      db.prepare('UPDATE dienstrooster_person SET codenaam = ? WHERE id = ?').run(nieuw, personId);
      writeAuditLog({
        actorId,
        entiteit: 'person',
        entiteitId: personId,
        actie: 'UPDATE',
        oud: { codenaam: persoon.codenaam },
        nieuw: { wijziging: 'codenaam gewijzigd', codenaam: nieuw },
      });
    })();
  } catch (error) {
    // Two planners at the same moment: the UNIQUE of the schema decides.
    if (isUniqueViolation(error)) return fout(409, 'CODENAAM_BESTAAT', `De codenaam ${nieuw} is al in gebruik. Kies een andere codenaam.`);
    throw error;
  }
  try {
    zetHuidigeCodenaamInKopieen(personId);
  } catch (error) {
    // The codenaam has changed; the hourly check tries the copies again.
    console.error('[codenaam] reservekopieën van de voorkeuren niet bijgewerkt', error);
  }
  return { ok: true, oud: persoon.codenaam, nieuw, gewijzigd: true };
}

/** Under the new name on the screen: what the planner still does outside the app. */
export function codenaamExcelZin(oud: string, nieuw: string): string {
  return `Pas ${oud} ook aan in het Excelbestand van de mailflow, anders komt de mail voor ${nieuw} niet aan.`;
}
