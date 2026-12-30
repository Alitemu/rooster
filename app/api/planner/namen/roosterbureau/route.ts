/**
 * PUT /api/planner/namen/roosterbureau { dienst, adres } - the address of the roosterbureau of this dienst (2.103.0,
 * lib/roosterbureauAdres.ts). A planner sets their own dienst's, the beheerder both. What waited for it goes out now.
 */
import { NextRequest, NextResponse } from 'next/server';
import { getAuthContextFromRequest, requirePlannerAccess } from '@/lib/auth-context';
import { internalErrorResponse, parseJsonBody, unauthorizedResponse } from '@/lib/api-errors';
import { eigenDienstDenial } from '@/lib/dienstAccess';
import { flushAiosMailWachtrij } from '@/lib/aiosRuilMail';
import { flushMailQueue } from '@/lib/meldingMail';
import { badRequest } from '@/lib/requestFields';
import { bewaarRoosterbureauAdres, roosterbureauAdres } from '@/lib/roosterbureauAdres';

export async function PUT(req: NextRequest): Promise<NextResponse> {
  try {
    const auth = getAuthContextFromRequest(req);
    if (!requirePlannerAccess(auth)) return unauthorizedResponse();
    const body = await parseJsonBody<Record<string, unknown>>(req);
    const dienst = body.dienst;
    if (dienst !== 'ACHTERWACHT' && dienst !== 'AIOS') return badRequest('INVALID_INPUT', 'Kies de achterwacht of de AIOS.');
    const andere = eigenDienstDenial(auth!, dienst);
    if (andere) return andere;
    const uit = bewaarRoosterbureauAdres(dienst, body.adres, auth!.userId);
    if (!uit.ok) return badRequest('INVALID_INPUT', uit.melding);
    // Not awaited: that may take a while.
    void (dienst === 'AIOS' ? flushAiosMailWachtrij() : flushMailQueue());
    return NextResponse.json({ success: true, data: { roosterbureau: roosterbureauAdres(dienst) } });
  } catch (error) {
    return internalErrorResponse('planner-namen-roosterbureau', error);
  }
}
