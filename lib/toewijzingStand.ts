/**
 * A change by hand holds for the person the planner had on the screen (2.27.0). A swap of two colleagues keeps
 * the assignment's id and changes only who has it, so a planner whose page was a minute old took the dienst from
 * someone who had only just got it, and nobody was told. The AIOS's roster has refused this from the start
 * (lib/aiosHandmatig.ts `was`); this is the achterwacht's own copy.
 *
 * A request without `was_person_id` (a page still open from before 2.27.0) is refused the same way: loading the
 * page again is what it takes.
 */

import { NextResponse } from 'next/server';

export const ROOSTER_VERANDERD = 'Het rooster is intussen veranderd. Laad de pagina opnieuw en probeer het dan nog eens.';

export function andersDanGetoond(assignment: { person_id: string }, wasPersonId: unknown): NextResponse | null {
  if (wasPersonId === assignment.person_id) return null;
  return NextResponse.json({ success: false, error: ROOSTER_VERANDERD }, { status: 409 });
}
