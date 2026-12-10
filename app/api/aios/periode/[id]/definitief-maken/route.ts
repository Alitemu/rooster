/**
 * POST /api/aios/periode/[id]/definitief-maken { bevestigd? } - a voorlopig
 * published roster made definitief, by hand: the check again (as
 * publiceren), then every AIOS mailed their final diensten with what
 * changed for them (lib/aiosPublicatie.ts). The audit row is written there.
 * The roosterbureau gets the whole roster as Excel (2.10.0), its outcome
 * in `roosterbureau`.
 */

import { NextRequest, NextResponse } from 'next/server';
import { resolveBaseUrl } from '@/lib/baseUrl';
import { onthoudAiosBasisUrl } from '@/lib/aiosUitnodigen';
import { getAuthContextFromRequest, requirePlannerAccess } from '@/lib/auth-context';
import { periodDienstDenial } from '@/lib/dienstAccess';
import { unauthorizedResponse, internalErrorResponse, parseJsonBody } from '@/lib/api-errors';
import { laadAiosPeriode } from '@/lib/aiosRoute';
import { maakAiosDefinitief } from '@/lib/aiosPublicatie';

export async function POST(req: NextRequest, props: { params: Promise<{ id: string }> }): Promise<NextResponse> {
  const { id } = await props.params;
  try {
    const auth = getAuthContextFromRequest(req);
    if (!requirePlannerAccess(auth)) return unauthorizedResponse();
    const otherDienst = periodDienstDenial(auth, id);
    if (otherDienst) return otherDienst;
    const period = laadAiosPeriode(id);
    if (period instanceof NextResponse) return period;
    const body = await parseJsonBody<{ bevestigd: unknown }>(req);
    // The address of this request, for the links in later mails (a swap mail too): lib/aiosUitnodigen.ts.
    onthoudAiosBasisUrl(period.id, resolveBaseUrl(req));
    const uitkomst = await maakAiosDefinitief(period, body.bevestigd === true, auth!.userId);
    if (!uitkomst.ok) {
      const { status, code, message, controle } = uitkomst;
      return NextResponse.json({ success: false, error: { code, message, ...(controle ? { controle } : {}) } }, { status });
    }
    return NextResponse.json({ success: true, data: { mail: uitkomst.mail, roosterbureau: uitkomst.roosterbureau } });
  } catch (error) {
    return internalErrorResponse('aios-definitief-maken', error);
  }
}
