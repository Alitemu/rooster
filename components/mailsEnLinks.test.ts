import { describe, it, expect } from 'vitest';
import fs from 'fs';
import path from 'path';

/**
 * The screens and wiring of 2.9.0 (the planner's wishes), held in the source; the routes themselves are in
 * app/api/planner/period/[id]/publish/mailsEnLinks.test.ts and the browser in tests/e2e/mails-en-links.e2e.ts.
 */
const lees = (f: string) => fs.readFileSync(path.resolve(__dirname, '..', f), 'utf8');

describe('the date for definitief on the screens', () => {
  it('the publish dialog asks for it before a voorlopig roster goes out, and sends it', () => {
    const d = lees('components/RosterPublicationDialog.tsx');
    expect(d).toContain('Datum waarop je het rooster definitief maakt');
    expect(d).toMatch(
      /<DatumVeld\s+id="definitief-deadline"\s+value=\{definitiefDeadline\}\s+onChange=\{setDefinitiefDeadline\}\s+min=\{localIsoDate\(\)\}\s+max=\{checkResult\.definitief_deadline\.laatste\}/
    );
    // 2.27.0: until when it can be, in words under the field; the button waits for a date within it.
    expect(d).toContain('{checkResult.definitief_deadline.uitleg}');
    expect(d).toContain("definitiefDeadline <= (checkResult?.definitief_deadline.laatste ?? '')");
    expect(d).toMatch(/const canPublish =\s*!!checkResult && !hasIssues && \(!needsConfirmation \|\| overridesConfirmed\) && deadlineOk;/);
    expect(d).toContain('...(definitief ? {} : { definitief_deadline: definitiefDeadline }),');
    // Making it definitief asks no date: that is the step the date pointed to.
    expect(d).toContain('{!resultaat && !validating && checkResult && !hasIssues && !definitief && (');
  });

  it('the participant reads it on a voorlopig roster, the planner in Periode', () => {
    expect(lees('app/person/[token]/page.tsx')).toContain('data-testid="definitief-deadline-deelnemer"');
    expect(lees('app/api/person/[id]/roster/[period-id]/route.ts')).toContain('definitief_deadline: period.definitief_deadline ?? null,');
    expect(lees('app/planner/period/[id]/page.tsx')).toContain('data-testid="definitief-deadline-periode"');
  });

  it('the planner\'s reminder runs every hour with the other tasks', () => {
    expect(lees('instrumentation-node.ts')).toContain("naam: 'deadline-definitief',");
  });
});

describe('the withdrawal on the screen', () => {
  it('says whether a mail goes, from whether the roster went out by mail', () => {
    const d = lees('components/PlannerDashboard.tsx');
    expect(d).toContain('{dashboard.rooster_gemaild');
    expect(d).toContain("'Iedereen die de mail met het rooster kreeg, krijgt een mail dat het is ingetrokken. In de app komt ook een melding.'");
    expect(d).not.toContain('Er gaat geen mail. Wie het rooster kon zien');
  });
});

describe('the two kinds of link', () => {
  it('the older links lapse only when the flow says the mail went (2.32.0): no sender ends them itself', () => {
    const bronnen: Array<[string, string]> = [
      ['lib/meldingMail.ts', "baseUrl ? { soort: 'RUIL', grens } : null"],
      ['lib/publication.ts', "baseUrl ? { soort: 'ROOSTER', grens } : null"],
      ['lib/deadlineMail.ts', "{ soort: 'ROOSTER', grens }"],
      ['lib/autoReminders.ts', "{ soort: 'ROOSTER', grens }"],
      ['app/api/planner/period/[id]/remind/route.ts', "{ soort: 'ROOSTER', grens }"],
      ['app/api/exports/invitations/[period-id]/send/route.ts', "{ soort: 'ROOSTER', grens }"],
    ];
    for (const [f, mee] of bronnen) {
      const code = lees(f);
      expect(code, f).not.toContain('laatOudereLinksVervallen');
      expect(code, f).toContain(mee);
      // The boundary before the links of the mail are made (2.9.1): a Link kwijt? meanwhile keeps working.
      const grens = code.indexOf('const grens = linkGrens();');
      expect(grens, f).toBeGreaterThan(-1);
      expect(grens, f).toBeLessThan(code.search(/issuePersonLink\(|issuePeriodLinks\(/));
    }
    expect(lees('lib/meldingMail.ts')).toContain("issuePersonLink(melding.personId, melding.periodId, baseUrl, 'RUIL')");
  });

  it('the AIOS have the same rule in their own code (2.33.0): every mail with a link names what it replaces, and no sender ends one', () => {
    const bronnen: Array<[string, string]> = [
      ['lib/aiosPublicatie.ts', "basis ? { soort: 'ROOSTER', grens } : null"],
      ['lib/aiosDeadlineMail.ts', "{ soort: 'ROOSTER', grens }"],
      ['lib/aiosAutoHerinneringen.ts', "{ soort: 'ROOSTER', grens }"],
      ['app/api/aios/periode/[id]/herinneringen/route.ts', "{ soort: 'ROOSTER', grens }"],
      ['app/api/aios/periode/[id]/uitnodigingen/route.ts', "{ soort: 'ROOSTER', grens }"],
    ];
    for (const [f, mee] of bronnen) {
      const code = lees(f);
      expect(code, f).not.toContain('laatOudereAiosLinksVervallen');
      expect(code, f).toContain(mee);
      const grens = code.indexOf('const grens = aiosLinkGrens();');
      expect(grens, f).toBeGreaterThan(-1);
      expect(grens, f).toBeLessThan(code.indexOf('aiosPersoonlijkeLink(', grens));
      expect(code.slice(0, grens), f).not.toContain('aiosPersoonlijkeLink(');
    }
    const aanvraag = lees('app/api/aios/link-aanvragen/route.ts');
    expect(aanvraag).not.toContain('AIOS_LINK_VERVANGT');
    expect(aanvraag).not.toContain("soort: 'ROOSTER'");
  });

  it('Link kwijt? adds a link without ending others: the flow mails only the one who asked, the app cannot know who', () => {
    expect(lees('lib/linkAanvraag.ts')).not.toContain('laatOudereLinksVervallen');
    expect(lees('lib/linkAanvraag.ts')).not.toContain('LINK_VERVANGT');
  });

  it('the beheerder sees each link\'s kind and that a newer one replaced it', () => {
    for (const f of ['components/ToegangslinksBeheer.tsx', 'components/AiosToegangslinks.tsx']) {
      const t = lees(f);
      expect(t).toContain("{link.soort === 'RUIL' ? 'Link uit een mail over ruilen' : 'Link voor het rooster'}");
      // Shown when the link was replaced, not only written somewhere in the file.
      expect(t).toMatch(/: link\.vervangen_op\s*\?\s*`Vervangen door een nieuwere link op \$\{moment\(link\.vervangen_op\)\}`/);
    }
    for (const f of ['lib/toegangslinks.ts', 'lib/aiosToegangslinks.ts']) expect(lees(f)).toContain('pal.soort, pal.vervangen_op,');
    // A beheerder's new link is refused only next to a working roster link, as before for any link.
    expect(lees('app/api/planner/period/[id]/staff-links/route.ts')).toContain("AND ingetrokken_op IS NULL AND soort = 'ROOSTER'");
  });
});
