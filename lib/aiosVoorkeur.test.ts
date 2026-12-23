import { describe, it, expect } from 'vitest';
import fc from 'fast-check';
import {
  blokkadeTellers,
  bovenHelftPlanner,
  bovenHelftUitleg,
  LEGE_WENS,
  vakKeuzes,
  vakStand,
  volgendeVakStand,
  type Bron,
  type Niveau,
  type VoorkeurVak,
} from './aiosVoorkeur';

/**
 * The rule (components/AiosPreferences.tsx): a tap on a box goes leeg,
 * voorkeur, liever niet, geblokkeerd and back to leeg, skipping what the
 * server refuses (lib/aiosPreferences.ts setAiosVoorkeur): geblokkeerd with
 * a feestdag in the box, and anything that says less than leave or a
 * part-time day on one of its diensten. A box where that leaves one choice
 * is fixed. Found in the browser: back from the last choice to leeg went
 * missing (null read as "no choice").
 */

const dienst = (level: Niveau | null, bron: Bron | null = level ? 'MANUAL' : null) => ({ level, bron });
const vak = (diensten: VoorkeurVak['diensten'], feestdag = false): VoorkeurVak => ({ diensten, feestdag });

/** Taps from leeg until the box is leeg again, at most eight. */
function rondje(start: VoorkeurVak, n = 3): Array<Niveau | null> {
  const standen: Array<Niveau | null> = [];
  let huidig = start;
  for (let i = 0; i < 8; i++) {
    const volgende = volgendeVakStand(huidig);
    standen.push(volgende);
    huidig = vak(
      huidig.diensten.map((d) => (d.bron === 'MANUAL' || !d.level ? dienst(volgende) : d)),
      huidig.feestdag
    );
    if (volgende === null) break;
  }
  return standen.slice(0, n + 1);
}

describe('tapping a box', () => {
  it('goes voorkeur, liever niet, geblokkeerd and back to leeg', () => {
    expect(rondje(vak([dienst(null)]))).toEqual(['VOORKEUR', 'LIEVER_NIET', 'ABSOLUUT', null]);
    // A block: all its diensten at once.
    expect(rondje(vak([dienst(null), dienst(null), dienst(null)]))).toEqual(['VOORKEUR', 'LIEVER_NIET', 'ABSOLUUT', null]);
  });

  it('skips geblokkeerd with a feestdag in the box, and comes back to leeg', () => {
    expect(rondje(vak([dienst(null)], true), 2)).toEqual(['VOORKEUR', 'LIEVER_NIET', null]);
    expect(volgendeVakStand(vak([dienst('LIEVER_NIET')], true))).toBeNull();
  });

  it('offers nothing that says less than leave or a part-time day, and fixes a box with one choice left', () => {
    const verlof = vak([dienst(null), dienst('ABSOLUUT', 'ABSENCE'), dienst(null)]);
    expect(vakKeuzes(verlof)).toEqual(['ABSOLUUT']);
    expect(vakStand(verlof)).toBe('ABSOLUUT');
    // Leave on a feestdag is liever niet, and geblokkeerd is not possible there.
    const feestdagVerlof = vak([dienst('LIEVER_NIET', 'ABSENCE')], true);
    expect(vakKeuzes(feestdagVerlof)).toEqual(['LIEVER_NIET']);
    expect(vakKeuzes(vak([dienst('ABSOLUUT', 'PARTTIME')]))).toEqual(['ABSOLUUT']);
    // A part-time day's evening is liever niet until the AIOS says
    // otherwise (0.82.0): leeg brings it back, so liever niet is not offered twice.
    const pt = vak([dienst(null), dienst('LIEVER_NIET', 'PARTTIME'), dienst(null)]);
    expect(vakKeuzes(pt)).toEqual([null, 'VOORKEUR', 'ABSOLUUT']);
    expect(vakStand(pt)).toBe('LIEVER_NIET');
    expect(volgendeVakStand(pt)).toBe('VOORKEUR');
  });

  it('shows the own mark, or what leave holds over it', () => {
    expect(vakStand(vak([dienst('VOORKEUR'), dienst('VOORKEUR')]))).toBe('VOORKEUR');
    expect(vakStand(vak([dienst(null)]))).toBeNull();
    expect(vakStand(vak([dienst('VOORKEUR'), dienst('ABSOLUUT', 'ABSENCE')]))).toBe('ABSOLUUT');
  });
});

/**
 * The rule above half (docs/aios-rooster.md, "Verzoeken van de AIOS"):
 * who blocks more than half of a group keeps half as hard blocks; the
 * AIOS's solver may still roster them on at most the part above half,
 * and the screen says how many. Blocked minus that part is never more
 * than half, and the part is there exactly when the warning is.
 */
describe('the part above half', () => {
  const dagdiensten = (totaal: number, geblokkeerd: number) => [
    {
      datum: '2097-04-13',
      dag_soort: 'WEEKEND' as const,
      diensten: Array.from({ length: totaal }, (_, i) => ({
        slot_id: `s${i}`,
        code: 'DD' as const,
        naam: 'Dagdienst',
        start_tijd: '08:00',
        eind_tijd: '17:00',
        blok: null,
        ...(i < geblokkeerd ? dienst('ABSOLUUT') : dienst(null)),
      })),
    },
  ];
  const dd = (totaal: number, geblokkeerd: number) =>
    blokkadeTellers(dagdiensten(totaal, geblokkeerd), LEGE_WENS).find((t) => t.groep === 'DAGDIENSTEN')!;

  it('is 0 at half and the count above it after', () => {
    expect(dd(8, 4)).toMatchObject({ boven_helft: false, erboven: 0 });
    expect(dd(8, 5)).toMatchObject({ boven_helft: true, erboven: 1 });
    expect(dd(7, 3)).toMatchObject({ boven_helft: false, erboven: 0 });
    expect(dd(7, 4)).toMatchObject({ boven_helft: true, erboven: 1 });
    expect(dd(20, 12)).toMatchObject({ boven_helft: true, erboven: 2 });
    expect(dd(0, 0)).toMatchObject({ boven_helft: false, erboven: 0 });
  });

  it('leaves at most half hard, and is there exactly when the warning is', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: 60 }).chain((totaal) => fc.tuple(fc.constant(totaal), fc.integer({ min: 0, max: totaal }))),
        ([totaal, geblokkeerd]) => {
          const t = dd(totaal, geblokkeerd);
          expect(t.geblokkeerd - t.erboven).toBeLessThanOrEqual(Math.floor(totaal / 2));
          expect(t.erboven > 0).toBe(t.boven_helft);
          expect(t.erboven).toBeLessThanOrEqual(t.geblokkeerd);
        }
      )
    );
  });

  it('tells the AIOS and the planner how many may still be rostered, in words', () => {
    const t = dd(20, 12);
    expect(bovenHelftUitleg(t)).toContain('hoogstens 2 van je geblokkeerde dagdiensten in het weekend alsnog bij jou inplannen');
    expect(bovenHelftPlanner(t)).toBe(
      'Meer dan de helft van de dagdiensten in het weekend geblokkeerd: 12 van de 20. ' +
        'Het rooster kan er hoogstens 2 van alsnog bij deze AIOS inplannen.'
    );
  });
});

/**
 * Only what can be blocked counts, also in the total (the planner's choice,
 * October 2026): a feestdag can't be blocked, nor a block with a feestdag
 * in it (vakKeuzes), so neither is in its counter's total. With them in,
 * the half lay too high.
 */
describe('the counters leave out the feestdagen', () => {
  type Dag = Parameters<typeof blokkadeTellers>[0][number];
  const dag = (dag_soort: 'WERKDAG' | 'WEEKEND' | 'FEESTDAG', diensten: Dag['diensten'], datum = '2097-04-13'): Dag => ({ datum, dag_soort, diensten });
  const los = (code: 'UD' | 'DD', id: string, level: Niveau | null = null) => ({
    slot_id: id,
    code,
    naam: code,
    start_tijd: '08:00',
    eind_tijd: '17:00',
    blok: null,
    ...dienst(level),
  });
  const blok = (id: string, slot: string, level: Niveau | null = null) => ({
    slot_id: slot,
    code: 'AD' as const,
    naam: 'Avonddienst',
    start_tijd: '17:00',
    eind_tijd: '23:30',
    blok: { id, soort: 'AVOND' as const, vorm: 'ZO_DI' as const, start_datum: '2097-04-25', eind_datum: '2097-04-27' },
    ...dienst(level),
  });
  const tellers = (dagen: Dag[], wens = LEGE_WENS) => Object.fromEntries(blokkadeTellers(dagen, wens).map((t) => [t.groep, t]));

  it('counts a dagdienst on a feestdag in neither the blocked nor the total', () => {
    const t = tellers([
      dag('WEEKEND', [los('DD', 'za', 'ABSOLUUT')]),
      dag('WEEKEND', [los('DD', 'zo')]),
      dag('FEESTDAG', [los('DD', 'pasen')]),
      dag('FEESTDAG', [los('DD', 'koningsdag')]),
    ]);
    // 1 of 2, not 1 of 4: the two feestdagen are not the AIOS's to block.
    expect(t.DAGDIENSTEN).toMatchObject({ geblokkeerd: 1, totaal: 2, boven_helft: false });
    expect(tellers([dag('WEEKEND', [los('DD', 'za', 'ABSOLUUT')]), dag('FEESTDAG', [los('DD', 'pasen')])]).DAGDIENSTEN).toMatchObject({
      totaal: 1,
      boven_helft: true,
      erboven: 1,
    });
  });

  it('leaves a block with a feestdag in it out of the total', () => {
    const t = tellers([
      dag('WEEKEND', [blok('a', 'a1', 'ABSOLUUT')]),
      dag('WERKDAG', [blok('a', 'a2', 'ABSOLUUT')]),
      dag('WEEKEND', [blok('b', 'b1')]),
      dag('FEESTDAG', [blok('b', 'b2')]),
      dag('WEEKEND', [blok('c', 'c1')]),
    ]);
    // Blocks a and c count, b has a feestdag in it.
    expect(t.AVONDBLOKKEN).toMatchObject({ geblokkeerd: 1, totaal: 2, boven_helft: false });
  });

  // 2.27.0, hard rule 1: nothing outside Geldig vanaf/tot, nothing in an onderbreking van de opleiding.
  it('leaves out what this AIOS can never get: not in service, a block reaching past it, an onderbreking', () => {
    const uit = <D extends object>(d: D) => ({ ...d, niet_in_dienst: true });
    const t = tellers([
      dag('WERKDAG', [los('UD', 'u1', 'ABSOLUUT')]),
      dag('WERKDAG', [uit(los('UD', 'u2'))]),
      dag('WERKDAG', [uit(los('UD', 'u3'))]),
      dag('WEEKEND', [blok('a', 'a1', 'ABSOLUUT')]),
      dag('WERKDAG', [blok('a', 'a2', 'ABSOLUUT')]),
      dag('WEEKEND', [blok('b', 'b1')]),
      dag('WERKDAG', [uit(blok('b', 'b2'))]),
    ]);
    // One of the one they are here for, not one of three: that is above half.
    expect(t.UITLOOPDIENSTEN).toMatchObject({ geblokkeerd: 1, totaal: 1, erboven: 1 });
    expect(t.AVONDBLOKKEN).toMatchObject({ geblokkeerd: 1, totaal: 1, erboven: 1 });

    const kwartaal = [
      dag('WERKDAG', [los('UD', 'v1', 'ABSOLUUT')], '2097-04-08'),
      dag('WERKDAG', [los('UD', 'v2', 'ABSOLUUT')], '2097-04-09'),
      dag('WERKDAG', [los('UD', 'v3', 'ABSOLUUT')], '2097-04-10'),
      dag('WERKDAG', [los('UD', 'v4')], '2097-04-11'),
      dag('WERKDAG', [los('UD', 'v5')], '2097-04-12'),
      dag('WERKDAG', [blok('c', 'c1', 'ABSOLUUT')], '2097-04-10'),
      dag('WERKDAG', [blok('c', 'c2', 'ABSOLUUT')], '2097-04-11'),
      dag('WERKDAG', [blok('d', 'd1')], '2097-04-12'),
    ];
    const weg = { ...LEGE_WENS, onderbreking_van: '2097-04-09', onderbreking_tot: '2097-04-10' };
    // Blocked in the onderbreking as well: it takes nothing from the half of the rest.
    expect(tellers(kwartaal).UITLOOPDIENSTEN).toMatchObject({ geblokkeerd: 3, totaal: 5, erboven: 1 });
    expect(tellers(kwartaal, weg).UITLOOPDIENSTEN).toMatchObject({ geblokkeerd: 1, totaal: 3, erboven: 0 });
    expect(tellers(kwartaal, weg).AVONDBLOKKEN).toMatchObject({ geblokkeerd: 0, totaal: 1, erboven: 0 });

    // Inwerken: no evenings and nights, also not a block it reaches into. The uitloopdiensten stay (hard rule 6).
    const inwerken = { ...LEGE_WENS, inwerken_van: '2097-04-01', inwerken_tot: '2097-04-10' };
    expect(tellers(kwartaal, inwerken).AVONDBLOKKEN).toMatchObject({ geblokkeerd: 0, totaal: 1, erboven: 0 });
    expect(tellers(kwartaal, inwerken).UITLOOPDIENSTEN).toMatchObject({ geblokkeerd: 3, totaal: 5, erboven: 1 });
  });
});

describe('the 50% counters, for any marks', () => {
  // Days of UD and DD and of two-day blocks, each dienst left empty or
  // marked by hand, by leave or by a part-time day, some days feestdagen.
  const dagen = fc
    .array(
      fc.record({
        feestdag: fc.boolean(),
        ud: fc.constantFrom<[Niveau | null, Bron | null]>([null, null], ['ABSOLUUT', 'MANUAL'], ['LIEVER_NIET', 'MANUAL'], ['ABSOLUUT', 'ABSENCE'], ['ABSOLUUT', 'PARTTIME']),
        nacht: fc.constantFrom<[Niveau | null, Bron | null]>([null, null], ['ABSOLUUT', 'MANUAL'], ['VOORKEUR', 'MANUAL'], ['ABSOLUUT', 'ABSENCE']),
      }),
      { minLength: 1, maxLength: 40 }
    )
    .map((rij) =>
      rij.map((r, i) => ({
        dag_soort: (r.feestdag ? 'FEESTDAG' : 'WERKDAG') as 'FEESTDAG' | 'WERKDAG',
        diensten: [
          { code: 'UD' as const, level: r.ud[0], bron: r.ud[1], blok: null },
          { code: 'ND' as const, level: r.nacht[0], bron: r.nacht[1], blok: { id: `b${Math.floor(i / 2)}`, soort: 'NACHT' as const, vorm: 'WO_VR' as const } },
        ],
      }))
    );

  it('count only what was blocked by hand, outside the feestdagen, a block once; above half has an erboven and the rest fits in half', () => {
    fc.assert(
      fc.property(dagen, (d) => {
        const t = Object.fromEntries(blokkadeTellers(d as never, LEGE_WENS).map((x) => [x.groep, x]));
        const uitloop = d.filter((x) => x.dag_soort !== 'FEESTDAG').map((x) => x.diensten[0]);
        expect(t.UITLOOPDIENSTEN.totaal).toBe(uitloop.length);
        expect(t.UITLOOPDIENSTEN.geblokkeerd).toBe(uitloop.filter((x) => x.level === 'ABSOLUUT' && x.bron === 'MANUAL').length);
        // A block with a feestdag in it cannot be blocked: not in the total.
        const blokken = new Map<string, boolean>();
        for (const x of d) {
          const id = x.diensten[1].blok!.id;
          blokken.set(id, (blokken.get(id) ?? false) || x.dag_soort === 'FEESTDAG');
        }
        expect(t.NACHTBLOKKEN.totaal).toBe([...blokken.values()].filter((f) => !f).length);
        for (const x of Object.values(t)) {
          expect(x.geblokkeerd).toBeLessThanOrEqual(x.totaal);
          expect(x.erboven > 0).toBe(x.boven_helft);
          expect((x.geblokkeerd - x.erboven) * 2).toBeLessThanOrEqual(x.totaal);
        }
      }),
      { numRuns: 200 }
    );
  });
});
