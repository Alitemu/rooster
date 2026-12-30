/**
 * Pools List Route
 *
 * GET /api/planner/pools - List all available pools
 */

import { NextRequest, NextResponse } from 'next/server';
import { db } from '@/db/client';
import { getAuthContextFromRequest, requirePlannerAccess } from '@/lib/auth-context';
import { visibleDienst } from '@/lib/dienstAccess';
import { unauthorizedResponse, internalErrorResponse } from '@/lib/api-errors';
import { localIsoDate } from '@/lib/localDate';
import { metNamen } from '@/lib/namen';
import { roosterbureauAdres } from '@/lib/roosterbureauAdres';
import type { ApiSuccessResponse } from '@/types';

interface Pool {
  id: string;
  naam: string;
  type: string;
  actief: boolean;
  member_count: number;
  /** The dienst of this pool works with names instead of codenamen (2.99.0, lib/namen.ts). */
  met_namen: boolean;
  /** The roosterbureau of this dienst has an address in the app (2.103.0). */
  roosterbureau_bekend: boolean;
}

export async function GET(req: NextRequest): Promise<NextResponse> {
  try {
    const auth = getAuthContextFromRequest(req);
    if (!requirePlannerAccess(auth)) {
      return unauthorizedResponse();
    }

    // Inactive pools are excluded by default - a deactivated pool
    // shouldn't be offered as a place to open a new period. Pass
    // ?include_inactive=true to see everything (e.g. an admin screen
    // managing pools themselves, not just picking one for a period).
    const includeInactive = req.nextUrl.searchParams.get('include_inactive') === 'true';

    const poolsStmt = db.prepare(`
      SELECT
        p.id,
        p.naam,
        p.type,
        p.actief,
        -- Who is in it now or will be (2.27.0): it counted every membership there ever was, so who had left
        -- stayed a member and who came back counted twice.
        COUNT(DISTINCT pe.id) as member_count
      FROM dienstrooster_pool p
      LEFT JOIN dienstrooster_pool_membership pm ON p.id = pm.pool_id AND pm.geldig_tot >= ?
      LEFT JOIN dienstrooster_person pe ON pe.id = pm.person_id AND pe.actief = 1
      WHERE (? IS NULL OR p.type = ?) ${includeInactive ? '' : 'AND p.actief = 1'}
      GROUP BY p.id
      -- Without NOCASE "AIOS" sorts before "Achterwacht", and the first pool
      -- is what the new-period form starts on.
      ORDER BY p.naam COLLATE NOCASE ASC
    `);

    // The planner's own dienst only, every dienst for a beheerder (lib/dienstAccess.ts).
    const dienst = visibleDienst(auth!);
    const pools = (poolsStmt.all(localIsoDate(), dienst, dienst) as Pool[]).map((p) => {
      const naamDienst = p.type === 'AIOS' ? 'AIOS' : 'ACHTERWACHT';
      return { ...p, met_namen: metNamen(naamDienst), roosterbureau_bekend: roosterbureauAdres(naamDienst) !== null };
    });

    const response: ApiSuccessResponse<Pool[]> = {
      success: true,
      data: pools,
    };

    return NextResponse.json(response);
  } catch (error) {
    return internalErrorResponse('planner-pools-list', error);
  }
}
