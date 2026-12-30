import { describe, it, expect } from 'vitest';
import { buildVerzendlijst, markeerCodenaam, naamInMail } from './verzendlijst';

describe('dienst', () => {
  it("says the mailing is the achterwacht's, whatever the soort", () => {
    for (const soort of ['UITNODIGING', 'RUIL_DOORGEVEN', 'LINK_AANVRAAG'] as const) {
      expect(buildVerzendlijst({ soort, automatisch: true, periode: 'P' }, []).dienst).toBe('ACHTERWACHT');
    }
  });
});

describe('names marked in the text of a mail (2.12.0)', () => {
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
});
