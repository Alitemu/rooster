/**
 * GET /api/aios/periode/[id]/einddatums - who of the AIOS stops soon according to the app, with their saldo in
 * words, and who has no end date (lib/aiosEinddatums.ts, 2.23.0). Read only: no audit row.
 */

import { NextRequest, NextResponse } from 'next/server';
import { getAuthContextFromRequest, requirePlannerAccess } from '@/lib/auth-context';
import { periodDienstDenial } from '@/lib/dienstAccess';
import { unauthorizedResponse, internalErrorResponse } from '@/lib/api-errors';
import { laadAiosPeriode } from '@/lib/aiosRoute';
import { aiosEinddatumControle } from '@/lib/aiosEinddatums';

export async function GET(req: NextRequest, props: { params: Promise<{ id: string }> }): Promise<NextResponse> {
  const { id } = await props.params;
  try {
    const auth = getAuthContextFromRequest(req);
    if (!requirePlannerAccess(auth)) return unauthorizedResponse();
    const otherDienst = periodDienstDenial(auth, id);
    if (otherDienst) return otherDienst;
    const period = laadAiosPeriode(id);
    if (period instanceof NextResponse) return period;
    return NextResponse.json({ success: true, data: aiosEinddatumControle(period) });
  } catch (error) {
    return internalErrorResponse('aios-einddatums', error);
  }
}
