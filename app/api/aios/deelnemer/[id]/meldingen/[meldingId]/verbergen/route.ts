/**
 * POST /api/aios/deelnemer/[id]/meldingen/[meldingId]/verbergen - hides one of an AIOS's Meldingen (the row stays, as with the achterwacht's dismiss).
 * Idempotent. A copy of the achterwacht's notifications route (2.18.0).
 */

import { NextRequest, NextResponse } from 'next/server';
import { db } from '@/db/client';
import { getAuthContextFromRequest, personAccessDenial } from '@/lib/auth-context';
import { geenAiosDenial } from '@/lib/aiosToegang';
import { internalErrorResponse } from '@/lib/api-errors';

export async function POST(req: NextRequest, props: { params: Promise<{ id: string; meldingId: string }> }): Promise<NextResponse> {
  const { id, meldingId } = await props.params;
  try {
    const auth = getAuthContextFromRequest(req);
    const denied = personAccessDenial(auth, id) ?? geenAiosDenial(id);
    if (denied) return denied;
    const r = db.prepare('UPDATE dienstrooster_notification SET gesloten_op = COALESCE(gesloten_op, ?) WHERE id = ? AND person_id = ?').run(new Date().toISOString(), meldingId, id);
    if (r.changes === 0) {
      return NextResponse.json({ success: false, error: { code: 'NOT_FOUND', message: 'Melding niet gevonden' } }, { status: 404 });
    }
    return NextResponse.json({ success: true, data: { id: meldingId } });
  } catch (error) {
    return internalErrorResponse('aios-melding-verbergen', error);
  }
}
