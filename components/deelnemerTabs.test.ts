import { describe, expect, it } from 'vitest';
import { createElement as h } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { DeelnemerTab, DeelnemerTabs } from './DeelnemerTabs';

/**
 * The participant's published page as tabs (2.15.0): one tab in the Tab order (the chosen one, the arrows
 * reach the rest), the panel of the tab not chosen hidden on the screen but on paper when it holds the
 * roster (`printOpen`), and a panel of buttons never on paper (`nietOpPapier`).
 */
function pagina(begin: string): string {
  return renderToStaticMarkup(
    h(
      DeelnemerTabs,
      {
        begin,
        tabs: [
          { sleutel: 'rooster', titel: 'Jouw rooster' },
          { sleutel: 'ruilen', titel: 'Ruilverzoeken bekijken', hint: '1 wacht op jou' },
        ],
        children: [
          h(DeelnemerTab, { key: 'r', sleutel: 'rooster', testId: 'r', printOpen: true, children: 'R' }),
          h(DeelnemerTab, { key: 'z', sleutel: 'ruilen', testId: 'z', nietOpPapier: true, children: 'Z' }),
        ],
      },
    ),
  );
}

const knop = (html: string, sleutel: string) => html.match(new RegExp(`<button[^>]*data-testid="deelnemer-tab-${sleutel}"[^>]*>`))![0];
const paneel = (html: string, id: string) => html.match(new RegExp(`<div[^>]*role="tabpanel"[^>]*data-testid="${id}"[^>]*>`))![0];
const klassen = (tag: string) => tag.match(/class="([^"]*)"/)![1].split(/\s+/);

describe('de tabbladen van de deelnemer', () => {
  it('alleen het gekozen tabblad staat in de tabvolgorde', () => {
    for (const [gekozen, ander] of [['rooster', 'ruilen'], ['ruilen', 'rooster']]) {
      const html = pagina(gekozen);
      expect(knop(html, gekozen)).toContain('tabindex="0"');
      expect(knop(html, gekozen)).toContain('aria-selected="true"');
      expect(knop(html, ander)).toContain('tabindex="-1"');
      expect(knop(html, ander)).toContain('aria-selected="false"');
    }
  });

  it('het rooster komt op papier, ook als het niet gekozen is; de ruilknoppen nooit', () => {
    const html = pagina('ruilen');
    expect(klassen(paneel(html, 'r'))).toEqual(expect.arrayContaining(['hidden', 'print:block']));
    expect(klassen(paneel(html, 'z'))).toContain('print:hidden');
    expect(klassen(paneel(html, 'z'))).not.toContain('hidden');
    const begin = pagina('rooster');
    expect(klassen(paneel(begin, 'r'))).not.toContain('hidden');
    expect(klassen(paneel(begin, 'z'))).toContain('hidden');
    expect(klassen(paneel(begin, 'z'))).not.toContain('print:block');
  });

  it('de tabbladen zelf staan niet op papier en de hint staat bij zijn tabblad', () => {
    const html = pagina('rooster');
    expect(klassen(html.match(/<div role="tablist"[^>]*>/)![0])).toContain('print:hidden');
    expect(html).toMatch(/data-testid="deelnemer-tab-ruilen"[^>]*>.*1 wacht op jou.*<\/button>/);
  });
});
