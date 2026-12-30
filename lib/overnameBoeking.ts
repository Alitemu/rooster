/**
 * Keeping what a change by hand in a definitief roster means, and booking it (docs/overname-plan.md). The
 * rules of what counts are in lib/overname.ts.
 */

import { randomUUID } from 'crypto';
import { db } from '@/db/client';
import { hasRunningJobForPeriod } from '@/lib/rosterGenerationJobs';
import { isoNaarInvoer } from '@/lib/datumInvoer';
import { refreshCarryOverForPeriod } from '@/lib/carryOver';
import type { Teller } from '@/lib/rosterBands';
import { VERSCHIL, dienstWoord, isAfspraak, saldoZin, vervaltSlot, type Afspraak, type OvernameKeuze } from '@/lib/overnameKeuze';
import { doetDanNietMee, gaatTerug, isDefinitiefRooster, overnameRijen, perDienst, tellendeAfspraken, telt, vervaltDoor, type OvernameRij, type OvernameSoort } from '@/lib/overname';

export interface WisselGevolg {
  /** The row written, for undoing the change; null when there was nothing to keep. */
  id: string | null;
  soort: OvernameSoort | null;
  /** The agreement in words, or that an earlier one lapsed; null when there is nothing to say. */
  tekst: string | null;
  /** Whose saldo of an earlier agreement goes with this change, for telling them: what a later roster counted stays. */
  kwijt: string[];
  /** The dienst is empty: for whom an agreement waits. */
  wacht: string[];
}

/** Everyone the open agreements among these left with a saldo. Both sides of a dienst passed on can come out at nothing. */
function metSaldo(afspraken: OvernameRij[]): string[] {
  const som = new Map<string, number>();
  for (const a of afspraken) {
    if (verwerktIn(a) !== null) continue;
    som.set(a.van_person_id, (som.get(a.van_person_id) ?? 0) + a.delta_van);
    som.set(a.naar_person_id!, (som.get(a.naar_person_id!) ?? 0) + a.delta_naar);
  }
  return [...som].filter(([, n]) => n !== 0).map(([persoon]) => persoon);
}

/** The later roster that was made with the saldo of this agreement, if it is there and there was one. */
function verwerktIn(a: OvernameRij): string | null {
  if ((a.delta_van === 0 && a.delta_naar === 0) || !isVerrekend(a)) return null;
  return (db.prepare('SELECT naam FROM dienstrooster_schedule_period WHERE id = ?').get(a.verrekend_in_periode_id) as { naam: string }).naam;
}

/** What the planner is told before the choice: whether an agreement lapses with it, and the roster that counted it already. */
export function watVervalt(periodId: string, slotId: string, vanId: string, naarId: string, terug: boolean): { vervalt: boolean; verwerkt_in: string | null } {
  const weg = vervaltDoor(overnameRijen(periodId, slotId), { van_person_id: vanId, naar_person_id: naarId, soort: terug ? 'TERUG' : 'GEWOON' });
  return { vervalt: weg.length > 0, verwerkt_in: weg.map(verwerktIn).find((n) => n !== null) ?? null };
}

/**
 * Keeps what a change by hand means. Called in the transaction that makes the change, after it.
 *
 * `vanId`: who had the dienst; for an empty one whoever had it last (hadDienstLaatst). `naarId` null: the
 * dienst is empty now. Only a definitief roster has agreements: a change in a voorlopig one is an ordinary
 * one, and is only kept when the dienst has a history, which it can end.
 */
export function verwerkWissel(w: {
  periodId: string;
  slotId: string;
  vanId: string | null;
  naarId: string | null;
  keuze: OvernameKeuze | null;
  actorId: string;
  now: string;
}): WisselGevolg {
  const niets: WisselGevolg = { id: null, soort: null, tekst: null, kwijt: [], wacht: [] };
  if (!w.vanId) return niets;
  const eerder = overnameRijen(w.periodId, w.slotId);
  const definitief = isDefinitiefRooster(w.periodId);
  if (!definitief && eerder.length === 0) return niets;

  const soort: OvernameSoort =
    w.naarId === null ? 'LEEG' : gaatTerug(w.periodId, w.slotId, w.vanId, w.naarId) ? 'TERUG' : definitief && w.keuze ? w.keuze : 'GEWOON';
  const weg = vervaltDoor(eerder, { van_person_id: w.vanId, naar_person_id: w.naarId, soort });
  // Asked before the booking below, which is about what counts from now on.
  const verwerkt = weg.map(verwerktIn).find((n) => n !== null) ?? null;
  const open = metSaldo(weg);
  const verschil = isAfspraak(soort) ? VERSCHIL[soort] : { van: 0, naar: 0 };
  const id = randomUUID();
  db.prepare(
    `INSERT INTO dienstrooster_overname
       (id, period_id, slot_id, volgnummer, van_person_id, naar_person_id, soort, delta_van, delta_naar, aangemaakt_door, aangemaakt_op)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(id, w.periodId, w.slotId, (eerder.at(-1)?.volgnummer ?? 0) + 1, w.vanId, w.naarId, soort, verschil.van, verschil.naar, w.actorId, w.now);
  werkBij(w.periodId, w.actorId);

  if (soort === 'LEEG') {
    // Counted in a later roster already: then its being empty changes nothing about it.
    const tekst = weg.length > 0 && verwerkt === null ? 'De afspraak over deze dienst telt niet mee zolang de dienst leeg is.' : null;
    return { id, soort, tekst, kwijt: [], wacht: open };
  }
  const vervalt = weg.length > 0 ? `De eerdere afspraak over deze dienst is vervallen${vervaltSlot(verwerkt)}` : null;
  return { id, soort, tekst: isAfspraak(soort) ? afspraakTekst(w.slotId, w.vanId, w.naarId!, soort) : vervalt, kwijt: open, wacht: [] };
}

/** Undoing the change takes its step away again; what lapsed or waited because of it counts again. */
export function vergeetWissel(id: string | null | undefined): void {
  if (!id) return;
  const rij = db.prepare('SELECT * FROM dienstrooster_overname WHERE id = ?').get(id) as OvernameRij | undefined;
  if (!rij) return;
  verwijderStappen([rij]);
  werkBij(rij.period_id, rij.aangemaakt_door);
}

/** A roster that goes, takes its agreements along. A saldo already counted in a later roster stays, as that roster was made with it. */
export function verwijderAfspraken(periodId: string): number {
  const alle = overnameRijen(periodId);
  const aantal = tellendeAfspraken(periodId).length;
  verwijderStappen(alle);
  return aantal;
}

/** Called once a period has lost its roster: its own agreements go, and those booked in it are open again. */
export function rekenAfNaRoosterWeg(periodId: string): void {
  verwijderAfspraken(periodId);
  boekAfspraken(poolVan(periodId));
}

function verwijderStappen(stappen: OvernameRij[]): void {
  const boeking = db.prepare(
    `DELETE FROM dienstrooster_ledger_entry WHERE overname_id = ? AND geldt_voor_periode_id IS NOT ?`
  );
  const los = db.prepare('UPDATE dienstrooster_ledger_entry SET overname_id = NULL WHERE overname_id = ?');
  const weg = db.prepare('DELETE FROM dienstrooster_overname WHERE id = ?');
  for (const s of stappen) {
    boeking.run(s.id, s.verrekend_in_periode_id);
    los.run(s.id);
    weg.run(s.id);
  }
}

function poolVan(periodId: string): string {
  return (db.prepare('SELECT pool_id FROM dienstrooster_schedule_period WHERE id = ?').get(periodId) as { pool_id: string }).pool_id;
}

/**
 * After a change: the agreements booked again, and the carry-over of the open period after this one too.
 * It counts with other numbers now, and waiting for the generation (lib/carryOver.ts) would show the same
 * dienst twice until then: once in the carry-over and once as agreed.
 */
function werkBij(periodId: string, actorId: string): void {
  const poolId = poolVan(periodId);
  boekAfspraken(poolId);
  const volgende = db
    .prepare(
      `SELECT v.id, v.start_datum, v.eind_datum, v.status, v.verwijderd_op FROM dienstrooster_schedule_period v
       JOIN dienstrooster_schedule_period p ON p.id = ? AND v.start_datum > p.eind_datum
       WHERE v.pool_id = ? AND v.verwijderd_op IS NULL ORDER BY v.start_datum LIMIT 1`
    )
    .get(periodId, poolId) as PoolPeriode | undefined;
  if (volgende && ['OPEN', 'GESLOTEN'].includes(volgende.status) && !heeftRooster(volgende)) refreshCarryOverForPeriod(volgende.id, actorId);
}

interface PoolPeriode {
  id: string;
  start_datum: string;
  eind_datum: string;
  status: string;
  verwijderd_op: string | null;
}

/** A roster made, or being made: what it was made with no longer changes. */
function heeftRooster(p: PoolPeriode): boolean {
  return p.verwijderd_op === null && (['GEGENEREERD', 'GEPUBLICEERD'].includes(p.status) || hasRunningJobForPeriod(p.id));
}

/**
 * Brings the booked agreements of a pool in line with what counts: each one once, as a correction in the
 * first period after its own that has no roster yet. Idempotent, so it runs wherever that can change: a
 * takeover, opening, generating, removing a roster, the prullenbak.
 *
 * `maakt`: the period a roster is made for now. What is booked there is fixed with it, and so is every
 * other change of before it (verrekend_in_periode_id): its choice can no longer change.
 *
 * Someone who takes no part in that period keeps the saldo: the carry-over passes it on
 * (lib/carryOver.ts, nietMee).
 */
export function boekAfspraken(poolId: string, maakt: string | null = null): void {
  db.transaction(() => {
    const periodes = db
      .prepare('SELECT id, start_datum, eind_datum, status, verwijderd_op FROM dienstrooster_schedule_period WHERE pool_id = ? ORDER BY start_datum')
      .all(poolId) as PoolPeriode[];
    const met = new Set(periodes.filter((p) => p.id !== maakt && heeftRooster(p)).map((p) => p.id));
    const zetVast = db.prepare('UPDATE dienstrooster_overname SET verrekend_in_periode_id = ? WHERE id = ?');
    const geboekt = db.prepare('SELECT id, person_id, geldt_voor_periode_id AS periode, delta FROM dienstrooster_ledger_entry WHERE overname_id = ?');
    const weg = db.prepare('DELETE FROM dienstrooster_ledger_entry WHERE id = ?');
    const boek = db.prepare(
      `INSERT INTO dienstrooster_ledger_entry
         (id, person_id, pool_id, teller, geldt_voor_periode_id, datum, delta, reden, categorie, aangemaakt_door, aangemaakt_op, overname_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'CORRECTIE', ?, ?, ?)`
    );
    const dienst = db.prepare(
      'SELECT s.datum, st.teller FROM dienstrooster_shift_slot s JOIN dienstrooster_shift_type st ON st.id = s.shift_type_id WHERE s.id = ?'
    );

    for (const bron of periodes) {
      const tellend = new Set(bron.verwijderd_op === null ? tellendeAfspraken(bron.id).map((a) => a.id) : []);
      const doel = periodes.find(
        (p) => p.start_datum > bron.eind_datum && p.verwijderd_op === null && (p.id === maakt || (!met.has(p.id) && p.status !== 'CONCEPT'))
      );
      for (const rij of overnameRijen(bron.id)) {
        // Counted in a roster that is there: done, whatever happens to the agreement after.
        if (rij.verrekend_in_periode_id && met.has(rij.verrekend_in_periode_id)) continue;
        const vast = doel && doel.id === maakt ? maakt : null;
        if (rij.verrekend_in_periode_id !== vast) zetVast.run(vast, rij.id);

        const { datum, teller } = dienst.get(rij.slot_id) as { datum: string; teller: Teller };
        const nodig = new Map<string, number>();
        if (doel && tellend.has(rij.id)) {
          if (rij.delta_van !== 0) nodig.set(rij.van_person_id, rij.delta_van);
          if (rij.delta_naar !== 0) nodig.set(rij.naar_person_id!, rij.delta_naar);
        }
        // What is there already and right, stays as it was booked.
        for (const b of geboekt.all(rij.id) as Array<{ id: string; person_id: string; periode: string; delta: number }>) {
          if (doel && b.periode === doel.id && nodig.get(b.person_id) === b.delta) nodig.delete(b.person_id);
          else weg.run(b.id);
        }
        for (const [persoon, delta] of nodig) {
          boek.run(
            randomUUID(), persoon, poolId, teller, doel!.id, datum, delta,
            boekingReden(`${dienstWoord(teller, 1, true)} van ${isoNaarInvoer(datum)}`, persoon === rij.van_person_id, rij.soort),
            rij.aangemaakt_door, new Date().toISOString(), rij.id
          );
        }
      }
    }
  })();
}

function boekingReden(dienst: string, afgegeven: boolean, soort: OvernameSoort): string {
  if (afgegeven) return `${dienst} door een collega overgenomen`;
  return soort === 'OVERMACHT' ? `Ingevallen voor een collega: ${dienst[0].toLowerCase()}${dienst.slice(1)}` : `${dienst} overgenomen`;
}

const codenaam = (id: string | null): string =>
  (id && (db.prepare('SELECT codenaam FROM dienstrooster_person WHERE id = ?').get(id) as { codenaam: string } | undefined)?.codenaam) || 'iemand';

function tellerVan(slotId: string): Teller {
  return (
    db.prepare('SELECT st.teller FROM dienstrooster_shift_slot s JOIN dienstrooster_shift_type st ON st.id = s.shift_type_id WHERE s.id = ?').get(slotId) as {
      teller: Teller;
    }
  ).teller;
}

function afspraakTekst(slotId: string, vanId: string, naarId: string, keuze: Afspraak): string {
  return saldoZin(keuze, tellerVan(slotId), codenaam(naarId), codenaam(vanId));
}

export interface OvernameRegel {
  /** Null: a change of before 2.30.0, known from the log only. Choosing makes the row. */
  id: string | null;
  slot_id: string;
  datum: string;
  teller: Teller;
  van: string;
  naar: string;
  keuze: OvernameKeuze;
  aangemaakt_op: string;
  /** Lapsed since: the dienst went back, was changed again or is empty. */
  vervallen: boolean;
  /** Whether the choice can still change. */
  open: boolean;
  /** The period it counts in, for an agreement that counts. Null: the first one that is made after this. */
  telt_in: string | null;
  /** Lapsed, but a later roster was made with its saldo: the name of that period. */
  verwerkt_in: string | null;
  /** An ordinary change of after the next roster was made: it reaches no saldo (saldoZin). */
  te_laat: boolean;
  /** Who had it does not take part that day: only an ordinary change can be chosen (2.104.0). */
  vertrokken: boolean;
  /** People of this agreement who take no part in that period: their side waits. */
  wacht: string[];
}

/**
 * Changes by hand of before 2.30.0 in a roster that is definitief: the last one of a dienst that led to who
 * has it now. The log is the only place that knows them.
 */
function oudeWijzigingen(periodId: string): Array<{ slot_id: string; van: string; naar: string; op: string }> {
  if (!isDefinitiefRooster(periodId)) return [];
  return db
    .prepare(
      `SELECT bij.slot_id, af.person_id AS van, bij.person_id AS naar, bij.aangemaakt_op AS op
       FROM dienstrooster_assignment a
       JOIN dienstrooster_schedule_period p ON p.id = a.schedule_version_id
       JOIN dienstrooster_assignment_edit bij ON bij.toewijzing_id = a.id AND bij.edit_type = 'HANDMATIG_TOEWIJZEN' AND bij.person_id = a.person_id
       JOIN dienstrooster_assignment_edit af ON af.periode_id = bij.periode_id AND af.slot_id = bij.slot_id AND af.edit_type = 'HANDMATIG_VERWIJDEREN'
        AND af.aangemaakt_op = bij.aangemaakt_op AND af.person_id <> bij.person_id
       WHERE a.schedule_version_id = ? AND bij.aangemaakt_op >= p.definitief_op
         AND NOT EXISTS (SELECT 1 FROM dienstrooster_overname o WHERE o.slot_id = a.slot_id)
         AND NOT EXISTS (SELECT 1 FROM dienstrooster_assignment_edit later WHERE later.slot_id = a.slot_id AND later.aangemaakt_op > bij.aangemaakt_op)`
    )
    .all(periodId) as Array<{ slot_id: string; van: string; naar: string; op: string }>;
}

/** Whether a period after this one has a roster: then what was not agreed before is counted already. */
export function volgendeHeeftRooster(periodId: string): boolean {
  const eigen = db.prepare('SELECT pool_id, eind_datum FROM dienstrooster_schedule_period WHERE id = ?').get(periodId) as { pool_id: string; eind_datum: string };
  return (
    db
      .prepare('SELECT id, start_datum, eind_datum, status, verwijderd_op FROM dienstrooster_schedule_period WHERE pool_id = ? AND start_datum > ?')
      .all(eigen.pool_id, eigen.eind_datum) as PoolPeriode[]
  ).some(heeftRooster);
}

/** The list "Overgenomen diensten" of a period, by date of the dienst. */
export function overnameLijst(periodId: string): OvernameRegel[] {
  const eigen = db.prepare('SELECT pool_id FROM dienstrooster_schedule_period WHERE id = ?').get(periodId) as { pool_id: string } | undefined;
  if (!eigen) return [];
  const dienst = db.prepare(
    'SELECT s.datum, st.teller FROM dienstrooster_shift_slot s JOIN dienstrooster_shift_type st ON st.id = s.shift_type_id WHERE s.id = ?'
  );
  const boeking = db.prepare(
    `SELECT p.id, p.naam, p.start_datum, p.eind_datum, p.status, p.verwijderd_op, l.person_id
     FROM dienstrooster_ledger_entry l JOIN dienstrooster_schedule_period p ON p.id = l.geldt_voor_periode_id WHERE l.overname_id = ?`
  );
  const lid = db.prepare(
    `SELECT 1 FROM dienstrooster_pool_membership m JOIN dienstrooster_person p ON p.id = m.person_id
     WHERE m.pool_id = ? AND m.person_id = ? AND p.actief = 1 AND m.geldig_vanaf <= ? AND m.geldig_tot >= ?`
  );
  const uit: OvernameRegel[] = [];
  const dicht = volgendeHeeftRooster(periodId);
  for (const [slotId, stappen] of perDienst(overnameRijen(periodId))) {
    const { datum, teller } = dienst.get(slotId) as { datum: string; teller: Teller };
    for (const s of stappen) {
      if (s.soort === 'LEEG' || s.soort === 'TERUG') continue;
      // An ordinary change has lapsed when an agreement in its place would have.
      const vervallen = !telt(stappen.map((x) => (x.id === s.id ? { ...x, soort: 'OVERLEG' as const } : x))).has(s.id);
      const geboekt = boeking.all(s.id) as Array<PoolPeriode & { naam: string; person_id: string }>;
      const vast = geboekt.find((b) => b.id === s.verrekend_in_periode_id) ?? geboekt[0];
      uit.push({
        id: s.id, slot_id: slotId, datum, teller, van: codenaam(s.van_person_id), naar: codenaam(s.naar_person_id), keuze: s.soort, aangemaakt_op: s.aangemaakt_op,
        vervallen,
        open: !vervallen && !isVerrekend(s),
        telt_in: vervallen ? null : (vast?.naam ?? null),
        verwerkt_in: vervallen ? verwerktIn(s) : null,
        te_laat: !vervallen && dicht && !isVerrekend(s),
        vertrokken: doetDanNietMee(periodId, slotId, s.van_person_id),
        wacht: vervallen || !vast ? [] : geboekt.filter((b) => !lid.get(eigen.pool_id, b.person_id, b.eind_datum, b.start_datum)).map((b) => codenaam(b.person_id)),
      });
    }
  }
  for (const o of oudeWijzigingen(periodId)) {
    const { datum, teller } = dienst.get(o.slot_id) as { datum: string; teller: Teller };
    uit.push({
      id: null, slot_id: o.slot_id, datum, teller, van: codenaam(o.van), naar: codenaam(o.naar), keuze: 'GEWOON', aangemaakt_op: o.op,
      vervallen: false, open: !dicht, telt_in: null, verwerkt_in: null, te_laat: false, vertrokken: doetDanNietMee(periodId, o.slot_id, o.van), wacht: [],
    });
  }
  return uit.sort((a, b) => a.datum.localeCompare(b.datum) || a.aangemaakt_op.localeCompare(b.aangemaakt_op));
}

/** Counted in a later roster that is there now. */
function isVerrekend(s: Pick<OvernameRij, 'verrekend_in_periode_id'>): boolean {
  if (!s.verrekend_in_periode_id) return false;
  const p = db.prepare('SELECT id, start_datum, eind_datum, status, verwijderd_op FROM dienstrooster_schedule_period WHERE id = ?').get(s.verrekend_in_periode_id) as
    | PoolPeriode
    | undefined;
  return p !== undefined && heeftRooster(p);
}

export type KeuzeUitkomst = { ok: true; tekst: string | null; was: OvernameKeuze; vanId: string; naarId: string } | { ok: false; status: number; message: string };

/** Another choice for a change that is in the roster already, or the first one for a change of before 2.30.0. */
export function wijzigKeuze(periodId: string, slotId: string, id: string | null, keuze: OvernameKeuze, actorId: string): KeuzeUitkomst {
  const regel = overnameLijst(periodId).find((r) => r.id === id && r.slot_id === slotId);
  if (!regel) return { ok: false, status: 404, message: 'Deze wijziging staat niet meer in de lijst. Laad de pagina opnieuw.' };
  if (regel.vervallen) return { ok: false, status: 409, message: 'Deze afspraak is vervallen, omdat de dienst daarna nog is gewijzigd.' };
  if (!regel.open) {
    return { ok: false, status: 409, message: 'Er is al een rooster gemaakt waarin deze wijziging is meegeteld. Gebruik een correctie in de volgende periode.' };
  }
  if (regel.vertrokken && isAfspraak(keuze) && keuze !== regel.keuze) {
    return { ok: false, status: 409, message: `${regel.van} doet op die dag niet mee. De dienst telt gewoon mee voor ${regel.naar}.` };
  }
  const verschil = isAfspraak(keuze) ? VERSCHIL[keuze] : { van: 0, naar: 0 };
  let vanId = '';
  let naarId = '';
  db.transaction(() => {
    if (id === null) {
      const oud = oudeWijzigingen(periodId).find((o) => o.slot_id === slotId)!;
      [vanId, naarId] = [oud.van, oud.naar];
      db.prepare(
        `INSERT INTO dienstrooster_overname
           (id, period_id, slot_id, volgnummer, van_person_id, naar_person_id, soort, delta_van, delta_naar, aangemaakt_door, aangemaakt_op)
         VALUES (?, ?, ?, 1, ?, ?, ?, ?, ?, ?, ?)`
      ).run(randomUUID(), periodId, slotId, oud.van, oud.naar, keuze, verschil.van, verschil.naar, actorId, oud.op);
    } else {
      const rij = overnameRijen(periodId, slotId).find((r) => r.id === id)!;
      [vanId, naarId] = [rij.van_person_id, rij.naar_person_id!];
      db.prepare('UPDATE dienstrooster_overname SET soort = ?, delta_van = ?, delta_naar = ? WHERE id = ?').run(keuze, verschil.van, verschil.naar, id);
    }
    werkBij(periodId, actorId);
  })();
  return { ok: true, was: regel.keuze, vanId, naarId, tekst: isAfspraak(keuze) ? afspraakTekst(slotId, vanId, naarId, keuze) : null };
}
