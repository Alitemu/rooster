/**
 * Tells the AIOS themselves that the planner changed a definitief roster by hand (2.30.0): which diensten are
 * theirs now and which no longer, in their Meldingen and by mail. The AIOS's own copy of what
 * lib/wijzigingMelding.ts does for the achterwacht (docs/development/diensten.md, "Copied, not changed").
 *
 * The message waits a quarter of an hour after the last change (2.33.0, first two minutes), so a change that is
 * taken back again says nothing, and several changes in a row are one message. Names nobody else and gives no reason.
 */

import { db } from '@/db/client';
import { beschrijf, dienstTekst, slotMap } from '@/lib/aiosRuilen';
import { meldAios } from '@/lib/aiosMeldingen';
import { neemWachtendeWijziging, planAiosMail } from '@/lib/aiosRuilMail';
import { aiosContactZin, aiosNaamInMail } from '@/lib/aiosVerzendlijst';
import { aiosContactAdres } from '@/lib/aiosMail';

/** One line per dienst, by date. */
const regels = (ids: Set<string>, slots: ReturnType<typeof slotMap>): string =>
  [...ids]
    .map((id) => beschrijf([id], slots))
    .sort((a, b) => a.van.localeCompare(b.van))
    .map((e) => dienstTekst(e))
    .join('\n');

export const AIOS_WIJZIGING_WACHT_MS = 15 * 60 * 1000;
const ONDERWERP = 'Je rooster is gewijzigd';

/** `wijzigingen`: per dienst who had it and who has it now. Called after the change, only for a definitief roster. */
export function meldAiosWijziging(periodId: string, wijzigingen: Array<{ dienst_id: string; was: string | null; aios_id: string | null }>): void {
  const nu = new Date();
  const echt = wijzigingen.filter((w) => w.was !== w.aios_id);
  const slots = slotMap(periodId);
  for (const personId of new Set(echt.flatMap((w) => [w.was, w.aios_id]).filter((x): x is string => x !== null))) {
    const wacht = neemWachtendeWijziging(periodId, personId, nu);
    if (wacht) db.prepare('DELETE FROM dienstrooster_notification WHERE id = ?').run(wacht.meldingId);
    const erbij = new Set(wacht?.erbij);
    const eraf = new Set(wacht?.eraf);
    for (const w of echt) {
      if (w.was === personId && !erbij.delete(w.dienst_id)) eraf.add(w.dienst_id);
      if (w.aios_id === personId && !eraf.delete(w.dienst_id)) erbij.add(w.dienst_id);
    }
    if (erbij.size + eraf.size === 0) continue;
    const p = db.prepare('SELECT codenaam FROM dienstrooster_person WHERE id = ?').get(personId) as { codenaam: string } | undefined;
    if (!p) continue;
    const kern = [
      'De planner heeft het rooster gewijzigd.',
      eraf.size > 0 ? `Niet meer op jouw naam:\n${regels(eraf, slots)}` : null,
      erbij.size > 0 ? `Nu op jouw naam:\n${regels(erbij, slots)}` : null,
      `Klopt dit niet? ${aiosContactZin(aiosContactAdres())}`,
    ].filter((x) => x !== null);
    const tekst = `Beste ${aiosNaamInMail(p.codenaam)},\n\n${kern.join('\n\n')}`;
    const meldingId = meldAios(periodId, personId, 'ROOSTER_WIJZIGING', ONDERWERP, tekst, nu);
    planAiosMail({
      periodId,
      ruilId: null,
      soort: 'ROOSTER_WIJZIGING',
      aan: { personId },
      onderwerp: ONDERWERP,
      tekst,
      wachtTot: new Date(nu.getTime() + AIOS_WIJZIGING_WACHT_MS).toISOString(),
      wijziging: { erbij: [...erbij], eraf: [...eraf], meldingId },
    });
  }
}
