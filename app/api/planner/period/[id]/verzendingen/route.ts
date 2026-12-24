/**
 * GET   /api/planner/period/[id]/verzendingen - the mailings of a period and what the flow reported back
 * PATCH /api/planner/period/[id]/verzendingen { id } - the planner looked into one: no warning any more
 *
 * lib/verzending.ts (2.31.0).
 */

import { NextRequest, NextResponse } from 'next/server';
import { getAuthContextFromRequest, requirePlannerAccess } from '@/lib/auth-context';
import { periodDienstDenial } from '@/lib/dienstAccess';
import { aiosNotYetDenial } from '@/lib/aiosPeriod';
import { trashedPeriodDenial } from '@/lib/periodTrash';
import { unauthorizedResponse, internalErrorResponse, parseJsonBody } from '@/lib/api-errors';
import { writeAuditLog } from '@/lib/auditLog';
import { markeerGecontroleerd, verzendingen } from '@/lib/verzending';
import { postvakFout } from '@/lib/terugmeldPostvak';

export async function GET(request: NextRequest, props: { params: Promise<{ id: string }> }): Promise<NextResponse> {
  const { id } = await props.params;
  try {
    const auth = getAuthContextFromRequest(request);
    if (!requirePlannerAccess(auth)) return unauthorizedResponse();
    const andereDienst = periodDienstDenial(auth, id);
    if (andereDienst) return andereDienst;
    const aiosNotYet = aiosNotYetDenial(id);
    if (aiosNotYet) return aiosNotYet;
    return NextResponse.json({ success: true, data: { verzendingen: verzendingen(id), postvak_fout: postvakFout() } });
  } catch (error) {
    return internalErrorResponse('verzendingen', error);
  }
}

export async function PATCH(request: NextRequest, props: { params: Promise<{ id: string }> }): Promise<NextResponse> {
  const { id } = await props.params;
  try {
    const auth = getAuthContextFromRequest(request);
    if (!requirePlannerAccess(auth)) return unauthorizedResponse();
    const andereDienst = periodDienstDenial(auth, id);
    if (andereDienst) return andereDienst;
    const aiosNotYet = aiosNotYetDenial(id);
    if (aiosNotYet) return aiosNotYet;
    const weg = trashedPeriodDenial(id);
    if (weg) return weg;
    const body = await parseJsonBody<{ id: unknown }>(request);
    if (typeof body.id !== 'string' || !markeerGecontroleerd(id, body.id)) {
      return NextResponse.json({ success: false, error: { code: 'NOT_FOUND', message: 'Deze verzending is niet gevonden.' } }, { status: 404 });
    }
    writeAuditLog({
      actorId: auth!.userId,
      entiteit: 'schedule_period',
      entiteitId: id,
      actie: 'UPDATE',
      nieuw: { wijziging: 'verzending gecontroleerd', verzending_id: body.id },
    });
    return NextResponse.json({ success: true, data: { verzendingen: verzendingen(id), postvak_fout: postvakFout() } });
  } catch (error) {
    return internalErrorResponse('verzendingen', error);
  }
}
