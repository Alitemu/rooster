/**
 * Adding someone to a pool and changing the dates of several memberships at
 * once, for "Personeel beheren" (app/api/planner/pool/[id]/members): one
 * person (POST .../members) and a selection (PATCH .../members/selectie).
 * One membership per person per pool on any day, and nobody of the other
 * dienst (lib/dienstAccess.ts): somebody is looked up within the dienst only.
 *
 * Every change is in the audit log. The syncs that bring a person into an
 * open period (absences, part-time, the AIOS's own) run after the write:
 * `synchroniseer`.
 */

import { db } from '@/db/client';
import { schermNaam } from '@/db/namenZetten';
import { syncAbsencesForPerson } from '@/lib/absenceSync';
import { syncPatternsForPerson, type DagBereik } from '@/lib/parttimeSync';
import { syncAiosPersoon } from '@/lib/aiosSync';
import { zetVerlofOpNieuweDagen } from '@/lib/verlofNaSluiten';
import { zetAiosVerlofOpNieuweDagen } from '@/lib/aiosVerlofNaSluiten';
import { writeAuditLog } from '@/lib/auditLog';
import { adresWaarschuwing } from '@/lib/adresControle';
import { metDezeNaam, metDitAdres, NAAM_BESTAAT, personen, vrijeSchuilnaam, type NaamDienst } from '@/lib/namen';
import { controleerAdres, controleerNaam } from '@/lib/persoonNaam';
import { bijgekomenDagen, blijvendeDiensten, DIENSTEN_BLIJVEN, getroffenRoosters, type GetroffenPeriode } from '@/lib/membershipRooster';

export type LidFout = { ok: false; status: number; code: string; message: string };

/**
 * Which dienst somebody belongs to, on the person itself (2.100.0, db/namenZetten.ts VAN_DIENST_SQL): when they are
 * added, and before a membership is removed.
 */
export function legDienstVast(personId: string, poolId: string): void {
  db.prepare(`UPDATE dienstrooster_person SET dienst_type = (SELECT type FROM dienstrooster_pool WHERE id = ?) WHERE id = ? AND rol = 'DEELNEMER'`).run(poolId, personId);
}

/** Gives somebody a membership of the pool for vanaf..tot. The caller checked the dates and that they are of this dienst. */
function maakLid(pool: { id: string }, personId: string, vanaf: string, tot: string, actorId: string): { ok: true; membershipId: string; personId: string } | LidFout {
  legDienstVast(personId, pool.id);

  // A person can only be one row in this pool at any given date - two
  // overlapping memberships would make generate-roster count them
  // twice (inflating headcount/bands) with a non-deterministic
  // deelnamefactor, since nothing else de-duplicates by person_id.
  const overlapping = db
    .prepare(
      `SELECT id FROM dienstrooster_pool_membership
       WHERE pool_id = ? AND person_id = ? AND geldig_vanaf <= ? AND geldig_tot >= ?`
    )
    .get(pool.id, personId, tot, vanaf);
  if (overlapping) return fout(409, 'MEMBERSHIP_OVERLAP', 'Deze persoon heeft in deze pool al een lidmaatschap dat deze periode overlapt');

  const membershipId = crypto.randomUUID();
  db.prepare(
    `INSERT INTO dienstrooster_pool_membership (id, person_id, pool_id, deelnamefactor, geldig_vanaf, geldig_tot)
     VALUES (?, ?, ?, 1.0, ?, ?)`
  ).run(membershipId, personId, pool.id, vanaf, tot);
  writeAuditLog({
    actorId,
    entiteit: 'pool_membership',
    entiteitId: membershipId,
    actie: 'CREATE',
    // Who by id, not by name: names do not pile up in the logboek (2.101.0). The Excel of the period looks it up.
    nieuw: { wijziging: 'lid toegevoegd', pool_id: pool.id, person_id: personId, geldig_vanaf: vanaf, geldig_tot: tot },
  });
  return { ok: true, membershipId, personId };
}

/**
 * Adds somebody by voornaam, achternaam and e-mail address (2.99.0, lib/namen.ts), also in a dienst whose codenamen
 * are not names yet. The address says who it is: somebody who was there before is asked about first (`bevestigd`),
 * so nobody is brought back with their saldo without the planner knowing. A new person also gets a codenaam of
 * their own, for when the name is erased.
 */
export function voegLidMetNaamToe(
  pool: { id: string; type: string },
  invoer: { voornaam: unknown; achternaam: unknown; email: unknown; bevestigd?: unknown },
  vanaf: string,
  tot: string,
  actorId: string
): { ok: true; membershipId: string; personId: string } | LidFout {
  const dienst: NaamDienst = pool.type === 'AIOS' ? 'AIOS' : 'ACHTERWACHT';
  const naam = controleerNaam(invoer.voornaam, invoer.achternaam);
  if (!naam.ok) return fout(400, 'INVALID_INPUT', naam.melding);
  const adres = controleerAdres(invoer.email);
  if (!adres.ok) return fout(400, 'INVALID_INPUT', adres.melding);

  return db
    .transaction(() => {
      const bekend = metDitAdres(dienst, adres.email);
      if (bekend) {
        if (invoer.bevestigd !== true) {
          return fout(409, 'PERSOON_BESTAAT', `Dit e-mailadres hoort bij ${bekend.codenaam}. Wil je ${bekend.codenaam} opnieuw toevoegen, met het saldo van eerder?`);
        }
        return maakLid(pool, bekend.id, vanaf, tot, actorId);
      }
      if (metDezeNaam(dienst, naam.naam)) {
        return fout(409, 'NAAM_BESTAAT', `${NAAM_BESTAAT} Is het dezelfde persoon met een nieuw adres? Wijzig het adres dan bij Namen en adressen en voeg de persoon daarna toe.`);
      }
      const personId = crypto.randomUUID();
      db.prepare(
        `INSERT INTO dienstrooster_person (id, codenaam, schuilnaam, voornaam, achternaam, email, rol, aangemaakt_op) VALUES (?, ?, ?, ?, ?, ?, 'DEELNEMER', ?)`
      ).run(personId, schermNaam(db, dienst, personId, naam.naam), vrijeSchuilnaam(dienst), naam.voornaam, naam.achternaam, adres.email, new Date().toISOString());
      return maakLid(pool, personId, vanaf, tot, actorId);
    })
    .immediate();
}

/** What to check about the address of somebody just added (2.103.0, lib/adresControle.ts), or null. */
export function adresVraag(dienst: NaamDienst, personId: string): string | null {
  const allen = personen(dienst);
  const wie = allen.find((p) => p.person_id === personId);
  return wie ? adresWaarschuwing(wie, allen) : null;
}

function fout(status: number, code: string, message: string): LidFout {
  return { ok: false, status, code, message };
}

/**
 * Someone joining (or rejoining, or with wider dates) while a period is
 * already open: their existing absences and part-time patterns only ever
 * reach a period through a sync, and the period's own backfill ran when it
 * opened - before this membership existed. `nieuweDagen`: the days they
 * come to take part on (lib/membershipRooster.ts bijgekomenDagen). On those
 * a period that no longer takes preferences gets their leave and part-time
 * days as well: until 2.27.0 someone added after closing had none there, and
 * the generation put them on their vacation.
 */
export function synchroniseer(personId: string, poolId: string, nieuweDagen: DagBereik[]): void {
  syncAbsencesForPerson(personId);
  syncPatternsForPerson(personId);
  zetVerlofOpNieuweDagen(personId, poolId, nieuweDagen);
  // The AIOS's own for an AIOS pool (lib/aiosSync.ts): the three above leave its periods alone.
  syncAiosPersoon(personId);
  zetAiosVerlofOpNieuweDagen(personId, poolId, nieuweDagen);
}

interface Lidmaatschap {
  id: string;
  person_id: string;
  codenaam: string;
  geldig_vanaf: string;
  geldig_tot: string;
}

export type SelectieUitkomst =
  | { ok: true; gewijzigd: number }
  | LidFout
  | { ok: false; status: 409; code: 'LIDMAATSCHAP_RAAKT_ROOSTER'; message: string; getroffen: GetroffenPeriode[] };

/**
 * New dates for several memberships of one pool at once: all of them, or
 * none. A date left out keeps each one's own. Refused as a whole when one
 * would end before it starts or overlap another of the same person, naming
 * who; asks first when one reaches a period whose roster exists
 * (lib/membershipRooster.ts), naming the periods once for the lot.
 */
export function wijzigLidmaatschappen(
  poolId: string,
  ids: string[],
  nieuw: { geldig_vanaf?: string; geldig_tot?: string },
  bevestigd: boolean,
  actorId: string
): SelectieUitkomst {
  const uniek = [...new Set(ids)];
  const leden = uniek.map(
    (id) =>
      db
        .prepare(
          `SELECT pm.id, pm.person_id, p.codenaam, pm.geldig_vanaf, pm.geldig_tot
           FROM dienstrooster_pool_membership pm JOIN dienstrooster_person p ON p.id = pm.person_id
           WHERE pm.id = ? AND pm.pool_id = ?`
        )
        .get(id, poolId) as Lidmaatschap | undefined
  );
  if (leden.some((l) => !l)) return fout(404, 'MEMBERSHIP_NOT_FOUND', 'Een van de gekozen lidmaatschappen bestaat niet meer. Laad de pagina opnieuw.');
  const plan = (leden as Lidmaatschap[]).map((l) => ({
    lid: l,
    vanaf: nieuw.geldig_vanaf ?? l.geldig_vanaf,
    tot: nieuw.geldig_tot ?? l.geldig_tot,
  }));

  const omgedraaid = plan.filter((p) => p.vanaf > p.tot).map((p) => p.lid.codenaam);
  if (omgedraaid.length > 0) {
    return fout(400, 'INVALID_RANGE', `"Geldig vanaf" komt dan na "Geldig tot" bij ${lijst(omgedraaid)}. Er is niets gewijzigd.`);
  }
  // Against the memberships that stay as they are and against each other's new dates (one person twice in the selection).
  const overlap = plan
    .filter((p) =>
      plan.some((q) => q !== p && q.lid.person_id === p.lid.person_id && q.vanaf <= p.tot && q.tot >= p.vanaf) ||
      db
        .prepare(
          `SELECT 1 FROM dienstrooster_pool_membership
           WHERE pool_id = ? AND person_id = ? AND id NOT IN (${uniek.map(() => '?').join(',')}) AND geldig_vanaf <= ? AND geldig_tot >= ?`
        )
        .get(poolId, p.lid.person_id, ...uniek, p.tot, p.vanaf)
    )
    .map((p) => p.lid.codenaam);
  if (overlap.length > 0) {
    return fout(409, 'MEMBERSHIP_OVERLAP', `Dan overlapt een lidmaatschap een ander van dezelfde persoon bij ${lijst([...new Set(overlap)])}. Er is niets gewijzigd.`);
  }

  if (!bevestigd) {
    const getroffen = new Map<string, GetroffenPeriode>();
    for (const p of plan) {
      for (const g of getroffenRoosters(poolId, p.lid, { geldig_vanaf: p.vanaf, geldig_tot: p.tot })) getroffen.set(g.id, g);
    }
    if (getroffen.size > 0) {
      const namen = [...getroffen.values()].map((g) => `"${g.naam}"`);
      // Per person which diensten stay on their name (2.103.0).
      const blijft = plan.flatMap((p) => blijvendeDiensten(poolId, p.lid, { geldig_vanaf: p.vanaf, geldig_tot: p.tot }) ?? []);
      return {
        ok: false,
        status: 409,
        code: 'LIDMAATSCHAP_RAAKT_ROOSTER',
        message: `Deze wijziging raakt ${namen.length === 1 ? 'de periode' : 'de periodes'} ${lijst(namen)}, waarvan het rooster al bestaat. Het rooster verandert niet mee. ${blijft.length > 0 ? `${blijft.join(' ')} ${DIENSTEN_BLIJVEN} ` : ''}Weet je het zeker?`,
        getroffen: [...getroffen.values()],
      };
    }
  }

  const veranderd = plan.filter((p) => p.vanaf !== p.lid.geldig_vanaf || p.tot !== p.lid.geldig_tot);
  db.transaction(() => {
    const zet = db.prepare('UPDATE dienstrooster_pool_membership SET geldig_vanaf = ?, geldig_tot = ? WHERE id = ?');
    for (const p of veranderd) {
      zet.run(p.vanaf, p.tot, p.lid.id);
      writeAuditLog({
        actorId,
        entiteit: 'pool_membership',
        entiteitId: p.lid.id,
        actie: 'UPDATE',
        oud: { geldig_vanaf: p.lid.geldig_vanaf, geldig_tot: p.lid.geldig_tot },
        nieuw: { wijziging: 'lidmaatschap gewijzigd (selectie)', person_id: p.lid.person_id, geldig_vanaf: p.vanaf, geldig_tot: p.tot },
      });
    }
  })();
  for (const p of veranderd) {
    synchroniseer(p.lid.person_id, poolId, bijgekomenDagen(p.lid, { geldig_vanaf: p.vanaf, geldig_tot: p.tot }));
  }
  return { ok: true, gewijzigd: veranderd.length };
}

/** "a", "a en b", "a, b en c". */
function lijst(namen: string[]): string {
  return namen.length <= 1 ? namen.join('') : `${namen.slice(0, -1).join(', ')} en ${namen[namen.length - 1]}`;
}
