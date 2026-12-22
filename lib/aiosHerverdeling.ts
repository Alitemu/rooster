/**
 * Voorstellen voor herverdeling for the AIOS (2.21.0), the AIOS's own copy of the achterwacht's
 * (lib/rebalanceSuggestions.ts, docs/development/diensten.md "Copied, not changed"): for an AIOS with more
 * of a soort than is fair for them (lib/aiosEerlijk.ts), which of their diensten could go to an AIOS who
 * still has room in it. A block goes whole, as the planner gives it whole (lib/aiosHandmatig.ts kiesDiensten).
 *
 * Suggestion only: nothing is written here. Accepting one is the planner's own change by hand
 * (POST /api/aios/periode/[id]/rooster/wijzigen), with its warnings, its reason on a published roster and its
 * "Ongedaan maken". Never proposed: an AIOS who cannot have it (not in the pool), a change that breaks a hard
 * rule or a mark (geblokkeerd, afwezig, parttimedag), one above 25%, one that takes the giver below their fair
 * range or the taker above theirs in any soort. A liever-niet day may be proposed, said as a warning, as the
 * achterwacht's are. Never on a definitief roster either (2.26.0, the planner's rule): everyone counts on it
 * then, and what is above or below fair goes into the saldo of the next quarter (lib/aiosSaldo.ts).
 */

import { aiosIsDefinitief } from '@/lib/aiosDefinitief';
import { aiosKandidaten } from '@/lib/aiosHandmatig';
import { laadAiosRooster, type AiosRoosterDienst } from '@/lib/aiosRooster';
import { EERLIJK_SOORTEN, type Bereik, type EerlijkSoort } from '@/lib/aiosEerlijk';
import { BLOK_VORM_LABELS } from '@/lib/aiosDiensten';
import type { AiosUitnodigPeriode } from '@/lib/aiosUitnodigen';

export interface AiosVoorstelKant {
  person_id: string;
  codenaam: string;
  /** How many of `soort` they have now, before the move. */
  aantal: number;
  bereik: Bereik;
}

export interface AiosVoorstel {
  /** The diensten that move together: one, or a whole block. */
  diensten: string[];
  naam: string;
  van_datum: string;
  tot_datum: string;
  soort: EerlijkSoort;
  /** How many of `soort` move. */
  hoeveel: number;
  van: AiosVoorstelKant;
  naar: AiosVoorstelKant;
  waarschuwingen: string[];
}

/** Warnings a suggestion may carry; every other one rules the AIOS out. */
const ZACHT: ReadonlySet<string> = new Set(['LIEVER_NIET']);

const SOORT_VAN_CODE: Record<string, EerlijkSoort | undefined> = {
  ND: 'nachten',
  DD: 'dagdiensten',
  ADW: 'weekendavonden',
  AD: 'weekavonden',
  UD: 'uitloopdiensten',
};

interface Eenheid {
  diensten: string[];
  naam: string;
  datums: string[];
  aios: string;
  per_soort: Map<EerlijkSoort, number>;
}

function soortenVan(dienst: AiosRoosterDienst, feestdag: boolean): EerlijkSoort[] {
  const s = SOORT_VAN_CODE[dienst.code];
  return [...(s ? [s] : []), ...(feestdag ? (['feestdagdiensten'] as const) : [])];
}

/**
 * What a unit is called: a block of more days by its block ("Avondblok zo t/m di", 2.24.0; it read "Avonddienst
 * weekend zo 17 jan tot en met di 19 jan" after its first day), anything else by its dienst.
 */
export function eenheidNaam(d: Pick<AiosRoosterDienst, 'naam' | 'blok'>): string {
  if (!d.blok || (d.blok.vorm !== 'ZO_DI' && d.blok.vorm !== 'WO_VR')) return d.naam;
  return `${d.blok.soort === 'NACHT' ? 'Nachtblok' : 'Avondblok'} ${BLOK_VORM_LABELS[d.blok.vorm]}`;
}

/** The roster as units that move together, per AIOS who has them. */
function eenheden(rooster: ReturnType<typeof laadAiosRooster>): Eenheid[] {
  const perSleutel = new Map<string, Eenheid>();
  for (const dag of rooster.dagen) {
    for (const d of dag.diensten) {
      if (!d.aios) continue;
      const sleutel = d.blok && d.blok.vorm !== 'LOS' ? `blok|${d.blok.id}` : `dienst|${d.slot_id}`;
      let e = perSleutel.get(sleutel);
      if (!e) {
        e = { diensten: [], naam: eenheidNaam(d), datums: [], aios: d.aios.id, per_soort: new Map() };
        perSleutel.set(sleutel, e);
      }
      // A block that is no longer one AIOS's is not moved as a whole.
      if (e.aios !== d.aios.id) e.aios = '';
      e.diensten.push(d.slot_id);
      e.datums.push(dag.datum);
      for (const s of soortenVan(d, dag.dag_soort === 'FEESTDAG')) e.per_soort.set(s, (e.per_soort.get(s) ?? 0) + 1);
    }
  }
  return [...perSleutel.values()].filter((e) => e.aios !== '');
}

export function aiosHerverdelingVoorstellen(period: AiosUitnodigPeriode): AiosVoorstel[] {
  if (period.status !== 'GEGENEREERD' && period.status !== 'GEPUBLICEERD') return [];
  if (aiosIsDefinitief(period.id)) return [];
  const rooster = laadAiosRooster(period);
  const per = new Map(rooster.per_aios.map((a) => [a.person_id, a]));
  const aantal = new Map<string, number>(); // `${aios}|${soort}`
  for (const a of rooster.per_aios) for (const { soort } of EERLIJK_SOORTEN) aantal.set(`${a.person_id}|${soort}`, a[soort]);
  const tel = (aios: string, soort: EerlijkSoort) => aantal.get(`${aios}|${soort}`) ?? 0;
  const bereik = (aios: string, soort: EerlijkSoort) => per.get(aios)?.eerlijk[soort] ?? null;

  const alle = eenheden(rooster);
  // Days a suggestion already gives someone: two suggestions never give one AIOS two diensten on one day.
  const bezet = new Map<string, Set<string>>();
  const voorstellen: AiosVoorstel[] = [];

  for (const { soort } of EERLIJK_SOORTEN) {
    for (const gever of rooster.per_aios) {
      const r = bereik(gever.person_id, soort);
      if (!r) continue;
      for (const e of alle.filter((x) => x.aios === gever.person_id && (x.per_soort.get(soort) ?? 0) > 0)) {
        if (tel(gever.person_id, soort) <= r.tot) break;
        // The giver stays within (or above) their fair range in every soort the unit holds.
        const geverBlijft = [...e.per_soort].every(([s, n]) => {
          const b = bereik(gever.person_id, s);
          return !b || tel(gever.person_id, s) - n >= b.van;
        });
        if (!geverBlijft) continue;
        const { kandidaten } = aiosKandidaten(period, e.diensten);
        const nemer = kandidaten
          .filter((k) => k.kan && !k.nu && k.waarschuwingen.every((w) => ZACHT.has(w.code)))
          .filter((k) => !e.datums.some((d) => bezet.get(k.person_id)?.has(d)))
          .filter((k) =>
            [...e.per_soort].every(([s, n]) => {
              const b = bereik(k.person_id, s);
              return b !== null && tel(k.person_id, s) + n <= b.tot;
            })
          )
          .sort(
            (x, y) =>
              x.waarschuwingen.length - y.waarschuwingen.length ||
              tel(x.person_id, soort) - bereik(x.person_id, soort)!.van - (tel(y.person_id, soort) - bereik(y.person_id, soort)!.van) ||
              Number(y.voorkeur) - Number(x.voorkeur) ||
              x.codenaam.localeCompare(y.codenaam, 'nl')
          )[0];
        if (!nemer) continue;
        const hoeveel = e.per_soort.get(soort)!;
        voorstellen.push({
          diensten: e.diensten,
          naam: e.naam,
          van_datum: e.datums[0],
          tot_datum: e.datums[e.datums.length - 1],
          soort,
          hoeveel,
          van: { person_id: gever.person_id, codenaam: gever.codenaam, aantal: tel(gever.person_id, soort), bereik: r },
          naar: { person_id: nemer.person_id, codenaam: nemer.codenaam, aantal: tel(nemer.person_id, soort), bereik: bereik(nemer.person_id, soort)! },
          waarschuwingen: nemer.waarschuwingen.map((w) => w.tekst),
        });
        for (const [s, n] of e.per_soort) {
          aantal.set(`${gever.person_id}|${s}`, tel(gever.person_id, s) - n);
          aantal.set(`${nemer.person_id}|${s}`, tel(nemer.person_id, s) + n);
        }
        const dagen = bezet.get(nemer.person_id) ?? new Set<string>();
        for (const d of e.datums) dagen.add(d);
        bezet.set(nemer.person_id, dagen);
        // The unit is the taker's now: it is not proposed again.
        e.aios = nemer.person_id;
      }
    }
  }
  return voorstellen;
}
