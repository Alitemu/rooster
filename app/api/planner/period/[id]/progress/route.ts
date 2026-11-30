/**
 * Period Progress Route
 *
 * GET /api/planner/period/[id]/progress - Per-person submission status
 */

import { NextRequest, NextResponse } from 'next/server';
import { db } from '@/db/client';
import { getAuthContextFromRequest, requirePlannerAccess } from '@/lib/auth-context';
import { periodDienstDenial } from '@/lib/dienstAccess';
import { unauthorizedResponse, internalErrorResponse } from '@/lib/api-errors';
import { lastRemindedAt } from '@/lib/autoReminders';
import { loadPeriodProgress, type PeriodProgressRow } from '@/lib/periodProgress';
import { computeMemberTargets } from '@/lib/rosterBands';
import { isAiosPeriod } from '@/lib/aiosPeriod';
import { streefbereikRij, type StreefbereikRij } from '@/lib/streefbereikPerPersoon';
import { nietInDienstRanges, type NietInDienstRange } from '@/lib/nietInDienst';
import type { ApiSuccessResponse } from '@/types';

interface PersonProgress extends PeriodProgressRow {
  // When they last got a reminder for this period, automatic or by hand.
  laatste_herinnering_op: string | null;
  // What this person should get, saldo included (2.2.0, lib/streefbereikPerPersoon.ts). The achterwacht's.
  streefbereik: StreefbereikRij | null;
  // The days they said they are not in service in this period (2.9.0): shown, and the planner can remove them.
  niet_in_dienst: Array<Omit<NietInDienstRange, 'person_id'>>;
}

export async function GET(_req: NextRequest, props: { params: Promise<{ id: string }> }): Promise<NextResponse> {
  const params = await props.params;
  try {
    const auth = getAuthContextFromRequest(_req);
    if (!requirePlannerAccess(auth)) {
      return unauthorizedResponse();
    }
    const otherDienst = periodDienstDenial(auth, params.id);
    if (otherDienst) return otherDienst;

    const periodId = params.id;

    // Every query below joins on the period, so an unknown id returned an
    // empty list with success:true - which on a stale link to a purged
    // period reads as "nobody is in this pool any more" rather than "this
    // period is gone". Same 404 the other planner views give.
    if (!db.prepare('SELECT 1 FROM dienstrooster_schedule_period WHERE id = ?').get(periodId)) {
      return NextResponse.json(
        { success: false, error: { code: 'PERIOD_NOT_FOUND', message: 'Periode niet gevonden' } },
        { status: 404 }
      );
    }

    const laatste = lastRemindedAt(periodId);
    const targets = isAiosPeriod(periodId) ? null : computeMemberTargets(periodId);
    const rijen = loadPeriodProgress(periodId);
    const periode = db.prepare('SELECT start_datum, eind_datum FROM dienstrooster_schedule_period WHERE id = ?').get(periodId) as {
      start_datum: string;
      eind_datum: string;
    };
    const nid = isAiosPeriod(periodId) ? [] : nietInDienstRanges(rijen.map((p) => p.person_id), periode.start_datum, periode.eind_datum);
    const progress: PersonProgress[] = rijen.map((p) => {
      const target = targets?.get(p.person_id);
      return {
        ...p,
        laatste_herinnering_op: laatste.get(p.person_id) ?? null,
        streefbereik: target ? streefbereikRij(target) : null,
        niet_in_dienst: nid.filter((r) => r.person_id === p.person_id).map(({ id, van_datum, tot_datum }) => ({ id, van_datum, tot_datum })),
      };
    });

    const response: ApiSuccessResponse<PersonProgress[]> = {
      success: true,
      data: progress,
    };

    return NextResponse.json(response);
  } catch (error) {
    return internalErrorResponse('planner-progress', error);
  }
}
