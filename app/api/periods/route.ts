/**
 * Period Management API Routes
 *
 * GET  /api/periods                - List all periods
 * GET  /api/periods/[id]           - Get period details (routed separately)
 */

import { getActivePeriods } from '@/lib/activePeriod';
import { NextRequest, NextResponse } from 'next/server';
import { db } from '@/db/client';
import { getAuthContextFromRequest, requirePlannerAccess } from '@/lib/auth-context';
import { visibleDienst } from '@/lib/dienstAccess';
import { unauthorizedResponse, internalErrorResponse } from '@/lib/api-errors';
import { purgeExpiredPeriods } from '@/lib/periodTrash';
import { localIsoDate } from '@/lib/localDate';
import type { ApiSuccessResponse } from '@/types';

interface PeriodSummary {
  id: string;
  naam: string;
  start_datum: string;
  eind_datum: string;
  deadline: string;
  status: string;
  pool_id: string;
  /** Whether the invitations went out, for the next step on the start page (2.13.0); the AIOS's from its own table. */
  uitgenodigd_op: string | null;
  /**
   * A published roster's diensten without anyone (2.27.0): all of them while it is voorlopig, since one stops it
   * from becoming definitief, and from today on once it is. 0 for every other status.
   */
  lege_diensten: number;
  /** 2.103.0: from today on, on the name of somebody who does not take part that day. */
  diensten_na_vertrek: number;
}

/**
 * GET /api/periods - List all periods
 *
 * Returns array of periods with essential details
 */
export async function GET(req: NextRequest): Promise<NextResponse> {
  try {
    const auth = getAuthContextFromRequest(req);
    if (!requirePlannerAccess(auth)) {
      return unauthorizedResponse();
    }

    // Lazy sweep: there's no scheduler service in this deployment, so a
    // period past its 30-day trash retention gets purged the next time
    // anyone loads the periods list, rather than on a fixed schedule.
    purgeExpiredPeriods(auth!.userId, visibleDienst(auth!));

    // Every non-deleted period of the planner's own dienst (a beheerder:
    // every dienst, lib/dienstAccess.ts), newest first.
    const dienst = visibleDienst(auth!);
    const stmt = db.prepare(`
      SELECT
        sp.id,
        sp.naam,
        sp.start_datum,
        sp.eind_datum,
        sp.deadline,
        sp.status,
        sp.pool_id,
        sp.definitief_op,
        CASE WHEN pl.type = 'AIOS' THEN ap.uitgenodigd_op ELSE sp.uitgenodigd_op END AS uitgenodigd_op,
        CASE WHEN sp.status = 'GEPUBLICEERD' THEN (
          SELECT COUNT(*) FROM dienstrooster_shift_slot sl
          JOIN dienstrooster_shift_type st ON st.id = sl.shift_type_id
          WHERE sl.period_id = sp.id
            AND (pl.type != 'AIOS' OR st.code IS NOT NULL)
            AND (sp.definitief_op IS NULL OR sl.datum >= ?)
            AND NOT EXISTS (SELECT 1 FROM dienstrooster_assignment a WHERE a.schedule_version_id = sp.id AND a.slot_id = sl.id)
        ) ELSE 0 END AS lege_diensten,
        CASE WHEN sp.status IN ('GEGENEREERD', 'GEPUBLICEERD') THEN (
          SELECT COUNT(*) FROM dienstrooster_assignment a
          JOIN dienstrooster_shift_slot sl ON sl.id = a.slot_id
          WHERE a.schedule_version_id = sp.id AND sl.datum >= ?
            AND NOT EXISTS (
              SELECT 1 FROM dienstrooster_pool_membership pm
              WHERE pm.pool_id = sp.pool_id AND pm.person_id = a.person_id AND pm.geldig_vanaf <= sl.datum AND pm.geldig_tot >= sl.datum)
        ) ELSE 0 END AS diensten_na_vertrek,
        -- The list links an AIOS period to its own page (lib/aiosPeriod.ts),
        -- also when its pool is switched off and so missing from the pools.
        pl.type AS pool_type
      FROM dienstrooster_schedule_period sp
      JOIN dienstrooster_pool pl ON pl.id = sp.pool_id
      LEFT JOIN dienstrooster_aios_periode ap ON ap.period_id = sp.id
      WHERE sp.verwijderd_op IS NULL AND (? IS NULL OR pl.type = ?)
      ORDER BY sp.start_datum DESC
      LIMIT 100
    `);

    const rows = stmt.all(localIsoDate(), localIsoDate(), dienst, dienst) as Array<{
      id: string;
      naam: string;
      start_datum: string;
      eind_datum: string;
      deadline: string;
      status: string;
      pool_id: string;
      definitief_op: string | null;
      uitgenodigd_op: string | null;
      lege_diensten: number;
      diensten_na_vertrek: number;
      pool_type: string;
    }>;

    // Each pool's active period (lib/activePeriod.ts) is marked on the list.
    const activeIds = new Set(getActivePeriods().map((p) => p.id));
    const response: ApiSuccessResponse<Array<PeriodSummary & { actief: boolean }>> = {
      success: true,
      data: rows.map((row) => ({ ...row, actief: activeIds.has(row.id) })),
    };

    return NextResponse.json(response);
  } catch (error) {
    return internalErrorResponse('periods-list', error);
  }
}
