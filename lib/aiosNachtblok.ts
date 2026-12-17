/**
 * Enough part-timers for the night blocks of Sunday to Tuesday? (1.6.0, counted again in 2.24.0)
 *
 * Hard rule 5 (docs/aios-rooster.md): whoever has 0,9 fte or more never
 * does the night block zo-di. An AIOS who entered no part-time days counts
 * as 1,0. With too few part-timers known those nights stay empty, and the
 * planner saw it only afterwards: 39 empty nights in a quarter of twelve
 * AIOS, none of whom had entered a day (audit per role, R-02). The page
 * warns before the roster is made. It is a warning: making the roster stays
 * possible, and the rule itself is untouched (aios-solver/model.py,
 * aios-solver/controle.py, lib/aiosRegels.ts).
 *
 * Since 2.24.0 nobody gets more nights than the top of their fair range
 * (aios-solver/model.py max_nachten; the planner's choice after the only
 * part-timer got 33 nights): who may do these blocks does about as many
 * as their fair nights allow, and the rest stays empty. So the page counts
 * that: per part-timer the fair share of all nights (fte x werkdagen, the
 * saldo of nights included, as the solver counts it), rounded up, in whole
 * blocks of three. Fewer such blocks than the quarter has, and the page says
 * about how many stay empty. Before 2.24.0 the limit was three blocks per
 * part-timer, which the solver did not keep to.
 *
 * A block cut up around feestdagen is loose nights anyone may do, so it does
 * not count. An AIOS who is being worked in or has interrupted the training
 * during a block cannot do that block.
 *
 * No db import: the count is tested on plain data.
 */

/** As in lib/aiosRegels.ts: from this fte on, no night block zo-di. */
const GEEN_NACHTBLOK_VANAF_FTE = 0.9;
const NACHTEN_PER_BLOK = 3;

type Tijdvak = { van: string; tot: string };

export interface NachtblokInvoer {
  blokken: ReadonlyArray<{ id: string; soort: string; vorm: string }>;
  diensten: ReadonlyArray<{ datum: string; blok_id: string | null; code: string }>;
  feestdagen?: ReadonlyArray<string>;
  aios: ReadonlyArray<{
    fte: number;
    beschikbaar: ReadonlyArray<Tijdvak>;
    onderbreking: Tijdvak | null;
    inwerken: Tijdvak | null;
    saldo_nachten?: number;
  }>;
}

export interface NachtblokStand {
  /** The night blocks zo-di of the quarter that are still a block. */
  blokken: number;
  /** The AIOS who may do at least one of them. */
  mogen: number;
  /** About how many of them stay empty: more than the fair nights of who may do them. */
  leeg: number;
  tekort: boolean;
}

const binnen = (dag: string, vak: Tijdvak | null) => vak !== null && dag >= vak.van && dag <= vak.tot;

function weekdag(dag: string): number {
  return new Date(`${dag}T12:00:00Z`).getUTCDay();
}

export function nachtblokStand(invoer: NachtblokInvoer): NachtblokStand {
  const dagenPerBlok = new Map<string, string[]>();
  for (const b of invoer.blokken) if (b.soort === 'NACHT' && b.vorm === 'ZO_DI') dagenPerBlok.set(b.id, []);
  for (const d of invoer.diensten) if (d.blok_id !== null) dagenPerBlok.get(d.blok_id)?.push(d.datum);
  const blokken = [...dagenPerBlok.values()].filter((dagen) => dagen.length > 0);

  type Aios = NachtblokInvoer['aios'][number];
  const kan = (a: Aios, dagen: string[]) =>
    dagen.every((dag) => a.beschikbaar.some((vak) => binnen(dag, vak)) && !binnen(dag, a.onderbreking) && !binnen(dag, a.inwerken));

  // The fair share of nights, as aios-solver/model.py counts it: fte x the werkdagen after an inwerkperiode.
  const feest = new Set(invoer.feestdagen ?? []);
  const dagen = [...new Set(invoer.diensten.map((d) => d.datum))].sort();
  const werkdagen = (a: Aios) =>
    dagen.filter(
      (dag) =>
        weekdag(dag) >= 1 &&
        weekdag(dag) <= 5 &&
        !feest.has(dag) &&
        a.beschikbaar.some((vak) => binnen(dag, vak)) &&
        !binnen(dag, a.onderbreking) &&
        !(a.inwerken && dag <= a.inwerken.tot),
    ).length;
  const nachten = invoer.diensten.filter((d) => d.code === 'ND').length;
  const gewicht = invoer.aios.map((a) => a.fte * werkdagen(a));
  const som = gewicht.reduce((x, y) => x + y, 0);

  let mogen = 0;
  let haalbaar = 0;
  invoer.aios.forEach((a, i) => {
    if (a.fte >= GEEN_NACHTBLOK_VANAF_FTE) return;
    const eigen = blokken.filter((d) => kan(a, d)).length;
    if (eigen === 0) return;
    mogen++;
    const deel = (som > 0 ? (nachten * gewicht[i]) / som : 0) + (a.saldo_nachten ?? 0);
    const hoogstens = Math.max(0, Math.ceil(Math.round(deel * 100) / 100));
    haalbaar += Math.min(eigen, Math.floor(hoogstens / NACHTEN_PER_BLOK));
  });
  const leeg = Math.max(0, blokken.length - haalbaar);
  return { blokken: blokken.length, mogen, leeg, tekort: leeg > 0 };
}

/** The warning on the page, or nothing when there are enough part-timers. */
export function nachtblokWaarschuwing(stand: NachtblokStand): string | null {
  if (!stand.tekort) return null;
  const wie =
    stand.mogen === 0
      ? 'Geen enkele AIOS mag die doen'
      : stand.mogen === 1
        ? 'Maar 1 AIOS mag die doen'
        : `Maar ${stand.mogen} AIOS mogen die doen`;
  const leeg =
    stand.leeg === stand.blokken
      ? 'dus deze blokken blijven allemaal leeg.'
      : stand.leeg === 1
        ? 'dus ongeveer 1 van deze blokken blijft leeg.'
        : `dus ongeveer ${stand.leeg} van deze blokken blijven leeg.`;
  return (
    `Te weinig AIOS in deeltijd voor de nachtblokken van zondag tot en met dinsdag. Dit kwartaal heeft er ${stand.blokken}. ` +
    `${wie}: alleen wie een deeltijdfactor lager dan 0,9 heeft, bijvoorbeeld 0,8. ` +
    `Niemand krijgt meer nachten dan eerlijk, ${leeg} ` +
    'Controleer of alle AIOS hun parttimedagen juist hebben opgegeven. Wie niets heeft opgegeven, telt als voltijd.'
  );
}
