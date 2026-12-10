/**
 * The achterwacht's roster as a workbook: a row per dienst (datum, week, diensttype, codenaam).
 *
 * The same sheet in two places: the planner's download (/api/exports/assignments, "Rooster downloaden"),
 * which a later period's "Eerdere toewijzingen" can read back (import-csv/route.ts), and the attachment of
 * the mail to the roosterbureau once the roster is definitief (lib/publication.ts sendRoosterbureauMail,
 * 2.10.0). Codenamen only, as everywhere in the app.
 */

import { db } from '@/db/client';
import { TELLER_LABELS } from '@/lib/importSjablonen';
import type { XlsxSheet } from '@/lib/xlsxWrite';

export function achterwachtRoosterBlad(periodId: string): XlsxSheet {
  const rows = db
    .prepare(
      `SELECT s.datum, s.iso_week, st.teller, p.codenaam
       FROM dienstrooster_assignment a
       JOIN dienstrooster_shift_slot s ON s.id = a.slot_id
       JOIN dienstrooster_shift_type st ON st.id = s.shift_type_id
       JOIN dienstrooster_person p ON p.id = a.person_id
       WHERE a.schedule_version_id = ?
       ORDER BY s.datum, st.teller`
    )
    .all(periodId) as Array<{ datum: string; iso_week: number; teller: string; codenaam: string }>;
  return {
    name: 'Rooster',
    columns: [{ header: 'Datum' }, { header: 'Week' }, { header: 'Diensttype' }, { header: 'Codenaam' }],
    rows: rows.map((r) => [{ date: r.datum }, r.iso_week, TELLER_LABELS[r.teller] || r.teller, r.codenaam]),
  };
}
