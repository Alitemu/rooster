/**
 * GET /api/planner/period/[id]/vooraf - what removing the roster, going back
 * to open or generating again does to the hand work (2.19.0,
 * lib/voorafAfspraken.ts): how many diensten filled in or changed by hand
 * after generation go, and which vooraf-afspraken come back as agreed.
 * The planner reads it before they choose. `overnames`: the agreements about
 * diensten taken over that lapse with the roster (2.30.0).
 */

import { NextRequest, NextResponse } from 'next/server';
import { db } from '@/db/client';
import { getAuthContextFromRequest, requirePlannerAccess } from '@/lib/auth-context';
import { periodDienstDenial } from '@/lib/dienstAccess';
import { unauthorizedResponse, internalErrorResponse } from '@/lib/api-errors';
import { voorafOverzicht } from '@/lib/voorafAfspraken';
import { tellendeAfspraken } from '@/lib/overname';

export async function GET(req: NextRequest, props: { params: Promise<{ id: string }> }): Promise<NextResponse> {
  const { id } = await props.params;
  try {
    const auth = getAuthContextFromRequest(req);
    if (!requirePlannerAccess(auth)) return unauthorizedResponse();
    const otherDienst = periodDienstDenial(auth, id);
    if (otherDienst) return otherDienst;
    if (!db.prepare('SELECT 1 FROM dienstrooster_schedule_period WHERE id = ?').get(id)) {
      return NextResponse.json({ success: false, error: { code: 'PERIOD_NOT_FOUND', message: 'Periode niet gevonden' } }, { status: 404 });
    }
    return NextResponse.json({ success: true, data: { ...voorafOverzicht(id), overnames: tellendeAfspraken(id).length } });
  } catch (error) {
    return internalErrorResponse('vooraf', error);
  }
}
