/**
 * New settings and the roster made with them go together (2.27.0). The dialog used to save the settings first,
 * which sent a made roster back to GESLOTEN with its diensten still in it. Generating from there took every hand
 * change of after the generation for an afspraak vooraf, so what the dialog said would go away stayed, for good;
 * and a generation that failed left a gesloten period with half a roster.
 */

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { voorafOverzicht, voorafRijen } from '@/lib/voorafAfspraken';
import { db } from '@/db/client';
import { REGELS, startVerloop, type Verloop } from '@/tests/fixtures/achterwachtVerloop';

let v: Verloop;
let a: string, b: string, c: string;
// A pool of its own each time: a period waits for the one before it to be published (lib/periodVolgorde.ts).
beforeEach(async () => {
  v = await startVerloop();
  [a, b, c] = ['a', 'b', 'c'].map((n) => v.lid(n));
});
afterEach(() => v.stop());

const omEnOm = (vraag: { slots: Array<{ id: string }> }) => vraag.slots.map((s, i) => ({ slot_id: s.id, person_id: i % 2 ? a : b }));
const NIEUW = { windowWeeksAvond: 1, windowWeeksWeekendFeestdag: 3, bandAvond: [4, 5], bandWeekend: [1, 2], bandFeestdag: [0, 1] };

/** A made roster: c on the first dienst as agreed beforehand, and on the second only since the generation. */
async function gemaaktRooster() {
  const id = await v.open('2097-03-04', '2097-03-17');
  await v.sluit(id);
  const [eerste, tweede] = v.diensten(id);
  await v.lukt(v.handmatig(id, eerste.id, c));
  v.solver(omEnOm);
  expect((await v.genereer(id)).einde).toBe('DONE');
  await v.lukt(v.wijzig(id, v.rooster(id).find((d) => d.slot_id === tweede.id)!, c));
  expect(voorafOverzicht(id)).toMatchObject({ handWeg: 1, terug: [] });
  return { id, eerste, tweede };
}
const alles = (id: string) => ({ periode: v.periode(id), rooster: v.rooster(id), vooraf: voorafRijen(id) });

describe('generating again with other settings', () => {
  it('uses and saves them with the roster, and what was changed by hand since goes, as without new settings', async () => {
    const { id, eerste, tweede } = await gemaaktRooster();
    const run = await v.genereer(id, { ruleset: NIEUW, rowVersion: v.periode(id).row_version });
    expect(run).toMatchObject({ einde: 'DONE' });
    const vraag = v.vragen.at(-1)!;
    expect(vraag.rules).toMatchObject({ window_weeks_avond: 1, window_weeks_weekend_feestdag: 3, band_avond: [4, 5] });
    // Fixed for the solver: only what was agreed beforehand.
    expect(vraag.manual_assignments).toEqual([{ person_id: c, datum: eerste.datum, teller: eerste.teller }]);
    const na = v.rooster(id);
    expect(na.filter((d) => d.person_id === c).map((d) => d.slot_id)).toEqual([eerste.id]);
    expect(na.find((d) => d.slot_id === tweede.id)!.bron).toBe('SOLVER');
    expect(voorafRijen(id).map((r) => r.slot_id)).toEqual([eerste.id]);
    // Saved, with everything else in the ruleset as it was.
    expect(v.periode(id).status).toBe('GEGENEREERD');
    expect(JSON.parse(v.periode(id).bevroren_ruleset_json)).toEqual({ ...REGELS, ...NIEUW });
    const regel = db
      .prepare(`SELECT oud_json, nieuw_json FROM dienstrooster_audit_log WHERE entiteit_id = ? AND nieuw_json LIKE '%regels gewijzigd%'`)
      .all(id) as Array<{ oud_json: string; nieuw_json: string }>;
    expect(regel).toHaveLength(1);
    expect(JSON.parse(regel[0].oud_json).ruleset.bandAvond).toEqual([3, 4]);
    expect(JSON.parse(regel[0].nieuw_json).ruleset.bandAvond).toEqual([4, 5]);
  });

  it('looks back into the period before as far as the new venster reaches', async () => {
    const vorige = await v.open('2097-03-04', '2097-03-31');
    await v.sluit(vorige);
    v.solver(omEnOm);
    expect((await v.genereer(vorige)).einde).toBe('DONE');
    await v.lukt(v.publiceer(vorige));
    const id = await v.open('2097-04-01', '2097-04-14');
    await v.sluit(id);
    await v.bevestigOverloop(id);
    expect((await v.genereer(id)).einde).toBe('DONE');
    // Venster 0: nothing of the period before matters.
    expect(v.vragen.at(-1)!.prior_assignments).toEqual([]);
    expect((await v.genereer(id, { ruleset: { windowWeeksAvond: 2, windowWeeksWeekendFeestdag: 2 } })).einde).toBe('DONE');
    const gezien = v.vragen.at(-1)!.prior_assignments.map((p) => p.datum);
    expect(gezien).toContain('2097-03-31');
    expect(gezien).toContain('2097-03-18');
  });

  it('leaves the roster, its status and its settings as they were when the solver fails', async () => {
    const { id } = await gemaaktRooster();
    const voor = alles(id);
    v.solver(() => null);
    expect((await v.genereer(id, { ruleset: NIEUW, rowVersion: voor.periode.row_version })).einde).toBe('ERROR');
    expect(alles(id)).toEqual(voor);
  });

  it('starts nothing with settings of an older page or that are not right', async () => {
    const { id } = await gemaaktRooster();
    const voor = alles(id);
    const gevraagd = v.vragen.length;
    const oud = await v.genereer(id, { ruleset: NIEUW, rowVersion: voor.periode.row_version - 1 });
    expect(oud).toMatchObject({ status: 409, fout: expect.stringMatching(/door iemand anders aangepast. Laad de pagina opnieuw/) });
    for (const ruleset of [{ bandAvond: [0, 20] }, { windowWeeksAvond: -1 }, [], null, 'x', 7]) {
      expect((await v.genereer(id, { ruleset })).status, JSON.stringify(ruleset)).toBe(400);
    }
    expect(v.vragen).toHaveLength(gevraagd);
    expect(alles(id)).toEqual(voor);
  });
});

describe('PATCH /api/periods/[id]/ruleset on a made roster', () => {
  it('is refused, and says where the settings are changed', async () => {
    const { id } = await gemaaktRooster();
    const voor = alles(id);
    const res = await v.regels(id, NIEUW);
    expect(res.status).toBe(409);
    expect((await res.json()).error).toMatchObject({ code: 'ROSTER_EXISTS', message: expect.stringMatching(/Rooster genereren/) });
    expect(alles(id)).toEqual(voor);
  });
});
