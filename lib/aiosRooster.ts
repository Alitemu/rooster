/**
 * An AIOS quarter's roster as the planner sees it (docs/aios-rooster.md,
 * step 4): per day its diensten with who has them, and per AIOS what they
 * got, their points and dienstpercentage (G13: green under 25%, red above,
 * a warning and never a refusal, G6). Counted from the roster itself, so a
 * change by hand counts the same as what the solver made. A block the
 * planner cut up around feestdagen shows as vorm LOS, as the solver got it
 * (lib/aiosFeestdagBlokken.ts); the second night of New Year's Eve is an ND
 * without a block. And what the roster breaks of the hard rules
 * (lib/aiosRegels.ts): nothing as the solver made it, but a change by hand
 * may (step 4c, F8).
 */

import { db } from '@/db/client';
import { aiosSolverInvoer } from '@/lib/aiosSolverInvoer';
import { aiosWerkdagen, dienstpercentage } from '@/lib/aiosFte';
import type { AiosCode, BlokSoort, BlokVorm, DagSoort } from '@/lib/aiosDiensten';
import type { AiosUitnodigPeriode } from '@/lib/aiosUitnodigen';
import { controleerAiosRooster, regelZin, type Regel } from '@/lib/aiosRegels';
import { aiosSaldi, aiosSaldoWoorden, type SaldoBron } from '@/lib/aiosSaldo';
import { aiosDienstenNaVertrek } from '@/lib/aiosDienstenNaVertrek';
import { fellowNacht } from '@/lib/aiosToetsNacht';
import { aiosJaarPercentages } from '@/lib/aiosJaarPercentage';
import { eerlijkBereik, type Bereik, type EerlijkSoort } from '@/lib/aiosEerlijk';
import { aiosDienstenOpLaatVerlof } from '@/lib/aiosVerlofNaSluiten';
import { opgeknipteBlokken } from '@/lib/aiosFeestdagBlokken';

export interface AiosRoosterDienst {
  slot_id: string;
  code: AiosCode;
  naam: string;
  start_tijd: string;
  eind_tijd: string;
  blok: { id: string; soort: BlokSoort; vorm: BlokVorm } | null;
  aios: { id: string; codenaam: string } | null;
  // That AIOS does not take part on this day (any more), today or later: somebody else has to do it (2.103.0).
  na_vertrek: boolean;
  // What that AIOS marked on it: a block taken from the part above half shows as geblokkeerd.
  markering: 'ABSOLUUT' | 'LIEVER_NIET' | 'VOORKEUR' | null;
}

export interface AiosRoosterDag {
  datum: string;
  iso_week: number;
  dag_soort: DagSoort;
  feestdag_naam: string | null;
  // The night before the voortgangstoets: a fellow does it (lib/aiosVoortgangstoets.ts).
  fellow_nacht: boolean;
  diensten: AiosRoosterDienst[];
}

export interface AiosRoosterPerAios {
  person_id: string;
  codenaam: string;
  fte: number;
  werkdagen: number;
  punten: number;
  dienstpercentage: number | null;
  nachten: number;
  avonden: number;
  dagdiensten: number;
  uitloopdiensten: number;
  feestdagdiensten: number;
  // `avonden` split in the two soorten the solver shares apart (0.903.0).
  weekavonden: number;
  weekendavonden: number;
  // The fair range per soort, from the solver's share (lib/aiosEerlijk.ts); null before the roster is made, and for
  // a soort whose share a quarter made by an older version does not have.
  eerlijk: Record<EerlijkSoort, Bereik | null>;
  blokken: number;
  liever_niet: number;
  voorkeur: number;
  geblokkeerd: number;
  // What they carried into this quarter, in words, and from where (lib/aiosSaldo.ts).
  saldo: string;
  saldo_bron: SaldoBron;
  // The solver's fair share for them, once the roster is made.
  doel_punten: number | null;
  // Over this quarter and the three before it, as far as known (lib/aiosJaarPercentage.ts).
  jaar_percentage: number | null;
  jaar_kwartalen: number;
}

export interface AiosRoosterOvertreding {
  regel: Regel;
  tekst: string;
  wie: string[]; // codenamen; "leeg" for a dienst of a block without one
  datums: string[];
}

export interface AiosRooster {
  dagen: AiosRoosterDag[];
  per_aios: AiosRoosterPerAios[];
  leeg: number;
  overtredingen: AiosRoosterOvertreding[];
  // Per AIOS the days with a dienst on leave entered too late for the generation (lib/aiosVerlofNaSluiten.ts).
  laat_verlof: Array<{ codenaam: string; datums: string[] }>;
  // A dienst was given or emptied by hand since the roster was last made: the heading says so (lib/aiosTeksten.ts aiosDienstroosterStatus).
  handmatig: boolean;
}

export function laadAiosRooster(period: AiosUitnodigPeriode): AiosRooster {
  const rows = db
    .prepare(
      `SELECT sl.id AS slot_id, sl.datum, sl.iso_week, sl.weekend_id, sl.is_feestdag, sl.feestdag_naam,
              st.code, st.naam, st.start_tijd, st.eind_tijd, st.punten,
              b.id AS blok_id, b.soort AS blok_soort, b.vorm AS blok_vorm,
              a.person_id, p.codenaam, av.blocking_level AS markering
       FROM dienstrooster_shift_slot sl
       JOIN dienstrooster_shift_type st ON st.id = sl.shift_type_id
       LEFT JOIN dienstrooster_shift_block b ON b.id = sl.shift_block_id
       LEFT JOIN dienstrooster_assignment a ON a.slot_id = sl.id AND a.schedule_version_id = sl.period_id
       LEFT JOIN dienstrooster_person p ON p.id = a.person_id
       LEFT JOIN dienstrooster_availability av ON av.slot_id = sl.id AND av.person_id = a.person_id
       WHERE sl.period_id = ? AND st.code IS NOT NULL
       ORDER BY sl.datum, st.start_tijd, st.eind_tijd, sl.shift_block_id IS NULL`
    )
    .all(period.id) as Array<{
    slot_id: string;
    datum: string;
    iso_week: number;
    weekend_id: string | null;
    is_feestdag: number;
    feestdag_naam: string | null;
    code: AiosCode;
    naam: string;
    start_tijd: string;
    eind_tijd: string;
    punten: number;
    blok_id: string | null;
    blok_soort: BlokSoort | null;
    blok_vorm: BlokVorm | null;
    person_id: string | null;
    codenaam: string | null;
    markering: AiosRoosterDienst['markering'];
  }>;

  const opgeknipt = opgeknipteBlokken(period.id);
  for (const r of rows) if (r.blok_id && opgeknipt.has(r.blok_id)) r.blok_vorm = 'LOS';

  const weg = new Set(aiosDienstenNaVertrek(period.id).map((d) => d.slot_id));
  const fellow = fellowNacht(period.id);
  const dagen: AiosRoosterDag[] = [];
  for (const r of rows) {
    let dag = dagen[dagen.length - 1];
    if (!dag || dag.datum !== r.datum) {
      dag = {
        datum: r.datum,
        iso_week: r.iso_week,
        dag_soort: r.is_feestdag ? 'FEESTDAG' : r.weekend_id ? 'WEEKEND' : 'WERKDAG',
        feestdag_naam: r.feestdag_naam,
        fellow_nacht: r.datum === fellow,
        diensten: [],
      };
      dagen.push(dag);
    }
    dag.diensten.push({
      slot_id: r.slot_id,
      code: r.code,
      naam: r.naam,
      start_tijd: r.start_tijd,
      eind_tijd: r.eind_tijd,
      blok: r.blok_id && r.blok_soort && r.blok_vorm ? { id: r.blok_id, soort: r.blok_soort, vorm: r.blok_vorm } : null,
      aios: r.person_id && r.codenaam ? { id: r.person_id, codenaam: r.codenaam } : null,
      na_vertrek: weg.has(r.slot_id),
      markering: r.person_id ? r.markering ?? null : null,
    });
  }

  // fte, Geldig vanaf/tot and onderbreking as the solver is told them.
  const invoer = aiosSolverInvoer(period, 60);
  const feestdagen = new Set(invoer.feestdagen);
  const bron = aiosSaldi(period, invoer.aios.map((a) => a.id));
  const doel = new Map(
    (db
      .prepare(
        `SELECT person_id, doel_punten, doel_feestdagen, doel_nachten, doel_dagen, doel_weekendavonden, doel_weekavonden, doel_uitloopdiensten
         FROM dienstrooster_aios_doel WHERE period_id = ?`
      )
      .all(period.id) as Array<{
      person_id: string;
      doel_punten: number;
      doel_feestdagen: number;
      doel_nachten: number | null;
      doel_dagen: number | null;
      doel_weekendavonden: number | null;
      doel_weekavonden: number | null;
      doel_uitloopdiensten: number | null;
    }>).map((d) => [d.person_id, d])
  );
  const bereik = (waarde: number | null | undefined) => (waarde === null || waarde === undefined ? null : eerlijkBereik(waarde));
  const per_aios = invoer.aios.map((a): AiosRoosterPerAios => {
    const mijn = rows.filter((r) => r.person_id === a.id);
    const d = doel.get(a.id);
    const tiende = Math.round(mijn.reduce((som, r) => som + r.punten, 0) * 10) / 10;
    const werkdagen = aiosWerkdagen(a, period.start_datum, period.eind_datum, feestdagen);
    const vakken = (niveau: string) =>
      new Set(mijn.filter((r) => r.markering === niveau).map((r) => (r.blok_vorm && r.blok_vorm !== 'LOS' ? r.blok_id : r.slot_id))).size;
    return {
      person_id: a.id,
      codenaam: (db.prepare('SELECT codenaam FROM dienstrooster_person WHERE id = ?').get(a.id) as { codenaam: string }).codenaam,
      fte: a.fte,
      werkdagen,
      punten: tiende,
      dienstpercentage: dienstpercentage(tiende, werkdagen, a.fte),
      nachten: mijn.filter((r) => r.code === 'ND').length,
      avonden: mijn.filter((r) => r.code === 'AD' || r.code === 'ADW').length,
      dagdiensten: mijn.filter((r) => r.code === 'DD').length,
      uitloopdiensten: mijn.filter((r) => r.code === 'UD').length,
      feestdagdiensten: mijn.filter((r) => r.is_feestdag).length,
      weekavonden: mijn.filter((r) => r.code === 'AD').length,
      weekendavonden: mijn.filter((r) => r.code === 'ADW').length,
      eerlijk: {
        nachten: bereik(d?.doel_nachten),
        dagdiensten: bereik(d?.doel_dagen),
        weekendavonden: bereik(d?.doel_weekendavonden),
        weekavonden: bereik(d?.doel_weekavonden),
        uitloopdiensten: bereik(d?.doel_uitloopdiensten),
        feestdagdiensten: bereik(d?.doel_feestdagen),
      },
      blokken: new Set(mijn.filter((r) => r.blok_id).map((r) => (r.blok_vorm === 'LOS' ? r.slot_id : r.blok_id))).size,
      liever_niet: vakken('LIEVER_NIET'),
      voorkeur: vakken('VOORKEUR'),
      geblokkeerd: vakken('ABSOLUUT'),
      saldo: aiosSaldoWoorden(a),
      saldo_bron: bron.get(a.id)!.bron,
      doel_punten: d?.doel_punten ?? null,
      jaar_percentage: null,
      jaar_kwartalen: 1,
    };
  });
  const jaar = aiosJaarPercentages(period, per_aios);
  for (const a of per_aios) {
    const j = jaar.get(a.person_id)!;
    a.jaar_percentage = j.percentage;
    a.jaar_kwartalen = j.kwartalen;
  }
  per_aios.sort((x, y) => x.codenaam.localeCompare(y.codenaam, 'nl'));

  const codenaam = new Map(per_aios.map((a) => [a.person_id, a.codenaam]));
  const datum = new Map(rows.map((r) => [r.slot_id, r.datum]));
  const rooster = new Map(rows.filter((r) => r.person_id).map((r) => [r.slot_id, r.person_id!]));
  const overtredingen = controleerAiosRooster(invoer, rooster).map(
    ([regel, wie, ids]): AiosRoosterOvertreding => ({
      regel,
      tekst: regelZin(regel),
      // The block's: every one in it joined, "-" for its empty diensten.
      wie: wie.split(',').map((id) => (id === '-' ? 'leeg' : codenaam.get(id) ?? id)),
      // A dienst's day, or the day itself (a weekend's Saturday, a night); a counter has none.
      datums: [...new Set(ids.map((id) => datum.get(id) ?? (/^\d{4}-\d{2}-\d{2}$/.test(id) ? id : null)).filter((d) => d !== null))].sort(),
    })
  );
  // The edits stay when the roster is made again, so only those since the last generation count.
  const handmatig = Boolean(
    db
      .prepare(
        `SELECT 1 FROM dienstrooster_assignment_edit ae
         WHERE ae.periode_id = ? AND ae.edit_type LIKE 'HANDMATIG%'
           AND ae.aangemaakt_op >= COALESCE((SELECT gemaakt_op FROM dienstrooster_aios_generatie WHERE period_id = ?), '')
         LIMIT 1`
      )
      .get(period.id, period.id)
  );
  return {
    dagen,
    per_aios,
    leeg: rows.filter((r) => !r.person_id).length,
    overtredingen,
    laat_verlof: aiosDienstenOpLaatVerlof(period.id),
    handmatig,
  };
}
