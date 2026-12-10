/**
 * The achterwacht's roster as plain text for the mail to the roosterbureau (2.11.0): every dienst on a line
 * of its own, per ISO week, in date order ("maandag 4 januari 2027, avonddienst: staf07"). The operator's
 * flow swaps every codenaam for the person's full name (docs/verzendlijst-power-automate.md, stap 5), so the
 * text names each codenaam on its own and returns them all for the bericht's `personen`.
 *
 * Built from the slots, not the assignments: a dienst nobody has still gets its line ("nog niemand"), so the
 * roosterbureau sees the whole roster and not a list with holes it cannot see.
 */

import { db } from '@/db/client';
import { formatSwapDate } from '@/lib/swapMailDetails';
import { naamInMail } from '@/lib/verzendlijst';

export const DIENST: Record<string, string> = {
  AVOND: 'avonddienst',
  WEEKEND: 'weekenddienst',
  FEESTDAG: 'feestdagdienst',
};

export const NIEMAND = 'nog niemand';

export interface RoosterTekst {
  /** The lines, a blank line between two weeks. */
  regels: string[];
  /** Every codenaam in the text, once. */
  codenamen: string[];
}

export function achterwachtRoosterTekst(periodId: string): RoosterTekst {
  const rows = db
    .prepare(
      `SELECT s.datum, s.iso_jaar, s.iso_week, s.feestdag_naam, st.teller, p.codenaam
       FROM dienstrooster_shift_slot s
       JOIN dienstrooster_shift_type st ON st.id = s.shift_type_id
       LEFT JOIN dienstrooster_assignment a ON a.slot_id = s.id AND a.schedule_version_id = s.period_id
       LEFT JOIN dienstrooster_person p ON p.id = a.person_id
       WHERE s.period_id = ?
       ORDER BY s.datum, st.teller`
    )
    .all(periodId) as Array<{
    datum: string;
    iso_jaar: number;
    iso_week: number;
    feestdag_naam: string | null;
    teller: string;
    codenaam: string | null;
  }>;

  const regels: string[] = [];
  const codenamen = new Set<string>();
  let week = '';
  for (const r of rows) {
    const dezeWeek = `${r.iso_jaar}-${r.iso_week}`;
    if (dezeWeek !== week) {
      if (week) regels.push('');
      regels.push(`Week ${r.iso_week}`);
      week = dezeWeek;
    }
    const feestdag = r.feestdag_naam ? ` (${r.feestdag_naam})` : '';
    regels.push(`${formatSwapDate(r.datum)}${feestdag}, ${DIENST[r.teller] ?? r.teller.toLowerCase()}: ${r.codenaam ? naamInMail(r.codenaam) : NIEMAND}`);
    if (r.codenaam) codenamen.add(r.codenaam);
  }
  return { regels, codenamen: [...codenamen] };
}
