import { describe, it, expect } from 'vitest';
import fs from 'fs';
import path from 'path';
import {
  AIOS_ADRES,
  AIOS_BOVEN,
  AIOS_BOVENAAN,
  AIOS_GROEPEN,
  aiosActiefOnderdeel,
  aiosOnderdeelUitAdres,
  aiosStartOnderdeel,
  aiosStatusTekst,
  type AiosOnderdeel,
} from './aiosIndeling';

/**
 * The new layout of the AIOS's period page (1.13.0, the planner's wish), as the achterwacht's: the list
 * all the way left, one section at a time, "Periode" on top, the period's name and status in the blue
 * bar, a menu in the blue bar below 1100 px. Since 2.0.0 it is the layout; since 2.16.0 the accordion is gone and
 * the list is grouped as the achterwacht's. tests/e2e/aios-indeling.e2e.ts holds it in the browser.
 */
const ALLE: AiosOnderdeel[] = ['periode', 'geschiedenis', 'feestdagblokken', 'toets', 'voorkeuren', 'status', 'links', 'versturen', 'downloads', 'dienstrooster', 'herverdeling', 'dienstpercentage', 'punten'];
const lees = (f: string) => fs.readFileSync(path.resolve(__dirname, '..', f), 'utf8');

describe('the groups and the addresses', () => {
  it('every section once: the period and the roster on top under none, the rest in a group', () => {
    const inGroepen = AIOS_GROEPEN.flatMap((g) => g.onderdelen);
    const alle = [...AIOS_BOVEN, ...inGroepen];
    expect(new Set(alle).size).toBe(alle.length);
    expect([...alle].sort()).toEqual([...ALLE].sort());
    expect(AIOS_BOVEN[0]).toBe(AIOS_BOVENAAN);
    expect(AIOS_BOVEN).toEqual(['periode', 'dienstrooster', 'herverdeling', 'dienstpercentage', 'punten']);
  });

  it('the groups of the achterwacht (2.13.0): Deelnemers, Instellen, Delen with Versturen and Downloads', () => {
    expect(AIOS_GROEPEN.map((g) => g.naam)).toEqual(['Deelnemers', 'Instellen', 'Delen']);
    expect(AIOS_GROEPEN.find((g) => g.naam === 'Delen')?.onderdelen).toEqual(['versturen', 'downloads']);
    expect(AIOS_GROEPEN.find((g) => g.naam === 'Instellen')?.onderdelen).toEqual(['geschiedenis', 'feestdagblokken', 'toets']);
  });

  it('every section its own address, there and back', () => {
    expect(new Set(Object.values(AIOS_ADRES)).size).toBe(ALLE.length);
    for (const k of ALLE) expect(aiosOnderdeelUitAdres(AIOS_ADRES[k])).toBe(k);
    expect(aiosOnderdeelUitAdres('bestaat-niet')).toBeNull();
    expect(aiosOnderdeelUitAdres(null)).toBeNull();
  });

  it('every section of the page is in the list, and nothing that is not a section', () => {
    const bronnen = fs.readdirSync(path.resolve(__dirname, '..', 'components')).filter((f) => /^Aios.*\.tsx$/.test(f)).map((f) => lees(`components/${f}`)).join('\n');
    const sleutels = new Set([...bronnen.matchAll(/<AiosSectie\s+sleutel="([^"]+)"/g)].map((m) => m[1]));
    expect([...sleutels].sort()).toEqual([...ALLE].sort());
  });
});

describe('no way back to the accordion (2.16.0)', () => {
  it('the period page reads neither ?indeling nor a remembered flag', () => {
    const pagina = lees('components/AiosPeriodOverview.tsx');
    expect(pagina).not.toMatch(/get\('indeling'\)/);
    expect(pagina).not.toContain('localStorage');
    expect(pagina).not.toContain('AiosHarmonica');
    expect(fs.existsSync(path.resolve(__dirname, 'aiosIndelingOnthouden.ts'))).toBe(false);
  });
});

describe('the section that opens first', () => {
  it('is where the work of the status is', () => {
    expect(aiosStartOnderdeel('CONCEPT')).toBe('voorkeuren');
    expect(aiosStartOnderdeel('OPEN')).toBe('status');
    expect(aiosStartOnderdeel('GESLOTEN')).toBe('periode');
    expect(aiosStartOnderdeel('GEGENEREERD')).toBe('dienstrooster');
    expect(aiosStartOnderdeel('GEPUBLICEERD')).toBe('dienstrooster');
  });

  it('a chosen section wins unless it is not there; then the start, then "Periode"', () => {
    const er = new Set<AiosOnderdeel>(['periode', 'status', 'dienstrooster']);
    expect(aiosActiefOnderdeel('dienstrooster', 'status', er)).toBe('dienstrooster');
    expect(aiosActiefOnderdeel('links', 'status', er)).toBe('status');
    expect(aiosActiefOnderdeel(null, 'punten', er)).toBe('periode');
    // Without "Periode", the first of the top before any group.
    expect(aiosActiefOnderdeel(null, 'links', new Set<AiosOnderdeel>(['status', 'dienstrooster']))).toBe('dienstrooster');
  });

  it('says the status as the planner reads it', () => {
    expect(aiosStatusTekst('OPEN', false)).toBe('Open');
    expect(aiosStatusTekst('GEPUBLICEERD', false)).toBe('Voorlopig gepubliceerd');
    expect(aiosStatusTekst('GEPUBLICEERD', true)).toBe('Definitief');
    expect(aiosStatusTekst('CONCEPT', true)).toBe('Concept');
  });
});

describe('on the page', () => {
  const pagina = lees('components/AiosPeriodOverview.tsx');
  const sectie = lees('components/AiosSectie.tsx');
  const maken = lees('components/AiosRoosterMaken.tsx');

  it('a section shows only when chosen, and tells the list it is there', () => {
    expect(sectie).toMatch(/const actief = indeling\.actief === sleutel;\s*if \(!actief && !blijfGeladen\) return null;/);
    // Hidden in the same element it is shown in: unsaved choices survive a visit to another section (2.0.1).
    expect(sectie).toContain('<div hidden={!actief} className="card p-4 sm:p-6');
    expect(sectie).not.toContain('<div hidden>{children}</div>');
    expect(sectie).toContain('meld(sleutel as AiosOnderdeel, { titel, hint });');
    expect(sectie).toContain('return () => meld(sleutel as AiosOnderdeel, null);');
  });

  it('the participant page has tabs (2.16.0), not the sections of the period page', () => {
    const deelnemer = lees('app/aios/[token]/page.tsx');
    expect(deelnemer).not.toContain('AiosIndelingContext');
    expect(deelnemer).not.toContain('AiosSectie');
    expect(deelnemer).toContain('<AiosDeelnemerTabs');
  });

  it('the header and the card that makes the roster are the section "Periode", and the name is in the blue bar', () => {
    expect(pagina).toMatch(/<AiosSectie sleutel="periode" titel="Periode" [^>]*blijfGeladen>\s*\{kop\}\s*\{rooster\}/);
    expect(pagina).toMatch(/<AiosInPlek plek="kop-midden">\s*<div[\s\S]{0,300}data-testid="kop-periode"/);
    // One h1 on the page: the name in the blue bar.
    expect(pagina.match(/<h1 /g)).toHaveLength(1);
  });

  it('the feestdag blocks go to a place of their own in the new layout, not inside the hidden "Periode"', () => {
    expect(maken).toContain('<AiosInPlek plek="aios-feestdagblokken">{feestdagSectie}</AiosInPlek>');
    expect(pagina).toContain('<div id="aios-feestdagblokken" className="empty:hidden" />');
  });

  it('a section changes in the browser itself, and its title takes the focus', () => {
    expect(pagina).toContain("window.history.pushState(null, '', adresVoor(sleutel));");
    expect(pagina).toContain('e.preventDefault();');
    expect(pagina).toContain("sectie.querySelector<HTMLElement>('h2')?.focus({ preventScroll: true });");
  });

  it('the list stands all the way left with its own scroll bar; below 1100 px its button is in the blue bar, which sticks', () => {
    expect(pagina).toMatch(/<aside className="hidden min-\[1100px\]:block w-\[17rem\] flex-none [^"]*">\s*<nav aria-label="Onderdelen van de periode" className="sticky top-0 max-h-screen overflow-y-auto px-2 py-4">/);
    expect(pagina).toMatch(/<AiosInPlek plek="kop-links">\s*<button/);
    expect(pagina).toContain("document.documentElement.dataset.kopPlakt = 'ja';");
    expect(pagina).toContain('<div className="ml-4 pl-1.5 border-l-2 border-neutral-300">{items.map((k) => item(k))}</div>');
  });

  it('the list draws every section of the top under no heading, then the groups (2.16.0)', () => {
    expect(pagina).toMatch(/<>\s*\{AIOS_BOVEN\.map\(\(k\) => item\(k\)\)\}\s*\{AIOS_GROEPEN\.map\(/);
  });

  it('no switch any more', () => {
    expect(pagina).not.toContain('Nieuwe indeling proberen');
    expect(pagina).not.toContain('Terug naar de oude indeling');
    expect(pagina).not.toContain('zijbalk');
  });
});

describe('the section on screen when the status changes (2.0.1)', () => {
  const pagina = lees('components/AiosPeriodOverview.tsx');
  it('goes into the address when no section was chosen, so the page does not jump to the next status first section', () => {
    expect(pagina).toMatch(/if \(vorigeStatus\.current === status\) return;\s*vorigeStatus\.current = status;\s*if \(!gekozen\) window\.history\.replaceState\(null, '', adresVoor\(laatsteActief\.current\)\);/);
    // The section of the render before: updated after the effect above has read it.
    expect(pagina.indexOf('const laatsteActief = useRef(actief);')).toBeLessThan(pagina.indexOf('laatsteActief.current = actief;'));
  });
});

describe('the list on the left is never what the browser holds still (2.0.2)', () => {
  it('its column says overflow-anchor: none, so the browser scrolls along when something appears above the content', () => {
    // As tall as the page and before the content: the browser took it as its scroll anchor, and when
    // something appeared above what the planner looked at, nothing moved for it.
    expect(lees('components/AiosPeriodOverview.tsx')).toContain(
      '<aside className="hidden min-[1100px]:block w-[17rem] flex-none bg-white border-r border-neutral-300 [overflow-anchor:none]">'
    );
  });
});
