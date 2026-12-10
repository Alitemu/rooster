/**
 * GET  /api/aios/periode/[id]/roosterbureau-wijzigingen
 * POST /api/aios/periode/[id]/roosterbureau-wijzigingen { slot_ids }
 *
 * What the roosterbureau does not have yet of the AIOS's definitief roster, and sending only that (2.12.0,
 * lib/aiosRoosterbureauStand.ts): after a change by hand the period page shows them in a pop-up with Versturen
 * and Later, and keeps naming them until they went out. POST sends the changes the planner saw that still
 * differ. One send to the roosterbureau at a time per period, shared with the whole roster (lib/aiosInFlight.ts).
 */

import { NextRequest, NextResponse } from 'next/server';
import { getAuthContextFromRequest, requirePlannerAccess } from '@/lib/auth-context';
import { periodDienstDenial } from '@/lib/dienstAccess';
import { unauthorizedResponse, internalErrorResponse, parseJsonBody } from '@/lib/api-errors';
import { aiosFout, laadAiosPeriode } from '@/lib/aiosRoute';
import { aiosRoosterbureauStand, mailAiosRoosterbureauWijzigingen } from '@/lib/aiosRoosterbureauStand';
import { aiosIsDefinitief } from '@/lib/aiosDefinitief';
import { aiosMailIngesteld } from '@/lib/aiosMail';
import { claimAiosVerzending, AIOS_VERZENDING_BEZIG } from '@/lib/aiosInFlight';
import { writeAuditLog } from '@/lib/auditLog';

export async function GET(req: NextRequest, props: { params: Promise<{ id: string }> }): Promise<NextResponse> {
  const { id } = await props.params;
  try {
    const auth = getAuthContextFromRequest(req);
    if (!requirePlannerAccess(auth)) return unauthorizedResponse();
    const otherDienst = periodDienstDenial(auth, id);
    if (otherDienst) return otherDienst;
    const period = laadAiosPeriode(id);
    if (period instanceof NextResponse) return period;
    const stand = aiosRoosterbureauStand(period.id);
    return NextResponse.json({
      success: true,
      data: {
        definitief: stand.definitief,
        bekend: stand.bekend,
        verstuurd_op: stand.verstuurd_op,
        mail_ingesteld: aiosMailIngesteld(),
        wijzigingen: stand.wijzigingen.map((w) => ({
          slot_id: w.slot_id,
          datum: w.datum,
          dienst: w.dienst,
          feestdag_naam: w.feestdag_naam,
          was: w.was,
          nu: w.nu,
        })),
      },
    });
  } catch (error) {
    return internalErrorResponse('aios-roosterbureau-wijzigingen', error);
  }
}

export async function POST(req: NextRequest, props: { params: Promise<{ id: string }> }): Promise<NextResponse> {
  const { id } = await props.params;
  let release: (() => void) | null = null;
  try {
    const auth = getAuthContextFromRequest(req);
    if (!requirePlannerAccess(auth)) return unauthorizedResponse();
    const otherDienst = periodDienstDenial(auth, id);
    if (otherDienst) return otherDienst;
    const period = laadAiosPeriode(id);
    if (period instanceof NextResponse) return period;
    const body = await parseJsonBody<{ slot_ids: unknown }>(req);
    const slotIds = body.slot_ids;
    if (!Array.isArray(slotIds) || slotIds.length === 0 || slotIds.length > 5000 || !slotIds.every((x) => typeof x === 'string')) {
      return aiosFout(400, 'VALIDATION_ERROR', 'Kies de wijzigingen die naar het roosterbureau gaan.');
    }
    if (!aiosIsDefinitief(period.id)) return aiosFout(409, 'NOT_FINAL', 'Het roosterbureau krijgt alleen wijzigingen in een definitief rooster.');
    // Shared with the whole roster: two mails to the roosterbureau never cross.
    release = claimAiosVerzending(`roosterbureau-mail:${period.id}`);
    if (!release) return aiosFout(409, 'BEZIG', AIOS_VERZENDING_BEZIG);
    const roosterbureau = await mailAiosRoosterbureauWijzigingen(period, slotIds as string[]);
    writeAuditLog({
      actorId: auth!.userId,
      entiteit: 'period',
      entiteitId: period.id,
      actie: 'UPDATE',
      nieuw: {
        wijziging: 'wijzigingen rooster AIOS naar het roosterbureau verstuurd',
        verstuurd: roosterbureau.verstuurd,
        aantal: roosterbureau.verstuurd ? roosterbureau.aantal : 0,
      },
    });
    return NextResponse.json({ success: true, data: { roosterbureau } });
  } catch (error) {
    return internalErrorResponse('aios-roosterbureau-wijzigingen', error);
  } finally {
    release?.();
  }
}
