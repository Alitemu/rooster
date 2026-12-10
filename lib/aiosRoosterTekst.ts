/**
 * The AIOS's roster as plain text for the mail to the roosterbureau (2.11.0): every dienst on a line of its
 * own, per ISO week, in date order ("maandag 7 juli 2094, nachtdienst 22:30 tot 08:30: aios03"). The AIOS's
 * copy of lib/roosterTekst.ts (docs/development/diensten.md, "Copied, not changed"). The operator's flow swaps
 * every codenaam for the full name (docs/verzendlijst-power-automate.md, stap 5), so the codenamen come back
 * for the bericht's `personen`.
 *
 * As the workbook "Rooster per dag" (lib/aiosRoosterDownloads.ts): a dienst without an AIOS says so, the
 * second night of New Year's Eve is named apart, and the night before the voortgangstoets goes to a fellow.
 */

import { laadAiosRooster } from '@/lib/aiosRooster';
import { formatSwapDate } from '@/lib/aiosTeksten';
import { aiosNaamInMail } from '@/lib/aiosVerzendlijst';
import type { AiosUitnodigPeriode } from '@/lib/aiosUitnodigen';

export const AIOS_NIEMAND = 'nog niemand';

export interface AiosRoosterTekst {
  /** The lines, a blank line between two weeks. */
  regels: string[];
  /** Every codenaam in the text, once. */
  codenamen: string[];
}

export function aiosRoosterTekst(period: AiosUitnodigPeriode): AiosRoosterTekst {
  const { dagen } = laadAiosRooster(period);
  const regels: string[] = [];
  const codenamen = new Set<string>();
  let week: number | null = null;
  for (const dag of dagen) {
    if (dag.iso_week !== week) {
      if (week !== null) regels.push('');
      regels.push(`Week ${dag.iso_week}`);
      week = dag.iso_week;
    }
    const datum = `${formatSwapDate(dag.datum)}${dag.feestdag_naam ? ` (${dag.feestdag_naam})` : ''}`;
    for (const d of dag.diensten) {
      const naam = d.code === 'ND' && d.blok === null ? 'tweede nachtdienst' : d.naam.toLowerCase();
      regels.push(`${datum}, ${naam} ${d.start_tijd} tot ${d.eind_tijd}: ${d.aios ? aiosNaamInMail(d.aios.codenaam) : AIOS_NIEMAND}`);
      if (d.aios) codenamen.add(d.aios.codenaam);
    }
    if (dag.fellow_nacht && !dag.diensten.some((d) => d.code === 'ND' && d.blok !== null)) {
      regels.push(`${datum}, nachtdienst: fellow`);
    }
  }
  return { regels, codenamen: [...codenamen] };
}
