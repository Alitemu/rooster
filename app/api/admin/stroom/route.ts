/**
 * GET  /api/admin/stroom?dienst=ACHTERWACHT|AIOS - how the switch to names stands: the key, the addresses, the test
 *      mail and what is still missing. Never the key itself.
 * POST { dienst, actie, ... } - one step of it (2.99.0, lib/stroomOverstap.ts). The beheerder only: whoever has the
 *      key can read every mailing of both diensten.
 */
import { NextRequest, NextResponse } from 'next/server';
import { getAuthContextFromRequest, requireAdminAccess } from '@/lib/auth-context';
import { internalErrorResponse, parseJsonBody, unauthorizedResponse } from '@/lib/api-errors';
import type { NaamDienst } from '@/lib/namen';
import { badRequest } from '@/lib/requestFields';
import { isActie, overstapStand, voerUit } from '@/lib/stroomOverstap';

const isDienst = (v: unknown): v is NaamDienst => v === 'ACHTERWACHT' || v === 'AIOS';

export async function GET(req: NextRequest): Promise<NextResponse> {
  try {
    if (!requireAdminAccess(getAuthContextFromRequest(req))) return unauthorizedResponse();
    const dienst = req.nextUrl.searchParams.get('dienst');
    if (!isDienst(dienst)) return badRequest('INVALID_INPUT', 'Kies de achterwacht of de AIOS.');
    return NextResponse.json({ success: true, data: overstapStand(dienst) });
  } catch (error) {
    return internalErrorResponse('admin-stroom', error);
  }
}

export async function POST(req: NextRequest): Promise<NextResponse> {
  try {
    const auth = getAuthContextFromRequest(req);
    if (!requireAdminAccess(auth)) return unauthorizedResponse();
    const body = await parseJsonBody<Record<string, unknown>>(req);
    if (!isDienst(body.dienst) || !isActie(body.actie)) return badRequest('INVALID_INPUT', 'Deze stap bestaat niet.');
    const uit = await voerUit(body.dienst, body.actie, body, auth!.userId);
    if (!uit.ok) return NextResponse.json({ success: false, error: { code: uit.code, message: uit.melding } }, { status: uit.status });
    return NextResponse.json({ success: true, data: { ...overstapStand(body.dienst), sleutel: uit.sleutel ?? null } });
  } catch (error) {
    return internalErrorResponse('admin-stroom-stap', error);
  }
}
