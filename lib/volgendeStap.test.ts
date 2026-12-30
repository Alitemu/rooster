import { describe, it, expect } from 'vitest';
import fs from 'fs';
import path from 'path';
import { volgendeStap, type PeriodeStand } from './volgendeStap';

/**
 * "Volgende stap" on the period page (1.8.0): for every situation of the planner's order the sentence and
 * where its button goes, nothing for a concept, and on the page a place for every button.
 * tests/e2e/volgende-stap.e2e.ts walks a period through it in the browser.
 */
const NU = new Date('2027-01-10T12:00:00');
const basis: PeriodeStand = {
  status: 'OPEN',
  deadline: '2027-01-15T17:00',
  uitgenodigd_op: null,
  gepubliceerd_op: null,
  definitief_op: null,
  submission_stats: { not_started: 0, in_progress: 0, confirmed: 0 },
  lege_diensten: null,
  mail_ingesteld: true,
};
const met = (p: Partial<PeriodeStand>) => volgendeStap({ ...basis, ...p }, NU);

describe('volgendeStap', () => {
  it('a dienst on the name of somebody who left goes before every other step of a roster, also "Klaar" (2.103.0)', () => {
    const klaar = { status: 'GEPUBLICEERD', definitief_op: 'x', lege_diensten: 0, lege_diensten_komend: 0 };
    expect(met(klaar)?.tekst).toMatch(/^Klaar/);
    expect(met({ ...klaar, diensten_na_vertrek: 1 })).toEqual({ tekst: '1 dienst staat bij iemand die dan niet meedoet. Geef die aan iemand anders.', doel: 'na-vertrek', knop: 'Naar het rooster' });
    expect(met({ status: 'GEGENEREERD', lege_diensten: 0, diensten_na_vertrek: 3 })?.tekst).toMatch(/^3 diensten staan bij iemand/);
    // Before there is a roster only what was filled in beforehand can be one, and that is not a step yet.
    expect(met({ status: 'GESLOTEN', diensten_na_vertrek: 1 })?.doel).toBe('genereren');
  });

  it('open without invitations: send them', () => {
    expect(met({})).toEqual({ tekst: 'Verstuur de uitnodigingen. Tot dan weet niemand dat de periode open is.', doel: 'uitnodigingen', knop: 'Naar de uitnodigingen' });
  });

  it('open without mail: the invitations wait for it, and Versturen says what is missing', () => {
    expect(met({ mail_ingesteld: false })).toMatchObject({ tekst: expect.stringContaining('pas weg als de mail werkt'), doel: null, knop: null });
  });

  it('invited, before the deadline: who has not confirmed, the deadline and the reminders', () => {
    const s = met({ uitgenodigd_op: '2027-01-02T09:00:00Z', submission_stats: { not_started: 15, in_progress: 6, confirmed: 10 } });
    expect(s?.doel).toBe('herinneringen');
    expect(s?.tekst).toMatch(/^21 van de 31 deelnemers hebben hun voorkeuren nog niet bevestigd\. De deadline is vrijdag 15 januari 2027 om 17:00\. Stuur zo nodig een herinnering\.$/);
    expect(met({ uitgenodigd_op: 'x', submission_stats: { not_started: 0, in_progress: 1, confirmed: 30 } })?.tekst).toMatch(/^1 van de 31 deelnemers heeft de voorkeuren nog niet bevestigd\./);
  });

  it('invited, and someone added since who was not (2.27.0): that first', () => {
    const open = { uitgenodigd_op: '2026-12-01T09:00:00.000Z', submission_stats: { not_started: 2, in_progress: 0, confirmed: 3 } };
    expect(met({ ...open, zonder_uitnodiging: 1 })).toMatchObject({
      tekst: '1 deelnemer is na de uitnodigingen toegevoegd en heeft er geen gehad. Stuur die een herinnering, daar staat de persoonlijke link in.',
      doel: 'herinneringen',
    });
    expect(met({ ...open, zonder_uitnodiging: 2 })!.tekst).toMatch(/^2 deelnemers zijn na de uitnodigingen toegevoegd en hebben er geen gehad\./);
    // Without mail there is nothing to send, after the deadline nothing to fill in.
    expect(met({ ...open, zonder_uitnodiging: 1, mail_ingesteld: false })!.doel).toBeNull();
    expect(met({ ...open, zonder_uitnodiging: 1, deadline: '2026-12-02T17:00' })!.doel).toBe('sluiten');
  });

  it('invited without mail: no reminder to point to, and it says why', () => {
    const s = met({ uitgenodigd_op: 'x', mail_ingesteld: false, submission_stats: { not_started: 3, in_progress: 0, confirmed: 28 } });
    expect(s).toMatchObject({ doel: null, knop: null, tekst: expect.stringMatching(/Herinneringen kunnen pas weg als de mail werkt\./) });
  });

  it('invited and everyone confirmed: close now or wait for the deadline', () => {
    expect(met({ uitgenodigd_op: 'x', submission_stats: { not_started: 0, in_progress: 0, confirmed: 31 } })).toMatchObject({ doel: 'sluiten', tekst: expect.stringMatching(/^Iedereen heeft bevestigd\./) });
  });

  it('the deadline passed: close', () => {
    expect(met({ uitgenodigd_op: 'x', deadline: '2027-01-09T17:00' })).toMatchObject({ doel: 'sluiten', tekst: 'De deadline is verstreken. Sluit de periode om het rooster te maken.' });
  });

  it('closed: make the roster', () => {
    expect(met({ status: 'GESLOTEN' })).toMatchObject({ doel: 'genereren', knop: 'Naar Rooster genereren' });
  });

  it('made: fill what stayed empty, or publish when nothing did', () => {
    expect(met({ status: 'GEGENEREERD', lege_diensten: 4 })).toMatchObject({
      doel: 'lege-diensten',
      tekst: '4 diensten zijn nog leeg. Vul ze eerst aan. Publiceren kan pas als elke dienst is ingevuld.',
    });
    expect(met({ status: 'GEGENEREERD', lege_diensten: 1 })?.tekst).toBe('1 dienst is nog leeg. Vul die eerst aan. Publiceren kan pas als elke dienst is ingevuld.');
    expect(met({ status: 'GEGENEREERD', lege_diensten: 0 })).toMatchObject({ doel: 'publiceren', tekst: expect.stringMatching(/^Het rooster is klaar\./) });
    expect(met({ status: 'GEGENEREERD', lege_diensten: null })?.doel).toBe('publiceren');
  });

  it('never offers to publish a roster with an empty dienst, which publishing refuses', () => {
    // Until 1.10.0 the line said "of publiceer het rooster met lege diensten" and the app answered
    // "Nog niet alle diensten zijn ingedeeld". The rule is in lib/publicationCheck.ts: when an empty
    // dienst stops being a reason to refuse there, this sentence changes with it.
    for (const leeg of [1, 2, 40]) expect(met({ status: 'GEGENEREERD', lege_diensten: leeg })?.tekst).not.toMatch(/publiceer het rooster met lege|of publiceer/i);
    const controle = fs.readFileSync(path.resolve(__dirname, 'publicationCheck.ts'), 'utf8');
    expect(controle).toMatch(/if \(!slotsFilled\) \{\s*issues\.push\(/);
  });

  it('voorlopig: since when, and make it definitief', () => {
    expect(met({ status: 'GEPUBLICEERD', gepubliceerd_op: '2027-02-02T10:00:00' })).toMatchObject({
      doel: 'definitief',
      tekst: expect.stringMatching(/^Voorlopig gepubliceerd sinds dinsdag 2 februari 2027 om 10:00\. Komen er geen reacties meer, maak het rooster dan definitief\.$/),
    });
  });

  it('voorlopig with an empty dienst (2.27.0): fill it first, making it definitief refuses it', () => {
    const voorlopig = { status: 'GEPUBLICEERD', gepubliceerd_op: '2027-02-02T10:00:00', definitief_deadline: '2027-02-20' };
    expect(met({ ...voorlopig, lege_diensten: 1 })).toMatchObject({
      doel: 'lege-diensten',
      tekst: '1 dienst is leeg. Vul die eerst aan. Definitief maken kan pas als elke dienst is ingevuld.',
    });
    expect(met({ ...voorlopig, lege_diensten: 3 })!.tekst).toMatch(/^3 diensten zijn leeg\. Vul ze eerst aan\./);
    expect(met({ ...voorlopig, lege_diensten: 0 })!.doel).toBe('definitief');
  });

  it('definitief: done, with nowhere to go', () => {
    expect(met({ status: 'GEPUBLICEERD', gepubliceerd_op: 'x', definitief_op: '2027-02-20T10:00:00', lege_diensten: 0, lege_diensten_komend: 0 })).toMatchObject({
      doel: null,
      tekst: expect.stringMatching(/^Klaar: er is niets meer te doen\./),
    });
  });

  it('definitief with a dienst still to come that nobody has (2.27.0): not done, and not "Klaar" before that is known', () => {
    const definitief = { status: 'GEPUBLICEERD', gepubliceerd_op: 'x', definitief_op: '2027-02-20T10:00:00' };
    expect(met({ ...definitief, lege_diensten: 1, lege_diensten_komend: 1 })).toMatchObject({
      doel: 'lege-diensten',
      tekst: 'Het rooster is definitief, maar 1 dienst heeft niemand. Vul die in.',
    });
    expect(met({ ...definitief, lege_diensten: 4, lege_diensten_komend: 2 })!.tekst).toBe('Het rooster is definitief, maar 2 diensten hebben niemand. Vul ze in.');
    expect(met({ ...definitief, lege_diensten: null, lege_diensten_komend: null })!.tekst).not.toMatch(/Klaar/);
    // One that has been is history: nothing to do about it any more.
    expect(met({ ...definitief, lege_diensten: 1, lege_diensten_komend: 0 })!.tekst).toMatch(/^Klaar/);
  });

  it('a concept is the wizard\'s: no line', () => {
    expect(met({ status: 'CONCEPT' })).toBeNull();
  });
});

describe('on the period page', () => {
  const lees = (f: string) => fs.readFileSync(path.resolve(__dirname, '..', f), 'utf8');
  const dashboard = lees('components/PlannerDashboard.tsx');

  it('stands above everything, always, with what the dashboard knows', () => {
    expect(dashboard).toContain('const stapNu = volgendeStap({');
    expect(dashboard).toContain('lege_diensten: fillGapsCount,');
    expect(dashboard).toContain('lege_diensten_komend: fillGapsKomend,');
    expect(dashboard).toContain('mail_ingesteld: mailIngesteld,');
    expect(dashboard).toContain('zonder_uitnodiging: progress.filter((p) => p.geen_uitnodiging).length,');
    // Above the sections, the notices among them in "Periode" (1.12.0; the accordion that had them above
    // the sections is gone since 2.7.0).
    const stap = dashboard.indexOf('data-testid="volgende-stap"');
    expect(stap).toBeGreaterThan(0);
    expect(stap).toBeLessThan(dashboard.indexOf('{mailMelding}'));
    expect(stap).toBeLessThan(dashboard.indexOf('<IndelingContext.Provider'));
  });

  it('every button has a place to go to', () => {
    const plek = dashboard.slice(dashboard.indexOf('const STAP_PLEK'), dashboard.indexOf('};', dashboard.indexOf('const STAP_PLEK')));
    const ids = [...plek.matchAll(/element: '([^']+)'/g)].map((m) => m[1]);
    expect(ids).toHaveLength(8);
    const bronnen = ['components/PlannerDashboard.tsx', 'components/FillGapsSummary.tsx', 'app/planner/period/[id]/page.tsx'].map(lees).join('\n');
    for (const id of ids) expect(bronnen, id).toContain(`id="${id}"`);
  });

  it('the dashboard route gives the two dates it needs', () => {
    const route = lees('app/api/planner/period/[id]/dashboard/route.ts');
    expect(route).toContain('gepubliceerd_op: period.gepubliceerd_op ?? null,');
    expect(route).toContain('uitgenodigd_op: period.uitgenodigd_op ?? null,');
  });
});
