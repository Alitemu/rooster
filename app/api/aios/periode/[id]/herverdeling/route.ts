/**
 * GET /api/aios/periode/[id]/herverdeling - Voorstellen voor herverdeling for the AIOS (2.21.0,
 * lib/aiosHerverdeling.ts): which diensten could go from an AIOS with more of a soort than is fair to one
 * with room in it. Suggestion only: accepting one is a change by hand (POST .../rooster/wijzigen). An empty
 * list while the roster cannot change by hand (not made, or being made again).
 */

import { NextRequest, NextResponse } from 'next/server';
import { getAuthContextFromRequest, requirePlannerAccess } from '@/lib/auth-context';
import { periodDienstDenial } from '@/lib/dienstAccess';
import { unauthorizedResponse, internalErrorResponse } from '@/lib/api-errors';
import { laadAiosPeriode } from '@/lib/aiosRoute';
import { magAiosRoosterWijzigen } from '@/lib/aiosHandmatig';
import { aiosHerverdelingVoorstellen } from '@/lib/aiosHerverdeling';

export async function GET(req: NextRequest, props: { params: Promise<{ id: string }> }): Promise<NextResponse> {
  const { id } = await props.params;
  try {
    const auth = getAuthContextFromRequest(req);
    if (!requirePlannerAccess(auth)) return unauthorizedResponse();
    const otherDienst = periodDienstDenial(auth, id);
    if (otherDienst) return otherDienst;
    const period = laadAiosPeriode(id);
    if (period instanceof NextResponse) return period;
    const voorstellen = magAiosRoosterWijzigen(period) ? [] : aiosHerverdelingVoorstellen(period);
    return NextResponse.json({ success: true, data: voorstellen });
  } catch (error) {
    return internalErrorResponse('aios-herverdeling', error);
  }
}
