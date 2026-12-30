import { describe, it, expect } from 'vitest';
import fs from 'fs';
import path from 'path';

/**
 * The rules of 2.7.0 (the planner's wishes), held in the source; tests/e2e/persoon-pagina.e2e.ts shows them
 * in the browser:
 * - Dienstdoende links each codenaam to that person's page;
 * - that page has the person's diensten with the same Wisselen as the tab Lijst, also before publication,
 *   and the preferences calendar below it as before;
 * - the pages behind the period keep the list of sections on the left, Personeel beheren when reached from
 *   a period;
 * - Wisselen says when someone ends outside their own range (lib/wisselBereik.ts), never refuses.
 * And what was there stays: the tab Lijst keeps its codenaam filter and its empty diensten.
 */
const lees = (f: string) => fs.readFileSync(path.resolve(__dirname, '..', f), 'utf8');

describe('through to one person and back', () => {
  it('Dienstdoende links each codenaam to that person\'s page', () => {
    const d = lees('components/StaffingOverview.tsx');
    expect(d).toMatch(/<Link\s+href=\{`\/planner\/period\/\$\{periodId\}\/person\/\$\{s\.person_id\}`\}[\s\S]{0,200}>\s*\{s\.codenaam\}\s*<\/Link>/);
  });

  it('the person\'s page has their diensten with Wisselen, and the calendar as before', () => {
    const p = lees('app/planner/period/[id]/person/[personId]/page.tsx');
    expect(p).toContain('<AssignmentGrid periodId={periodId} periodStatus={period.status} alleenPersoonId={personId} />');
    expect(p).toContain("const MET_ROOSTER = ['OPEN', 'GESLOTEN', 'GEGENEREERD', 'GEPUBLICEERD'];");
    expect(p).toContain('<PreferencesCalendar personId={personId} periodId={periodId} readOnly />');
  });

  it('the list of one person asks for that person only, without the codenaam filter or the empty diensten', () => {
    const g = lees('components/AssignmentGrid.tsx');
    expect(g).toContain('if (alleenPersoonId) url += `&person_id=${encodeURIComponent(alleenPersoonId)}`;');
    expect(g).toContain("if (toonLegeDiensten(periodStatus) && !alleenPersoonId) url += '&met_lege=1';");
    expect(g).toMatch(/\{!alleenPersoonId && \(\s*<input\s+type="text"\s+aria-label="Filter op naam"/);
  });

  it('the tab Lijst is as it was: the dashboard gives no person, so the filter and the empty diensten stay', () => {
    const d = lees('components/PlannerDashboard.tsx');
    const lijst = [...d.matchAll(/<AssignmentGrid\b[^>]*>/g)].map((m) => m[0]);
    expect(lijst.length).toBeGreaterThan(0);
    for (const l of lijst) expect(l).not.toContain('alleenPersoonId');
  });

  it('Wisselen shows the warning about the range next to the one about a blocked day or the window', () => {
    const g = lees('components/AssignmentGrid.tsx');
    expect(g).toContain('const waarschuwingen = [data.data?.warning?.message, data.data?.bereik_waarschuwing].filter(Boolean);');
    expect(lees('app/api/planner/period/[id]/assignments/[assignment-id]/reassign/route.ts')).toContain(
      'bereik_waarschuwing: isAfspraak(uitkomst?.soort) ? null : bereikNaWissel(periodId, slot.teller as Teller, newPersonId as string, vertrokken ? null : assignment.person_id),'
    );
    expect(lees('app/api/planner/period/[id]/assignments/manual-assign/route.ts')).toContain(
      'bereik_waarschuwing: isAfspraak(uitkomst?.soort) ? null : bereikNaWissel(periodId, slot.teller as Teller, person_id as string, null),'
    );
  });
});

describe('the list of sections on the pages behind the period', () => {
  it('one person, Lege diensten aanvullen and Eerdere toewijzingen show it', () => {
    for (const f of ['app/planner/period/[id]/person/[personId]/page.tsx', 'app/planner/period/[id]/fill-gaps/page.tsx', 'app/planner/period/[id]/prior-assignments/page.tsx']) {
      const p = lees(f);
      expect(p, f).toContain('<PeriodeOmlijsting periodId={periodId}>');
      expect(p.trimEnd().endsWith('</PeriodeOmlijsting>\n  );\n}'), f).toBe(true);
    }
  });

  it('Personeel beheren shows it when reached from a period, and the period page says which', () => {
    const p = lees('app/planner/pool/[id]/staff/page.tsx');
    expect(p).toContain('<PeriodeOmlijsting periodId={periodeVan}>');
    expect(p).toContain("setPeriodeVan(new URLSearchParams(window.location.search).get('periode'));");
    expect(lees('components/PlannerDashboard.tsx')).toContain('href={`/planner/pool/${dashboard.pool_id}/staff?periode=${periodId}`}');
  });

  it('the list is the period page\'s, each item a link back to its section, the name in the bar no heading', () => {
    const o = lees('components/PeriodeOmlijsting.tsx');
    expect(o).toContain('const onderdelen = periodeOnderdelen({');
    expect(o).toContain('adresVoor: (k) => withBasePath(`/planner/period/${periodId}?onderdeel=${ADRES[k]}`),');
    expect(o).toContain('<PeriodeInKop naam={stand.naam} status={stand.statusTekst} alsKop={false} />');
    // Without a period the same elements, so the page is not built up again once it knows the period.
    expect(o).toContain('zonderLijst={!periodId}');
    expect(lees('components/PeriodeOnderdelen.tsx')).toContain("<div data-testid={zonderLijst ? undefined : 'indeling-nieuw'}>");
  });
});
