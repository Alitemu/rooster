/**
 * GET /api/aios/periode/[id] - an AIOS period as its page needs it: the
 * period, when the AIOS were invited, whether their mail is set up and how
 * many take part.
 */

import { NextRequest, NextResponse } from 'next/server';
import { getAuthContextFromRequest, requirePlannerAccess } from '@/lib/auth-context';
import { periodDienstDenial } from '@/lib/dienstAccess';
import { aiosDienstenNaVertrek } from '@/lib/aiosDienstenNaVertrek';
import { aiosIsDefinitief } from '@/lib/aiosDefinitief';
import { unauthorizedResponse, internalErrorResponse } from '@/lib/api-errors';
import { laadAiosPeriode } from '@/lib/aiosRoute';
import { aiosDeelnemers, aiosPeriodeStand, aiosZonderUitnodiging } from '@/lib/aiosUitnodigen';
import { aiosMailStatus } from '@/lib/aiosMail';

export async function GET(req: NextRequest, props: { params: Promise<{ id: string }> }): Promise<NextResponse> {
  const { id } = await props.params;
  try {
    const auth = getAuthContextFromRequest(req);
    if (!requirePlannerAccess(auth)) return unauthorizedResponse();
    const otherDienst = periodDienstDenial(auth, id);
    if (otherDienst) return otherDienst;
    const period = laadAiosPeriode(id);
    if (period instanceof NextResponse) return period;
    const mail = aiosMailStatus();
    return NextResponse.json({
      success: true,
      data: {
        period,
        uitgenodigd_op: aiosPeriodeStand(id).uitgenodigd_op,
        mail_ingesteld: mail.ingesteld && !mail.tegengehouden,
        aantal_deelnemers: aiosDeelnemers(period).length,
        // Added after the invitations and never invited (2.27.0).
        zonder_uitnodiging: aiosZonderUitnodiging(period).size,
        // Published as voorlopig or as definitief: the status bar says which.
        definitief: aiosIsDefinitief(id),
        // From today on, on the name of an AIOS who does not take part that day (2.103.0).
        diensten_na_vertrek: aiosDienstenNaVertrek(id),
      },
    });
  } catch (error) {
    return internalErrorResponse('aios-periode', error);
  }
}
