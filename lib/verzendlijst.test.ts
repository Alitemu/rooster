import { describe, it, expect } from 'vitest';
import fc from 'fast-check';
import { buildVerzendlijst, markeerCodenaam, naamInMail, tekstNaarHtml, verzendlijstPersonen } from './verzendlijst';
import { naamMarkeringFouten } from '@/tests/smtpSink';

/**
 * The rule: a flow that replaces each codenaam in `personen` by a real
 * name, in list order, never breaks a longer codenaam by replacing a
 * shorter one that sits inside it ("Persoon-1" inside "Persoon-10").
 */

/** What the flow does: replace each codenaam in list order. */
function replaceInOrder(tekst: string, personen: string[], naam: (c: string) => string): string {
  return personen.reduce((t, c) => t.split(c).join(naam(c)), tekst);
}

describe('verzendlijstPersonen', () => {
  it('puts the recipient and the others in, once each', () => {
    expect(verzendlijstPersonen('Persoon-07', ['Persoon-03', 'Persoon-07'])).toEqual(['Persoon-03', 'Persoon-07']);
  });

  it('drops an empty codenaam (a lookup that found nobody)', () => {
    expect(verzendlijstPersonen('Persoon-07', [''])).toEqual(['Persoon-07']);
  });

  it('lists a codenaam before any shorter one it contains', () => {
    expect(verzendlijstPersonen('Persoon-1', ['Persoon-10'])).toEqual(['Persoon-10', 'Persoon-1']);
  });

  it('never lets replacing in list order break a longer codenaam', () => {
    const codenaam = fc.integer({ min: 1, max: 120 }).map((n) => `Persoon-${n}`);
    fc.assert(
      fc.property(codenaam, fc.array(codenaam, { maxLength: 4 }), (ontvanger, anderen) => {
        const personen = verzendlijstPersonen(ontvanger, anderen);
        const tekst = personen.map((c) => `[${c}]`).join(' ');
        // Reversed, so a name never starts like the codenaam it replaces: a
        // shorter codenaam replaced first then leaves visible debris.
        const naam = (c: string) => [...c].reverse().join('');
        const verwacht = personen.map((c) => `[${naam(c)}]`).join(' ');
        expect(replaceInOrder(tekst, personen, naam)).toBe(verwacht);
      })
    );
  });
});

/**
 * The rule: whatever the text holds - including words a participant typed -
 * the html field can only ever produce text and line breaks, never markup.
 */
describe('tekstNaarHtml', () => {
  it('turns a link a participant typed into harmless text', () => {
    expect(tekstNaarHtml('<a href="https://x.test">Klik</a> & zo')).toBe(
      '&lt;a href=&quot;https://x.test&quot;&gt;Klik&lt;/a&gt; &amp; zo'
    );
  });

  it('keeps the line breaks as <br>', () => {
    expect(tekstNaarHtml('Hoi,\n\nregel\r\nnog een')).toBe('Hoi,<br><br>regel<br>nog een');
  });

  it('never lets any text produce a tag other than <br>', () => {
    fc.assert(
      fc.property(fc.string({ unit: 'binary' }), (tekst) => {
        const html = tekstNaarHtml(tekst).replace(/<br>/g, '');
        expect(html).not.toMatch(/[<>"']/);
        // Decoding gives the original back (line breaks aside): nothing lost.
        const terug = tekstNaarHtml(tekst)
          .replace(/<br>/g, '\n')
          .replace(/&lt;/g, '<')
          .replace(/&gt;/g, '>')
          .replace(/&quot;/g, '"')
          .replace(/&#39;/g, "'")
          .replace(/&amp;/g, '&');
        expect(terug).toBe(tekst.replace(/\r\n/g, '\n'));
      })
    );
  });
});

describe('dienst', () => {
  it("says the mailing is the achterwacht's, whatever the soort", () => {
    for (const soort of ['UITNODIGING', 'RUIL_DOORGEVEN', 'LINK_AANVRAAG'] as const) {
      expect(buildVerzendlijst({ soort, automatisch: true, periode: 'P' }, []).dienst).toBe('ACHTERWACHT');
    }
  });
});

describe('codenamen marked for the flow (2.12.0)', () => {
  it('naamInMail wraps the codenaam whole', () => {
    expect(naamInMail('staf07')).toBe('{[staf07]}');
    expect(naamInMail('ma')).toBe('{[ma]}');
  });

  it('naamInMail leaves an empty name empty, never "{[]}"', () => {
    expect(naamInMail('')).toBe('');
  });

  it("markeerCodenaam marks the planner's text where the codenaam is a whole word, never inside a word or a link", () => {
    expect(markeerCodenaam('Beste ma,\n\nKijk maandag op https://x.test/person/ma12', 'ma')).toBe('Beste {[ma]},\n\nKijk maandag op https://x.test/person/ma12');
    expect(markeerCodenaam('Beste staf1 en staf10', 'staf1')).toBe('Beste {[staf1]} en staf10');
    // The end of a longer word is not the codenaam either: "ma" in "Emma", "1" in "staf1".
    expect(markeerCodenaam('Groet van Emma, ma', 'ma')).toBe('Groet van Emma, {[ma]}');
    expect(markeerCodenaam('Beste staf1', '1')).toBe('Beste staf1');
    // Already marked: not twice.
    expect(markeerCodenaam('Beste {[staf1]}', 'staf1')).toBe('Beste {[staf1]}');
    // A codenaam with signs a pattern would read: taken as it is.
    expect(markeerCodenaam('Beste a.b (x), ook aXb', 'a.b (x)')).toBe('Beste {[a.b (x)]}, ook aXb');
    expect(markeerCodenaam('Beste', '')).toBe('Beste');
  });

  it('the check every test runs on a verzendlijst finds a codenaam left bare, and a marker for someone not in personen', () => {
    const goed = { codenaam: 'staf07', onderwerp: 'Ruil: {[staf07]} en {[staf03]}', tekst: 'Beste {[staf07]}, maandag', personen: ['staf07', 'staf03'] };
    expect(naamMarkeringFouten(goed)).toEqual([]);
    expect(naamMarkeringFouten({ ...goed, tekst: 'Beste staf07,' })).toEqual(['staf07 tekst: staf07 zonder markering']);
    expect(naamMarkeringFouten({ ...goed, tekst: 'Beste {[staf09]}' })).toEqual(['staf07 tekst: {[staf09]} staat niet in personen']);
    // Part of a word is not the codenaam: "ma" in "maandag".
    expect(naamMarkeringFouten({ codenaam: 'ma', onderwerp: 'Rooster', tekst: 'Beste {[ma]}, maandag', personen: ['ma'] })).toEqual([]);
  });
});
