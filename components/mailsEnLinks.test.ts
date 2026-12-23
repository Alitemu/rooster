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
  it('says whether a mail goes, from whether the voorlopig roster went out by mail', () => {
    const d = lees('components/PlannerDashboard.tsx');
    expect(d).toContain('{dashboard.voorlopig_gemaild_op');
    expect(d).toContain("'Iedereen die de mail met het rooster kreeg, krijgt een mail dat het is ingetrokken. In de app komt ook een melding.'");
    expect(d).not.toContain('Er gaat geen mail. Wie het rooster kon zien');
  });
});

describe('the two kinds of link', () => {
  it('the mails about a swap make a swap link and end the older swap links once sent', () => {
    const m = lees('lib/meldingMail.ts');
    expect(m).toContain("issuePersonLink(melding.personId, melding.periodId, baseUrl, 'RUIL')");
    expect(m).toContain("if (baseUrl) laatOudereLinksVervallen(melding.personId, melding.periodId, 'RUIL', grens);");
    expect(m.indexOf("laatOudereLinksVervallen(melding.personId")).toBeGreaterThan(m.indexOf("return 'FAILED';"));
    // The boundary is taken before the mail's link is made (2.9.1).
    expect(m.indexOf('const grens = linkGrens();')).toBeGreaterThan(-1);
    expect(m.indexOf('const grens = linkGrens();')).toBeLessThan(m.indexOf("issuePersonLink(melding.personId"));
  });

  it('every mail with a roster link ends the older roster links once sent', () => {
    for (const f of ['lib/autoReminders.ts', 'app/api/planner/period/[id]/remind/route.ts', 'app/api/exports/invitations/[period-id]/send/route.ts', 'lib/publication.ts']) {
      const code = lees(f);
      expect(code, f).toContain('laatOudereLinksVervallen(');
      // The boundary before the links of the mail are made (2.9.1): a Link kwijt? meanwhile keeps working.
      const grens = code.indexOf('const grens = linkGrens();');
      expect(grens, f).toBeGreaterThan(-1);
      expect(grens, f).toBeLessThan(code.search(/issuePersonLink\(|issuePeriodLinks\(/));
    }
  });

  it('Link kwijt? adds a link without ending others: the flow mails only the one who asked, the app cannot know who', () => {
    expect(lees('lib/linkAanvraag.ts')).not.toContain('laatOudereLinksVervallen');
    expect(lees('lib/linkAanvraag.ts')).not.toContain('LINK_VERVANGT');
  });

  it('the beheerder sees each link\'s kind and that a newer one replaced it', () => {
    const t = lees('components/ToegangslinksBeheer.tsx');
    expect(t).toContain("{link.soort === 'RUIL' ? 'Link uit een mail over ruilen' : 'Link voor het rooster'}");
    // Shown when the link was replaced, not only written somewhere in the file.
    expect(t).toMatch(/: link\.vervangen_op\s*\?\s*`Vervangen door een nieuwere link op \$\{moment\(link\.vervangen_op\)\}`/);
    expect(lees('lib/toegangslinks.ts')).toContain('pal.soort, pal.vervangen_op,');
    // A beheerder's new link is refused only next to a working roster link, as before for any link.
    expect(lees('app/api/planner/period/[id]/staff-links/route.ts')).toContain("AND ingetrokken_op IS NULL AND soort = 'ROOSTER'");
  });
});
