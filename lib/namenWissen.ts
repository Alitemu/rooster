/**
 * Erasing the name and address of somebody who left (2.100.0): by hand on Namen en adressen, and by itself
 * BEWAAR_MAANDEN after their last day (lib/namen.ts). Shared by both diensten, like the names.
 *
 * Their codenaam comes back and takes the place of the name everywhere (db/namenZetten.ts vervangNamen), so the
 * rosters, the saldo and the feestdagdiensten over the years stay. The copies of the database on the server and in
 * the mailed backup still hold the name until they are replaced (docs/stroom-met-namen.md).
 */

import { db } from '@/db/client';
import { vervangNamen, zetCodenaamVoor } from '@/db/namenZetten';
import { writeAuditLog } from './auditLog';
import { dienstenVan } from './dienstAccess';
import { localIsoDate } from './localDate';
import { personen, type NaamDienst, type NaamFout, type Persoon } from './namen';
import { zetHuidigeNaamInAiosKopieen } from './aiosVoorkeurBackup';
import { zetHuidigeCodenaamInKopieen } from './preferencesBackup';

const fout = (status: number, code: string, melding: string): NaamFout => ({ ok: false, status, code, melding });

function wis(dienst: NaamDienst, p: Persoon, actorId: string, wijziging: string): void {
  db.transaction(() => {
    if (p.schuilnaam) zetCodenaamVoor(db, dienst, [{ id: p.person_id, codenaam: p.codenaam, schuilnaam: p.schuilnaam }]);
    // A visit to 2.33.0 put the codenaam back in the person only.
    else if (p.voornaam && p.achternaam) vervangNamen(db, [{ van: `${p.voornaam} ${p.achternaam}`, naar: p.codenaam }]);
    db.prepare('UPDATE dienstrooster_person SET voornaam = NULL, achternaam = NULL, email = NULL WHERE id = ?').run(p.person_id);
    writeAuditLog({ actorId, entiteit: 'person', entiteitId: p.person_id, actie: 'DELETE', nieuw: { wijziging } });
  }).immediate();
  try {
    if (dienst === 'AIOS') zetHuidigeNaamInAiosKopieen(p.person_id);
    else zetHuidigeCodenaamInKopieen(p.person_id);
  } catch (error) {
    // The hourly check writes them again (instrumentation-node.ts).
    console.error('[namen] reservekopieën van de voorkeuren niet bijgewerkt', error);
  }
}

export function wisPersoon(dienst: NaamDienst, personId: string, actorId: string): { ok: true; persoon: Persoon } | NaamFout {
  const p = personen(dienst).find((x) => x.person_id === personId);
  if (!p) return fout(404, 'PERSON_NOT_FOUND', 'Persoon niet gevonden.');
  if (p.doet_mee) return fout(409, 'DOET_NOG_MEE', `${p.codenaam} doet nog mee. Zet bij Personeel beheren eerst een einddatum die voorbij is.`);
  if (p.wissen_op === null) return fout(409, 'NIETS_TE_WISSEN', 'Van deze persoon staan er geen naam en adres in de app.');
  const straks = db
    .prepare(
      `SELECT 1 FROM dienstrooster_assignment a JOIN dienstrooster_shift_slot s ON s.id = a.slot_id
       JOIN dienstrooster_schedule_period sp ON sp.id = s.period_id
       WHERE a.person_id = ? AND s.datum >= ? AND sp.verwijderd_op IS NULL LIMIT 1`
    )
    .get(personId, localIsoDate());
  if (straks) return fout(409, 'STAAT_IN_ROOSTER', `${p.codenaam} heeft nog diensten in het rooster. Geef die eerst aan iemand anders.`);
  wis(dienst, p, actorId, 'naam en adres gewist');
  return { ok: true, persoon: personen(dienst).find((x) => x.person_id === personId)! };
}

/** Once an hour (instrumentation-node.ts): everyone whose time is up, of both diensten. Returns how many. */
export function wisVerlopenNamen(): number {
  // Taken out of every pool before 2.100.0, when a person did not say which dienst they belong to.
  const zonder = db
    .prepare(
      `SELECT id FROM dienstrooster_person p WHERE rol = 'DEELNEMER' AND dienst_type IS NULL AND (voornaam IS NOT NULL OR achternaam IS NOT NULL OR email IS NOT NULL)
         AND NOT EXISTS (SELECT 1 FROM dienstrooster_pool_membership m WHERE m.person_id = p.id)`
    )
    .all() as Array<{ id: string }>;
  for (const { id } of zonder) {
    db.prepare('UPDATE dienstrooster_person SET dienst_type = ? WHERE id = ?').run(dienstenVan(id).has('AIOS') ? 'AIOS' : 'ACHTERWACHT', id);
  }
  let aantal = 0;
  for (const dienst of ['ACHTERWACHT', 'AIOS'] as const) {
    for (const p of personen(dienst)) {
      if (p.wissen_op === null || p.wissen_op > localIsoDate()) continue;
      // The logboek needs somebody who did it: the row is the person's own, its text says it went by itself.
      wis(dienst, p, p.person_id, 'naam en adres automatisch gewist');
      aantal++;
    }
  }
  return aantal;
}
