/**
 * POST /api/periods/[id]/reset-roster - remove the generated roster
 *
 * From GEGENEREERD back to GESLOTEN: the solver's shifts go and the period
 * is ready to be generated afresh, with the preferences still closed ("Terug
 * naar open" is the way to reopen those). Since 2.19.0 the roster goes back
 * to the vooraf-afspraken (lib/voorafAfspraken.ts): what was filled in by
 * hand before generation stays as it was agreed, what was filled in or
 * changed after it goes. A period generated before 2.19.0 keeps every
 * hand row. With `ook_handmatig: true` everything goes, the afspraken too,
 * for a clean start. The pending undo goes
 * either way, as it may point at a row that is gone.
 *
 * Not from GEPUBLICEERD: participants have seen that roster, so it is
 * withdrawn first (unpublish), which tells them. Not while a generation
 * runs: it would write its roster over the reset.
 */

import { NextRequest, NextResponse } from 'next/server';
import { wisBevrorenFactoren } from '@/lib/deelnamefactor';
import { rekenAfNaRoosterWeg } from '@/lib/overnameBoeking';
import { db } from '@/db/client';
import { getAuthContextFromRequest, requirePlannerAccess } from '@/lib/auth-context';
import { periodDienstDenial } from '@/lib/dienstAccess';
import { aiosNotYetDenial } from '@/lib/aiosPeriod';
import { trashedPeriodDenial } from '@/lib/periodTrash';
import { unauthorizedResponse, internalErrorResponse, parseJsonBody } from '@/lib/api-errors';
import { badRequest } from '@/lib/requestFields';
import { herstelNaarVooraf, vergeetVooraf } from '@/lib/voorafAfspraken';
import { clearPendingUndo } from '@/lib/pendingUndo';
import { hasRunningJobForPeriod } from '@/lib/rosterGenerationJobs';
import { writeAuditLog } from '@/lib/auditLog';
import type { ApiErrorResponse, ApiSuccessResponse } from '@/types';

function conflict(code: string, message: string): NextResponse {
  const response: ApiErrorResponse = { success: false, error: { code, message } };
  return NextResponse.json(response, { status: 409 });
}

export async function POST(req: NextRequest, props: { params: Promise<{ id: string }> }): Promise<NextResponse> {
  const { id } = await props.params;
  try {
    const auth = getAuthContextFromRequest(req);
    if (!requirePlannerAccess(auth)) return unauthorizedResponse();
    const otherDienst = periodDienstDenial(auth, id);
    if (otherDienst) return otherDienst;
    // The achterwacht's step; the AIOS's comes later (lib/aiosPeriod.ts).
    const aiosNotYet = aiosNotYetDenial(id);
    if (aiosNotYet) return aiosNotYet;
    // Nothing changes in the prullenbak (lib/periodTrash.ts).
    const inTrash = trashedPeriodDenial(id);
    if (inTrash) return inTrash;

    const body = await parseJsonBody(req);
    const ookHandmatig = body.ook_handmatig ?? false;
    if (typeof ookHandmatig !== 'boolean') {
      return badRequest('INVALID_INPUT', 'Kies of ook de handmatig ingevulde diensten weg moeten');
    }

    const period = db
      .prepare('SELECT status FROM dienstrooster_schedule_period WHERE id = ? AND verwijderd_op IS NULL')
      .get(id) as { status: string } | undefined;
    if (!period) {
      const response: ApiErrorResponse = {
        success: false,
        error: { code: 'PERIOD_NOT_FOUND', message: 'Periode niet gevonden' },
      };
      return NextResponse.json(response, { status: 404 });
    }
    if (period.status === 'GEPUBLICEERD') {
      return conflict('INVALID_STATUS', 'Trek eerst de publicatie in. Daarna kun je het rooster verwijderen.');
    }
    if (period.status !== 'GEGENEREERD') {
      return conflict('INVALID_STATUS', 'Er is geen gegenereerd rooster om te verwijderen.');
    }
    if (hasRunningJobForPeriod(id)) {
      return conflict('GENERATION_RUNNING', 'Er loopt nog een roostergeneratie. Wacht tot die klaar is of annuleer hem eerst.');
    }

    const result = db.transaction(() => {
      const { n: solver } = db
        .prepare(`SELECT COUNT(*) AS n FROM dienstrooster_assignment WHERE schedule_version_id = ? AND bron = 'SOLVER'`)
        .get(id) as { n: number };
      let handmatig = 0;
      if (ookHandmatig) {
        // A clean start: the vooraf-afspraken go as well.
        handmatig = db.prepare('DELETE FROM dienstrooster_assignment WHERE schedule_version_id = ?').run(id).changes - solver;
        vergeetVooraf(id);
      } else {
        // Back to the vooraf-afspraken: what was filled in or changed after generation goes (2.19.0).
        handmatig = herstelNaarVooraf(id).weg - solver;
      }
      clearPendingUndo(id);
      // The factors held with the roster go with it (lib/deelnamefactor.ts).
      wisBevrorenFactoren(id);
      db.prepare(
        `UPDATE dienstrooster_schedule_period SET status = 'GESLOTEN', row_version = row_version + 1 WHERE id = ?`
      ).run(id);
      // The agreements about its diensten go too, and those of earlier periods can change again.
      rekenAfNaRoosterWeg(id);
      writeAuditLog({
        actorId: auth!.userId,
        entiteit: 'schedule_period',
        entiteitId: id,
        actie: 'DELETE',
        oud: { status: 'GEGENEREERD' },
        nieuw: { status: 'GESLOTEN', wijziging: 'rooster verwijderd', solver_diensten_verwijderd: solver, handmatige_diensten_verwijderd: handmatig },
      });
      return { solver, handmatig };
    })();

    const response: ApiSuccessResponse<{ status: string; verwijderd: number; handmatig_verwijderd: number }> = {
      success: true,
      data: { status: 'GESLOTEN', verwijderd: result.solver + result.handmatig, handmatig_verwijderd: result.handmatig },
    };
    return NextResponse.json(response);
  } catch (error) {
    return internalErrorResponse('reset-roster', error);
  }
}
