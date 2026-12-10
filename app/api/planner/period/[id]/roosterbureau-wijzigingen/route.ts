/**
 * GET  /api/planner/period/[id]/roosterbureau-wijzigingen
 * POST /api/planner/period/[id]/roosterbureau-wijzigingen { slot_ids }
 *
 * What the roosterbureau does not have yet of a definitief roster, and sending only that (2.12.0,
 * lib/roosterbureauStand.ts): after a change by hand the period page shows the changes in a pop-up with
 * Versturen and Later, and keeps naming them until they went out. POST sends the changes the planner saw
 * (`slot_ids`) that still differ. One send to the roosterbureau at a time per period, shared with the
 * whole roster (roosterbureau-mail, lib/inFlight.ts).
 */

import { NextRequest, NextResponse } from 'next/server';
import { db } from '@/db/client';
import { getAuthContextFromRequest, requirePlannerAccess } from '@/lib/auth-context';
import { periodDienstDenial } from '@/lib/dienstAccess';
import { aiosNotYetDenial } from '@/lib/aiosPeriod';
import { trashedPeriodDenial } from '@/lib/periodTrash';
import { unauthorizedResponse, internalErrorResponse, parseJsonBody } from '@/lib/api-errors';
import { roosterbureauStand, sendRoosterbureauWijzigingen } from '@/lib/roosterbureauStand';
import { DIENST } from '@/lib/roosterTekst';
import { verzendlijstMailConfigured } from '@/lib/verzendlijstMail';
import { claimVerzending, VERZENDING_BEZIG } from '@/lib/inFlight';
import { writeAuditLog } from '@/lib/auditLog';

function fail(status: number, code: string, message: string): NextResponse {
  return NextResponse.json({ success: false, error: { code, message } }, { status });
}

export async function GET(request: NextRequest, props: { params: Promise<{ id: string }> }) {
  const { id: periodId } = await props.params;
  try {
    const auth = getAuthContextFromRequest(request);
    if (!requirePlannerAccess(auth)) return unauthorizedResponse();
    const andereDienst = periodDienstDenial(auth, periodId);
    if (andereDienst) return andereDienst;
    const aiosNotYet = aiosNotYetDenial(periodId);
    if (aiosNotYet) return aiosNotYet;
    if (!db.prepare('SELECT 1 FROM dienstrooster_schedule_period WHERE id = ?').get(periodId)) return fail(404, 'NOT_FOUND', 'Periode niet gevonden');
    const stand = roosterbureauStand(periodId);
    return NextResponse.json({
      success: true,
      data: {
        definitief: stand.definitief,
        bekend: stand.bekend,
        verstuurd_op: stand.verstuurd_op,
        mail_ingesteld: verzendlijstMailConfigured(),
        wijzigingen: stand.wijzigingen.map((w) => ({
          slot_id: w.slot_id,
          datum: w.datum,
          dienst: DIENST[w.teller] ?? w.teller.toLowerCase(),
          feestdag_naam: w.feestdag_naam,
          was: w.was,
          nu: w.nu,
        })),
      },
    });
  } catch (error) {
    return internalErrorResponse('roosterbureau-wijzigingen', error);
  }
}

export async function POST(request: NextRequest, props: { params: Promise<{ id: string }> }) {
  const { id: periodId } = await props.params;
  let release: (() => void) | null = null;
  try {
    const auth = getAuthContextFromRequest(request);
    if (!requirePlannerAccess(auth)) return unauthorizedResponse();
    const andereDienst = periodDienstDenial(auth, periodId);
    if (andereDienst) return andereDienst;
    const aiosNotYet = aiosNotYetDenial(periodId);
    if (aiosNotYet) return aiosNotYet;
    const weg = trashedPeriodDenial(periodId);
    if (weg) return weg;
    const body = await parseJsonBody<{ slot_ids: unknown }>(request);
    const slotIds = body.slot_ids;
    if (!Array.isArray(slotIds) || slotIds.length === 0 || slotIds.length > 5000 || !slotIds.every((x) => typeof x === 'string')) {
      return fail(400, 'VALIDATION_ERROR', 'Kies de wijzigingen die naar het roosterbureau gaan.');
    }

    const period = db.prepare('SELECT id, naam, status, definitief_op FROM dienstrooster_schedule_period WHERE id = ?').get(periodId) as
      | { id: string; naam: string; status: string; definitief_op: string | null }
      | undefined;
    if (!period) return fail(404, 'NOT_FOUND', 'Periode niet gevonden');
    if (period.status !== 'GEPUBLICEERD' || !period.definitief_op) {
      return fail(409, 'NOT_FINAL', 'Het roosterbureau krijgt alleen wijzigingen in een definitief rooster.');
    }

    // Shared with the whole roster: two mails to the roosterbureau never cross.
    release = claimVerzending(`roosterbureau-mail:${periodId}`);
    if (!release) return fail(409, 'BEZIG', VERZENDING_BEZIG);

    const roosterbureau = await sendRoosterbureauWijzigingen(period, slotIds as string[]);

    writeAuditLog({
      actorId: auth!.userId,
      entiteit: 'schedule_period',
      entiteitId: periodId,
      actie: 'UPDATE',
      nieuw: {
        wijziging: 'wijzigingen naar het roosterbureau verstuurd',
        verstuurd: roosterbureau.verstuurd,
        aantal: roosterbureau.verstuurd ? roosterbureau.aantal : 0,
      },
    });

    return NextResponse.json({ success: true, data: { roosterbureau } });
  } catch (error) {
    return internalErrorResponse('roosterbureau-wijzigingen', error);
  } finally {
    release?.();
  }
}
