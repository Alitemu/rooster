/**
 * POST /api/planner/period/[id]/roosterbureau-mail
 *
 * Sends the definitieve roster to the roosterbureau once more, as Excel (2.10.0, lib/publication.ts
 * sendRoosterbureauMail): after a correction by hand, when the mail of "Definitief maken" failed, or for a
 * roster made definitief before 2.10.0. Only to the roosterbureau: nobody taking part is mailed. Only a
 * definitief roster: a voorlopig one goes nowhere outside the app. One send at a time per period
 * (lib/inFlight.ts).
 */

import { NextRequest, NextResponse } from 'next/server';
import { db } from '@/db/client';
import { getAuthContextFromRequest, requirePlannerAccess } from '@/lib/auth-context';
import { periodDienstDenial } from '@/lib/dienstAccess';
import { aiosNotYetDenial } from '@/lib/aiosPeriod';
import { trashedPeriodDenial } from '@/lib/periodTrash';
import { unauthorizedResponse, internalErrorResponse } from '@/lib/api-errors';
import { sendRoosterbureauMail } from '@/lib/publication';
import { claimVerzending, VERZENDING_BEZIG } from '@/lib/inFlight';
import { writeAuditLog } from '@/lib/auditLog';

function fail(status: number, code: string, message: string): NextResponse {
  return NextResponse.json({ success: false, error: { code, message } }, { status });
}

export async function POST(request: NextRequest, props: { params: Promise<{ id: string }> }) {
  const { id: periodId } = await props.params;
  let release: (() => void) | null = null;
  try {
    const auth = getAuthContextFromRequest(request);
    if (!requirePlannerAccess(auth)) return unauthorizedResponse();
    const otherDienst = periodDienstDenial(auth, periodId);
    if (otherDienst) return otherDienst;
    // The achterwacht's step; the AIOS has its own (lib/aiosPublicatie.ts).
    const aiosNotYet = aiosNotYetDenial(periodId);
    if (aiosNotYet) return aiosNotYet;
    // Nothing goes out from the prullenbak (lib/periodTrash.ts).
    const inTrash = trashedPeriodDenial(periodId);
    if (inTrash) return inTrash;

    const period = db.prepare('SELECT * FROM dienstrooster_schedule_period WHERE id = ?').get(periodId) as any;
    if (!period) return fail(404, 'NOT_FOUND', 'Periode niet gevonden');
    if (period.status !== 'GEPUBLICEERD' || !period.definitief_op) {
      return fail(409, 'NOT_FINAL', 'Het roosterbureau krijgt alleen een definitief rooster. Maak het rooster eerst definitief.');
    }

    // One send at a time (lib/inFlight.ts): taken before the first await.
    release = claimVerzending(`roosterbureau-mail:${periodId}`);
    if (!release) return fail(409, 'BEZIG', VERZENDING_BEZIG);

    const roosterbureau = await sendRoosterbureauMail(period);

    writeAuditLog({
      actorId: auth!.userId,
      entiteit: 'schedule_period',
      entiteitId: periodId,
      actie: 'UPDATE',
      nieuw: { wijziging: 'rooster naar het roosterbureau verstuurd', verstuurd: roosterbureau.verstuurd },
    });

    return NextResponse.json({ success: true, data: { roosterbureau } });
  } catch (error) {
    return internalErrorResponse('roosterbureau-mail', error);
  } finally {
    release?.();
  }
}
