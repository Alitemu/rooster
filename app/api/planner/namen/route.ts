/**
 * GET /api/planner/namen?dienst=ACHTERWACHT|AIOS - everyone of the dienst with their name and address (2.99.0).
 * POST { dienst, lijst } - the codenamen become names, once the planner confirmed the list on the screen (2.102.0,
 *      lib/namen.ts zetOm). For good.
 * PUT { dienst, person_id, voornaam, achternaam, email } - what the planner typed for one person (lib/namen.ts).
 *      Another address withdraws the links sent to the one before it (2.104.0); .../namen/link sends a new one.
 * DELETE { dienst, person_id } - erases the name and address of somebody who left (lib/namenWissen.ts, 2.100.0).
 *
 * A planner sees their own dienst only, the beheerder both; the other dienst answers 404 (lib/dienstAccess.ts).
 */
import { NextRequest, NextResponse } from 'next/server';
import { getAuthContextFromRequest, requireAdminAccess, requirePlannerAccess } from '@/lib/auth-context';
import { internalErrorResponse, parseJsonBody, unauthorizedResponse } from '@/lib/api-errors';
import { eigenDienstDenial } from '@/lib/dienstAccess';
import { bewaarPersoon, metNamen, personen, zetOm, type NaamDienst } from '@/lib/namen';
import { wisPersoon } from '@/lib/namenWissen';
import { flushAiosMailWachtrij } from '@/lib/aiosRuilMail';
import { flushMailQueue } from '@/lib/meldingMail';
import { badRequest } from '@/lib/requestFields';
import { roosterbureauAdres } from '@/lib/roosterbureauAdres';

const isDienst = (v: unknown): v is NaamDienst => v === 'ACHTERWACHT' || v === 'AIOS';
const KIES = 'Kies de achterwacht of de AIOS.';

export async function GET(req: NextRequest): Promise<NextResponse> {
  try {
    const auth = getAuthContextFromRequest(req);
    if (!requirePlannerAccess(auth)) return unauthorizedResponse();
    const dienst = req.nextUrl.searchParams.get('dienst') ?? auth!.dienst ?? 'ACHTERWACHT';
    if (!isDienst(dienst)) return badRequest('INVALID_INPUT', KIES);
    const andere = eigenDienstDenial(auth!, dienst);
    if (andere) return andere;
    return NextResponse.json({ success: true, data: { dienst, met_namen: metNamen(dienst), beheerder: requireAdminAccess(auth), roosterbureau: roosterbureauAdres(dienst), mensen: personen(dienst) } });
  } catch (error) {
    return internalErrorResponse('planner-namen', error);
  }
}

export async function POST(req: NextRequest): Promise<NextResponse> {
  try {
    const auth = getAuthContextFromRequest(req);
    if (!requirePlannerAccess(auth)) return unauthorizedResponse();
    const body = await parseJsonBody<Record<string, unknown>>(req);
    if (!isDienst(body.dienst)) return badRequest('INVALID_INPUT', KIES);
    const andere = eigenDienstDenial(auth!, body.dienst);
    if (andere) return andere;
    const uit = zetOm(body.dienst, body.lijst, auth!.userId);
    if (!uit.ok) return NextResponse.json({ success: false, error: { code: uit.code, message: uit.melding } }, { status: uit.status });
    // Swap mails that waited for the names go out now, not at the next hourly run. Not awaited: that may take a while.
    void (body.dienst === 'AIOS' ? flushAiosMailWachtrij() : flushMailQueue());
    return NextResponse.json({ success: true, data: { aantal: uit.aantal } });
  } catch (error) {
    return internalErrorResponse('planner-namen-omzetten', error);
  }
}

export async function PUT(req: NextRequest): Promise<NextResponse> {
  try {
    const auth = getAuthContextFromRequest(req);
    if (!requirePlannerAccess(auth)) return unauthorizedResponse();
    const body = await parseJsonBody<Record<string, unknown>>(req);
    if (!isDienst(body.dienst) || typeof body.person_id !== 'string') return badRequest('INVALID_INPUT', KIES);
    const andere = eigenDienstDenial(auth!, body.dienst);
    if (andere) return andere;
    const uit = bewaarPersoon(body.dienst, body.person_id, { voornaam: body.voornaam, achternaam: body.achternaam, email: body.email }, auth!.userId);
    if (!uit.ok) return NextResponse.json({ success: false, error: { code: uit.code, message: uit.melding } }, { status: uit.status });
    return NextResponse.json({ success: true, data: uit.persoon });
  } catch (error) {
    return internalErrorResponse('planner-namen-opslaan', error);
  }
}

export async function DELETE(req: NextRequest): Promise<NextResponse> {
  try {
    const auth = getAuthContextFromRequest(req);
    if (!requirePlannerAccess(auth)) return unauthorizedResponse();
    const body = await parseJsonBody<Record<string, unknown>>(req);
    if (!isDienst(body.dienst) || typeof body.person_id !== 'string') return badRequest('INVALID_INPUT', KIES);
    const andere = eigenDienstDenial(auth!, body.dienst);
    if (andere) return andere;
    const uit = wisPersoon(body.dienst, body.person_id, auth!.userId);
    if (!uit.ok) return NextResponse.json({ success: false, error: { code: uit.code, message: uit.melding } }, { status: uit.status });
    return NextResponse.json({ success: true, data: uit.persoon });
  } catch (error) {
    return internalErrorResponse('planner-namen-wissen', error);
  }
}
