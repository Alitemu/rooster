/**
 * GET   /api/aios/periode/[id]/verzendingen - the mailings of an AIOS period and what the flow reported back
 * PATCH /api/aios/periode/[id]/verzendingen { id } - the planner looked into one: no warning any more
 *
 * lib/aiosVerzending.ts (2.31.0).
 */

import { NextRequest, NextResponse } from 'next/server';
import { getAuthContextFromRequest, requirePlannerAccess } from '@/lib/auth-context';
import { periodDienstDenial } from '@/lib/dienstAccess';
import { unauthorizedResponse, internalErrorResponse, parseJsonBody } from '@/lib/api-errors';
import { writeAuditLog } from '@/lib/auditLog';
import { aiosFout, laadAiosPeriode } from '@/lib/aiosRoute';
import { aiosVerzendingen, markeerAiosGecontroleerd } from '@/lib/aiosVerzending';
import { postvakFout } from '@/lib/terugmeldPostvak';

export async function GET(req: NextRequest, props: { params: Promise<{ id: string }> }): Promise<NextResponse> {
  const { id } = await props.params;
  try {
    const auth = getAuthContextFromRequest(req);
    if (!requirePlannerAccess(auth)) return unauthorizedResponse();
    const otherDienst = periodDienstDenial(auth, id);
    if (otherDienst) return otherDienst;
    const period = laadAiosPeriode(id);
    if (period instanceof NextResponse) return period;
    return NextResponse.json({ success: true, data: { verzendingen: aiosVerzendingen(period.id), postvak_fout: postvakFout() } });
  } catch (error) {
    return internalErrorResponse('aios-verzendingen', error);
  }
}

export async function PATCH(req: NextRequest, props: { params: Promise<{ id: string }> }): Promise<NextResponse> {
  const { id } = await props.params;
  try {
    const auth = getAuthContextFromRequest(req);
    if (!requirePlannerAccess(auth)) return unauthorizedResponse();
    const otherDienst = periodDienstDenial(auth, id);
    if (otherDienst) return otherDienst;
    const period = laadAiosPeriode(id);
    if (period instanceof NextResponse) return period;
    const body = await parseJsonBody<{ id: unknown }>(req);
    if (typeof body.id !== 'string' || !markeerAiosGecontroleerd(period.id, body.id)) {
      return aiosFout(404, 'NOT_FOUND', 'Deze verzending is niet gevonden.');
    }
    writeAuditLog({
      actorId: auth!.userId,
      entiteit: 'schedule_period',
      entiteitId: period.id,
      actie: 'UPDATE',
      nieuw: { wijziging: 'verzending AIOS gecontroleerd', verzending_id: body.id },
    });
    return NextResponse.json({ success: true, data: { verzendingen: aiosVerzendingen(period.id), postvak_fout: postvakFout() } });
  } catch (error) {
    return internalErrorResponse('aios-verzendingen', error);
  }
}
