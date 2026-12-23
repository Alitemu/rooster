/**
 * GET /api/planner/period/[id]/unfilled-slots/count
 *
 * Just the number of slots still short of their required headcount - see
 * lib/rosterGaps.ts's countUnfilledSlots for why this is a separate,
 * cheap endpoint rather than reusing ../unfilled-slots and reading
 * `.length`: that one also computes each slot's eligible_people (pool
 * members + preferences + a window-conflict batch query), which a
 * freshly opened period pays for on every one of its slots just to
 * render a "N diensten nog niet ingevuld" summary nobody asked to expand
 * yet.
 */

import { NextRequest, NextResponse } from 'next/server';
import { db } from '@/db/client';
import { getAuthContextFromRequest, requirePlannerAccess } from '@/lib/auth-context';
import { periodDienstDenial } from '@/lib/dienstAccess';
import { unauthorizedResponse, internalErrorResponse } from '@/lib/api-errors';
import { countUnfilledSlots } from '@/lib/rosterGaps';
import { localIsoDate } from '@/lib/localDate';
import type { ApiSuccessResponse, ApiErrorResponse } from '@/types';

export async function GET(req: NextRequest, props: { params: Promise<{ id: string }> }): Promise<NextResponse> {
  const params = await props.params;
  try {
    const auth = getAuthContextFromRequest(req);
    if (!requirePlannerAccess(auth)) {
      return unauthorizedResponse();
    }
    const otherDienst = periodDienstDenial(auth, params.id);
    if (otherDienst) return otherDienst;

    const { id: periodId } = params;

    const period = db
      .prepare('SELECT id FROM dienstrooster_schedule_period WHERE id = ?')
      .get(periodId);

    if (!period) {
      const response: ApiErrorResponse = {
        success: false,
        error: { code: 'PERIOD_NOT_FOUND', message: 'Periode niet gevonden' },
      };
      return NextResponse.json(response, { status: 404 });
    }

    // `komend`: from today on, what a definitief roster still asks for (lib/volgendeStap.ts, 2.27.0).
    const response: ApiSuccessResponse<{ count: number; komend: number }> = {
      success: true,
      data: { count: countUnfilledSlots(periodId), komend: countUnfilledSlots(periodId, localIsoDate()) },
    };
    return NextResponse.json(response);
  } catch (error) {
    return internalErrorResponse('unfilled-slots-count', error);
  }
}
