import { describe, it, expect } from 'vitest';
import fs from 'fs';
import path from 'path';
import { ADRES, BOVEN, BOVENAAN, GROEPEN, ROOSTER_TITEL, actiefOnderdeel, onderdeelVanStap, onderdelenInLijst, periodeOnderdelen, roosterStand, sleutelUitAdres, startOnderdeel, type OnderdeelSleutel, type OnderdelenInvoer } from './periodeIndeling';
import { periodeStatusTekst } from './statusLabels';

/**
 * The new layout of the period page (1.9.0): the groups, the address of each section, which section opens
 * first, and that the page reads one list. tests/e2e/indeling-nieuw.e2e.ts uses it in the browser, on a
 * large screen, a laptop and a phone.
 *
 * 1.10.0, from the audit of the new layout: the choice is remembered, a section changes without the
 * server, the list scrolls on a low screen and is a menu below 1100 px.
 *
 * 1.12.0, the planner's wish after sketches on the real page: what stood above the sections is the section
 * "Periode" on top of the list, the blue bar names the period and its status, the list stands all the way
 * left and its button is in the blue bar on a narrow screen.
 *
 * 2.7.0, the planner's wish: the accordion is gone, and the list comes from one place (periodeOnderdelen)
 * for the period page and the pages behind it (components/PeriodeOnderdelen.tsx).
 *
 * 2.13.0, the planner's choice: the period and its roster on top, then Deelnemers, Instellen and Delen,
 * and "Exporteren & communicatie" split in Versturen and Downloads.
 */
/** The list, the menu and the period in the blue bar: their own file since 2.7.0. */
const kaderBron = () => fs.readFileSync(path.resolve(__dirname, '..', 'components/PeriodeOnderdelen.tsx'), 'utf8');

const IN_GROEPEN: OnderdeelSleutel[] = ['importcorrecties', 'overloop', 'vooraf', 'personeel', 'personeelbeheren', 'versturen', 'downloads', 'links'];
const ALLE: OnderdeelSleutel[] = ['periode', 'rooster', 'voorstellen', ...IN_GROEPEN];

describe('the groups and the addresses', () => {
  it('every section in exactly one group, and the period with its roster on top under none (2.13.0)', () => {
    const inGroepen = GROEPEN.flatMap((g) => g.onderdelen);
    expect([...inGroepen].sort()).toEqual([...IN_GROEPEN].sort());
    expect(BOVENAAN).toBe('periode');
    expect(BOVEN).toEqual(['periode', 'rooster', 'voorstellen']);
    for (const k of BOVEN) expect(inGroepen).not.toContain(k);
    expect(GROEPEN.map((g) => g.naam)).toEqual(['Deelnemers', 'Instellen', 'Delen']);
    expect(GROEPEN.find((g) => g.naam === 'Delen')?.onderdelen).toEqual(['versturen', 'downloads']);
  });

  it('every section its own address, there and back', () => {
    expect(new Set(Object.values(ADRES)).size).toBe(ALLE.length);
    for (const k of ALLE) expect(sleutelUitAdres(ADRES[k])).toBe(k);
    expect(sleutelUitAdres('bestaat-niet')).toBeNull();
    expect(sleutelUitAdres(null)).toBeNull();
  });

});

describe('the section that opens first', () => {
  it('is where Volgende stap points', () => {
    expect(startOnderdeel('uitnodigingen', 'OPEN')).toBe('versturen');
    expect(startOnderdeel('herinneringen', 'OPEN')).toBe('versturen');
    expect(startOnderdeel('sluiten', 'OPEN')).toBe('personeel');
    expect(startOnderdeel('lege-diensten', 'GEGENEREERD')).toBe('vooraf');
    for (const d of ['genereren', 'publiceren', 'definitief'] as const) expect(startOnderdeel(d, 'GESLOTEN')).toBe('rooster');
  });

  it('without a step: the roster once there is one, else the preferences', () => {
    expect(startOnderdeel(null, 'GEPUBLICEERD')).toBe('rooster');
    expect(startOnderdeel(null, 'OPEN')).toBe('personeel');
  });

  it('the button of a step that changes the status is in "Periode", any other in its own section', () => {
    // Sluiten, genereren, publiceren and definitief have no section of their own (STAP_PLEK).
    expect(onderdeelVanStap(undefined)).toBe('periode');
    expect(onderdeelVanStap('versturen')).toBe('versturen');
    expect(onderdeelVanStap('vooraf')).toBe('vooraf');
    // The page still opens on what the step is about: the planner looks at the roster before publishing.
    expect(startOnderdeel('publiceren', 'GEGENEREERD')).not.toBe('periode');
    expect(startOnderdeel('sluiten', 'OPEN')).not.toBe('periode');
  });

  it('says the status as the planner reads it: a published roster is voorlopig until it is definitief', () => {
    expect(periodeStatusTekst('OPEN', false)).toBe('Open');
    expect(periodeStatusTekst('GESLOTEN', false)).toBe('Gesloten');
    expect(periodeStatusTekst('GEGENEREERD', false)).toBe('Gegenereerd');
    expect(periodeStatusTekst('GEPUBLICEERD', false)).toBe('Voorlopig gepubliceerd');
    expect(periodeStatusTekst('GEPUBLICEERD', true)).toBe('Definitief');
    // Only a published roster can be definitief.
    expect(periodeStatusTekst('OPEN', true)).toBe('Open');
  });

  it('a chosen section wins, unless it is not there', () => {
    const er = new Set<OnderdeelSleutel>(['personeel', 'versturen', 'rooster']);
    expect(actiefOnderdeel('versturen', 'personeel', er)).toBe('versturen');
    expect(actiefOnderdeel('links', 'personeel', er)).toBe('personeel');
    // Neither there: the first of the list, top down.
    expect(actiefOnderdeel(null, 'vooraf', er)).toBe('rooster');
    expect(actiefOnderdeel(null, 'vooraf', new Set<OnderdeelSleutel>(['downloads', 'personeel']))).toBe('personeel');
  });
});

describe('on the period page', () => {
  const dashboard = fs.readFileSync(path.resolve(__dirname, '..', 'components/PlannerDashboard.tsx'), 'utf8');
  const lijstBron = fs.readFileSync(path.resolve(__dirname, 'periodeIndeling.ts'), 'utf8');

  it('every section takes its title from the one list', () => {
    const sleutels = [...dashboard.matchAll(/<Section\s+sleutel="([^"]+)"/g)].map((m) => m[1]);
    expect([...sleutels].sort()).toEqual([...ALLE].sort());
    expect(dashboard).not.toMatch(/<Section\s+title=/);
    for (const k of ALLE) expect(lijstBron).toMatch(new RegExp(`\\n    ${k}: \\{`));
    expect(dashboard).toContain('const onderdelen = periodeOnderdelen({');
  });

  it('the accordion is gone (2.7.0, the planner\'s wish): no folding, no pin, no way back', () => {
    for (const weg of ['harmonica', 'aria-expanded={isOpen}', 'Vastzetten', 'Losmaken', 'openSections', 'pinnedSections', 'nieuweIndeling', 'indelingOnthouden', "'kaart'"]) {
      expect(dashboard, weg).not.toContain(weg);
    }
    expect(fs.existsSync(path.resolve(__dirname, 'indelingOnthouden.ts'))).toBe(false);
    expect(lijstBron).not.toContain('export function nieuweIndeling');
  });

  it('the new layout shows one section, keeps the ones that report their summary, and links every item', () => {
    expect(dashboard).toContain('const actief = ctx.actief === sleutel;');
    expect(dashboard).toContain('if (!actief && !keepMounted) return null;');
    // Hidden in the same element it is shown in, so what is in it survives a visit to another section (2.0.1).
    expect(dashboard).toContain('<div hidden={!actief} className="card p-4 sm:p-6');
    expect(dashboard).not.toContain('<div hidden>{children}</div>');
    expect(kaderBron()).toContain('href={waarde.adresVoor(k)}');
  });

  // 1.10.0, the audit of the new layout. Each of these was measured in the browser first (the report is
  // not in the repository); tests/e2e/indeling-nieuw.e2e.ts holds them there.
  const kader = kaderBron();

  it('a section changes in the browser itself, never through the server', () => {
    // A <Link> or router.push to ?onderdeel=... asks the server for the page again: 1.8 s per click behind
    // a server 1.5 s slow, and without a connection the whole page was gone.
    expect(dashboard).toContain("window.history.pushState(null, '', adresVoor(key));");
    expect(dashboard).not.toMatch(/router\.(push|replace)\(/);
    expect(dashboard).not.toMatch(/useRouter/);
    expect(kader).not.toMatch(/<Link\b/);
    expect(kader).toContain('e.preventDefault();');
    // Only the query: the browser keeps the page's own address, the sub-folder included.
    expect(dashboard).toContain('return `?${params.toString()}`;');
  });

  it('the button a next step points to gets the focus once its section is there, not after a fixed wait', () => {
    expect(dashboard).toMatch(/const gaNaarStap = \(doel: StapDoel\) => \{[\s\S]{0,300}kiesOnderdeel\(onderdeelVanStap\(sectie\), element\);\s*\};/);
    expect(dashboard).not.toMatch(/const gaNaarStap[\s\S]{0,600}window\.setTimeout/);
    expect(kader).toMatch(/useEffect\(\(\) => \{\s*const wacht = naWisselRef\?\.current;\s*if \(!naWisselRef \|\| !wacht \|\| wacht\.sectie !== waarde\.actief\) return;/);
    expect(kader).toContain('toonOnderdeel(ADRES[wacht.sectie], wacht.element);');
  });

  it('the chosen section comes on screen with its title, and the title takes the focus', () => {
    expect(kader).toContain("if (top < marge || top > window.innerHeight * 0.6) sectie.scrollIntoView({ block: 'start' });");
    expect(kader).toContain("sectie.querySelector<HTMLElement>('h2')?.focus({ preventScroll: true });");
    expect(dashboard).toContain('<h2 tabIndex={-1}');
  });

  it('no switch: neither a button to the old layout nor one to the new', () => {
    expect(dashboard).not.toContain('Nieuwe indeling proberen');
    expect(dashboard).not.toContain('Terug naar de oude indeling');
    expect(dashboard).not.toMatch(/bewaarIndeling/);
  });

  it('the list has its own scroll bar, so its last items stay in reach on a low screen', () => {
    expect(kader).toContain('<nav aria-label="Onderdelen van de periode" className="sticky top-0 max-h-screen overflow-y-auto px-2 py-4">');
  });

  // 1.12.0. tests/e2e/indeling-nieuw.e2e.ts measures where things are in the browser.
  const pagina = fs.readFileSync(path.resolve(__dirname, '..', 'app/planner/period/[id]/page.tsx'), 'utf8');
  const layout = fs.readFileSync(path.resolve(__dirname, '..', 'app/layout.tsx'), 'utf8');
  const css = fs.readFileSync(path.resolve(__dirname, '..', 'app/globals.css'), 'utf8');

  it('the list stands all the way left on a wide screen, in a column that is not there while it is empty', () => {
    expect(kader).toMatch(/<InPlek plek="onderdelen-links">\s*<nav aria-label="Onderdelen van de periode"/);
    expect(pagina).toContain('<aside id="onderdelen-links" className="onderdelen-links" />');
    // Outside the page's centred column, next to it.
    expect(pagina.indexOf('<aside id="onderdelen-links"')).toBeLessThan(pagina.indexOf('className="container-main py-8 space-y-6 min-[1100px]:flex-1'));
    expect(pagina).toContain('className="container-main py-8 space-y-6 min-[1100px]:flex-1 min-[1100px]:min-w-0"');
    expect(css).toMatch(/\.onderdelen-links \{\s*display: none;/);
    expect(css).toMatch(/@media \(min-width: 1100px\) \{\s*\.onderdelen-links:not\(:empty\) \{\s*display: block;/);
  });

  it('below 1100 px the button of the list is in the blue bar, which sticks to the top there', () => {
    expect(kader).toMatch(/<InPlek plek="kop-links">\s*<button/);
    expect(kader).toContain('data-testid="onderdelen-menu"');
    expect(kader).toContain('aria-expanded={menuOpen}');
    expect(kader).toContain('aria-label="Onderdelen van de periode"');
    expect(kader).toContain("document.documentElement.dataset.kopPlakt = 'ja';");
    expect(kader).toContain('delete document.documentElement.dataset.kopPlakt;');
    expect(css).toMatch(/@media \(max-width: 1099px\) \{\s*html\[data-kop-plakt\] \.app-kop \{\s*position: sticky;\s*top: 0;/);
    expect(layout).toContain('<header className="app-kop ');
    expect(layout).toContain('<div id="kop-links" className="empty:hidden" />');
    // The menu starts where the bar ends, scrolls by itself and closes on a tap next to it.
    expect(kader).toMatch(/\{!zonderLijst && menuOpen && \(\s*<>/);
    expect(kader).toContain('bg-white shadow-xl p-2 overflow-y-auto overscroll-contain"');
    expect(kader).toContain('style={{ top: menuTop }} onClick={() => setMenuOpen(false)} data-testid="onderdelen-waas"');
    // No list first on a phone any more: the page opens on a section, as on a wide screen.
    expect(dashboard).not.toContain('‹ Alle onderdelen');
    expect(kader).not.toMatch(/\bmd:/);
  });

  it('the blue bar names the period and its status in the new layout, and the name is the heading there', () => {
    expect(layout).toMatch(/<div id="kop-midden" className="empty:hidden /);
    expect(kader).toMatch(/<InPlek plek="kop-midden">\s*<div [^>]*data-testid="kop-periode">\s*<Naam [^>]*>\{naam\}<\/Naam>\s*<span [^>]*>\{status\}<\/span>/);
    // The heading of the period page; a page behind the period has its own, so there it is no heading.
    expect(kader).toContain("const Naam = alsKop ? 'h1' : 'p';");
    expect(dashboard).toContain('{periodeNaam && <PeriodeInKop naam={periodeNaam} status={statusTekst} />}');
    // One heading: the page's own block has none inside the section (the card of the accordion had it).
    expect(pagina.match(/<h1 /g) ?? []).toHaveLength(1); // the page's own error page
  });

  it('what stood above the sections is the section "Periode" in the new layout, and still above them in the accordion', () => {
    expect(lijstBron).toMatch(/\n    periode: \{\s*titel: 'Periode',[\s\S]{0,200}zichtbaar: true,/);
    expect(dashboard).toMatch(/\{onderdelen\.periode\.zichtbaar && \(\s*<Section sleutel="periode" keepMounted>/);
    const sectie = dashboard.slice(dashboard.indexOf('<Section sleutel="periode"'), dashboard.indexOf('</Section>', dashboard.indexOf('<Section sleutel="periode"')));
    for (const stuk of ['periodeKop?.(', '{statusKnoppen}', '{roosterMailUitkomst}', '{voorlopigUitleg}', '{mailMelding}', '{groteVerschillen}']) expect(sectie, stuk).toContain(stuk);
    // Nowhere else: the accordion that had them above the sections is gone.
    for (const stuk of ['{mailMelding}', '{groteVerschillen}']) expect(dashboard.split(stuk).length - 1, stuk).toBe(1);
    // The page hands its block over and draws it nowhere itself.
    expect(pagina).toContain('periodeKop={kop}');
    expect(pagina).toContain('const kop = (acties?: ReactNode) => (');
    expect(pagina).toContain('{acties}');
  });

  it('the list says at "Periode" what the status is and that a notice waits there', () => {
    expect(dashboard).toContain('const meldingen = (mailMeldingZichtbaar ? 1 : 0) + (dashboard.large_imbalances.length > 0 ? 1 : 0);');
    expect(lijstBron).toContain("hint: `${i.statusTekst.toLowerCase()}${i.meldingen > 0 ? ` · ${telwoord(i.meldingen, 'melding', 'meldingen')}` : ''}`,");
    expect(dashboard).toContain('onStand={setMailMeldingZichtbaar}');
    const mail = fs.readFileSync(path.resolve(__dirname, '..', 'components/MailWarning.tsx'), 'utf8');
    expect(mail).toMatch(/useEffect\(\(\) => \{\s*onStand\?\.\(zichtbaar\);\s*\}, \[zichtbaar, onStand\]\);/);
    expect(mail).toContain('const zichtbaar = Boolean(status && (status.uitgeschakeld || !status.ingesteld || status.tegengehouden || status.laatste_fout || status.roosterbureau_ontbreekt));');
  });

  it('in the section a button that cannot be pressed in this status is left out', () => {
    expect(dashboard).toContain('{kanGenereren && (');
    expect(dashboard).toContain("const kanGenereren = ['GESLOTEN', 'GEGENEREERD'].includes(dashboard.status);");
  });

  it('the sections of a group stand moved in under its heading, with a line down the group', () => {
    expect(kader).toContain('{BOVEN.filter((k) => waarde.inLijst.has(k)).map((k) => item(k))}');
    expect(kader).toContain('<div className="ml-4 pl-1.5 border-l-2 border-neutral-300">{items.map((k) => item(k))}</div>');
  });
});

describe('the browser checks (2.0.1)', () => {
  const lees = (f: string) => fs.readFileSync(path.resolve(__dirname, '..', f), 'utf8');
  it('go through the new layout: neither the tests nor the screen check set the hidden flag of the accordion', () => {
    expect(lees('playwright.config.ts')).not.toContain('oudeIndeling');
    expect(lees('scripts/ui-check.mjs')).not.toContain('oudeIndeling');
    const e2e = fs.readdirSync(path.resolve(__dirname, '..', 'tests/e2e')).filter((f) => f.endsWith('.ts'));
    // Except the one that sets the flag to prove it does nothing any more (2.16.0: the AIOS's accordion is gone too).
    for (const f of e2e.filter((f) => f !== 'aios-indeling.e2e.ts')) expect(lees(`tests/e2e/${f}`), f).not.toContain("'dienstrooster.oudeIndeling'");
    const bronnen = ['components', 'lib', 'app'].flatMap((d) =>
      fs.readdirSync(path.resolve(__dirname, '..', d), { recursive: true, encoding: 'utf8' }).filter((f) => /\.tsx?$/.test(f) && !/\.test\.tsx?$/.test(f)).map((f) => `${d}/${f}`)
    );
    for (const f of bronnen) expect(lees(f), f).not.toContain('dienstrooster.oudeIndeling');
    // They open a section through the list.
    expect(lees('tests/e2e/setup.ts')).toContain('export async function openOnderdeel(');
    expect(lees('scripts/ui-check.mjs')).toContain('async function kies(p, titel)');
  });
});

describe('the page stays where the planner looks (2.0.2)', () => {
  const lees = (f: string) => fs.readFileSync(path.resolve(__dirname, '..', f), 'utf8');
  it('the column of the list is never the browser scroll anchor', () => {
    // As tall as the page and before the content: the browser held it still, and the row just changed
    // was pushed away by the undo banner appearing above it.
    expect(lees('app/globals.css')).toMatch(/\.onderdelen-links \{\s*display: none;[^}]*overflow-anchor: none;\s*\}/);
  });
  it('Ongedaan maken loads the list and the calendar again in place instead of building them up anew', () => {
    const dashboard = lees('components/PlannerDashboard.tsx');
    const ongedaan = dashboard.slice(dashboard.indexOf('const handleUndoLast'), dashboard.indexOf('const handleUndoLast') + 2500);
    expect(ongedaan).toContain('setRijenVernieuwen((k) => k + 1);');
    expect(ongedaan).not.toContain('setAssignmentsRefreshKey');
    expect(dashboard.match(/vernieuwen=\{rijenVernieuwen\}/g)).toHaveLength(2);
    for (const [f, laad] of [['components/AssignmentGrid.tsx', 'loadAssignments'], ['components/AssignmentCalendar.tsx', 'loadSlots']]) {
      expect(lees(f), f).toContain(`if (vernieuwen !== eersteVernieuwen.current) ${laad}(true);`);
    }
  });
});

/**
 * 2.7.0: the list is worked out in one place for the period page and the pages behind it. These hold what
 * the period page showed before it moved (titles, summaries, which sections are there, per status), so the
 * move changed nothing a planner sees.
 */
describe('the list of sections in one place (2.7.0)', () => {
  const basis: OnderdelenInvoer = {
    status: 'OPEN',
    statusTekst: 'Open',
    definitief: false,
    meldingen: 0,
    legeDiensten: null,
    totaalPersonen: 15,
    stats: { confirmed: 3, in_progress: 2, not_started: 10 },
    beheerder: false,
    voorstellen: null,
    toewijzingen: 0,
  };

  it('an open period, for a planner: every title and summary as before', () => {
    const o = periodeOnderdelen(basis);
    expect(o.periode).toEqual({ titel: 'Periode', hint: 'open', zichtbaar: true });
    expect(o.importcorrecties).toEqual({ titel: 'Import en correcties', hint: 'kan tot het genereren', zichtbaar: true });
    expect(o.overloop).toEqual({ titel: 'Eerdere toewijzingen', zichtbaar: true });
    expect(o.vooraf).toEqual({ titel: 'Rooster vooraf invullen', hint: undefined, zichtbaar: true });
    expect(o.personeel).toEqual({ titel: 'Status voorkeuren', hint: '15 personen · 3 bevestigd, 2 bezig, 10 niet begonnen', zichtbaar: true });
    expect(o.personeelbeheren).toEqual({ titel: 'Personeel beheren', zichtbaar: true });
    expect(o.versturen).toEqual({ titel: 'Versturen', hint: 'uitnodigingen en herinneringen', zichtbaar: true });
    expect(o.downloads).toEqual({ titel: 'Downloads', hint: 'statusrapport, voorkeuren, rooster, geschiedenis', zichtbaar: true });
    expect(o.links.zichtbaar).toBe(false);
    expect(o.voorstellen.zichtbaar).toBe(false);
    expect(o.rooster).toEqual({ titel: 'Dienstrooster (nog niet ingevuld)', zichtbaar: true });
  });

  it('a generated period with empty diensten, notices and suggestions, for the beheerder', () => {
    const o = periodeOnderdelen({ ...basis, status: 'GEGENEREERD', statusTekst: 'Gegenereerd', meldingen: 2, legeDiensten: 2, beheerder: true, voorstellen: 3, toewijzingen: 250 });
    expect(o.periode.hint).toBe('gegenereerd · 2 meldingen');
    expect(o.importcorrecties.hint).toBe('alleen vóór het genereren');
    expect(o.vooraf).toEqual({ titel: 'Lege diensten aanvullen', hint: '2 diensten nog niet ingevuld', zichtbaar: true });
    // The beheerder alone imports preferences, and only before generating (PreferencesImportButton);
    // Mailinstellingen left the period (2.13.0).
    expect(o.downloads.hint).toBe('statusrapport, voorkeuren, rooster, geschiedenis');
    for (const status of ['CONCEPT', 'OPEN', 'GESLOTEN']) {
      expect(periodeOnderdelen({ ...basis, status, beheerder: true }).downloads.hint, status).toBe('statusrapport, voorkeuren, rooster, geschiedenis, voorkeuren importeren');
    }
    expect(JSON.stringify(o)).not.toContain('mailinstellingen');
    expect(o.links).toEqual({ titel: 'Persoonlijke links', hint: 'uitgegeven links en intrekken', zichtbaar: true });
    expect(o.voorstellen).toEqual({ titel: 'Voorstellen voor herverdeling', hint: '3 voorstellen', zichtbaar: true });
    expect(o.rooster.titel).toBe('Dienstrooster (automatisch ingevuld)');
  });

  it('one empty dienst and one suggestion are said in the singular; none empty is "alles ingevuld"', () => {
    expect(periodeOnderdelen({ ...basis, status: 'GEGENEREERD', legeDiensten: 1 }).vooraf.hint).toBe('1 dienst nog niet ingevuld');
    expect(periodeOnderdelen({ ...basis, status: 'GEGENEREERD', legeDiensten: 0 }).vooraf.hint).toBe('alles ingevuld');
    expect(periodeOnderdelen({ ...basis, voorstellen: 1, toewijzingen: 5 }).voorstellen.hint).toBe('1 voorstel');
    expect(periodeOnderdelen({ ...basis, meldingen: 1 }).periode.hint).toBe('open · 1 melding');
  });

  it('before the period opens only what can be done then', () => {
    const o = periodeOnderdelen({ ...basis, status: 'CONCEPT', statusTekst: 'Concept' });
    for (const k of ['importcorrecties', 'overloop', 'vooraf', 'rooster'] as const) expect(o[k].zichtbaar, k).toBe(false);
    for (const k of ['periode', 'personeel', 'personeelbeheren', 'versturen', 'downloads'] as const) expect(o[k].zichtbaar, k).toBe(true);
  });

  it('Voorstellen is mounted to count before the list shows it, and goes once there is nothing to suggest', () => {
    const onbekend = periodeOnderdelen({ ...basis, toewijzingen: 10, voorstellen: null });
    expect(onbekend.voorstellen.zichtbaar).toBe(true);
    expect(onderdelenInLijst(onbekend, null).has('voorstellen')).toBe(false);
    expect(periodeOnderdelen({ ...basis, toewijzingen: 10, voorstellen: 0 }).voorstellen.zichtbaar).toBe(false);
    const er = periodeOnderdelen({ ...basis, toewijzingen: 10, voorstellen: 2 });
    expect(onderdelenInLijst(er, 2).has('voorstellen')).toBe(true);
  });

  it('Voorstellen is not there on a definitief roster, not even while the count is not known (2.26.0)', () => {
    for (const voorstellen of [2, null]) {
      const o = periodeOnderdelen({ ...basis, status: 'GEPUBLICEERD', toewijzingen: 10, voorstellen, definitief: true });
      expect(o.voorstellen.zichtbaar, String(voorstellen)).toBe(false);
      expect(onderdelenInLijst(o, voorstellen).has('voorstellen')).toBe(false);
    }
    expect(periodeOnderdelen({ ...basis, status: 'GEPUBLICEERD', toewijzingen: 10, voorstellen: 2 }).voorstellen.zichtbaar).toBe(true);
  });

  it('the roster says how far it is', () => {
    expect(roosterStand('OPEN', 0)).toBe('LEEG');
    expect(roosterStand('GESLOTEN', 4)).toBe('HANDMATIG_DEELS');
    expect(roosterStand('GEPUBLICEERD', 0)).toBe('AUTOMATISCH');
    expect(Object.values(ROOSTER_TITEL)).toEqual(['Dienstrooster (nog niet ingevuld)', 'Dienstrooster (handmatig deels ingevuld)', 'Dienstrooster (automatisch ingevuld)']);
  });
});
