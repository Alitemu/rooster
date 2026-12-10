/**
 * Assignments (Roster) Export Route
 *
 * GET /api/exports/assignments/[period-id] - a workbook of every assignment in
 * this period (datum, week, diensttype, codenaam) - a backup of "who
 * worked when" a planner can keep for a period, and later re-upload on a
 * FUTURE period's "Eerdere toewijzingen" screen if that future period's
 * own overloop can't be auto-derived (e.g. this period's own data is no
 * longer in this deployment - see that screen's upload,
 * app/planner/period/[id]/prior-assignments/page.tsx, and
 * import-csv/route.ts, which is built to read exactly this shape back).
 * The sheet itself is lib/roosterExcel.ts: the roosterbureau gets the same one by mail (2.10.0).
 */

import { NextRequest, NextResponse } from 'next/server';
import { db } from '@/db/client';
import { getAuthContextFromRequest, requirePlannerAccess } from '@/lib/auth-context';
import { periodDienstDenial } from '@/lib/dienstAccess';
import { unauthorizedResponse, internalErrorResponse } from '@/lib/api-errors';
import { xlsxDownload } from '@/lib/xlsxWrite';
import { achterwachtRoosterBlad } from '@/lib/roosterExcel';
import type { ApiErrorResponse } from '@/types';


export async function GET(req: NextRequest, props: { params: Promise<{ 'period-id': string }> }): Promise<NextResponse> {
  const params = await props.params;
  try {
    const auth = getAuthContextFromRequest(req);
    if (!requirePlannerAccess(auth)) {
      return unauthorizedResponse();
    }
    const otherDienst = periodDienstDenial(auth, params['period-id']);
    if (otherDienst) return otherDienst;

    const periodId = params['period-id'];

    const period = db
      .prepare('SELECT naam FROM dienstrooster_schedule_period WHERE id = ?')
      .get(periodId) as { naam: string } | undefined;

    if (!period) {
      const response: ApiErrorResponse = {
        success: false,
        error: { code: 'NOT_FOUND', message: 'Periode niet gevonden' },
      };
      return NextResponse.json(response, { status: 404 });
    }

    return xlsxDownload(achterwachtRoosterBlad(periodId), 'rooster', period.naam);
  } catch (error) {
    return internalErrorResponse('export-assignments', error);
  }
}
