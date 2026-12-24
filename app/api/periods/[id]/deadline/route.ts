/**
 * PATCH /api/periods/[id]/deadline - Adjust an open period's deadline
 *
 * The only place a planner can still move the deadline after opening a
 * period - there's no such control at creation-or-later otherwise. Every
 * participant-facing route that touches preferences (slot toggles,
 * part-time patterns, submission) checks this same column live via
 * lib/periodInputGate.ts, so a change here takes effect for them
 * immediately - there's no separate "old deadline" to fall out of sync
 * with, because nothing ever copies the value anywhere else.
 */

import { isDeadlineText } from '@/lib/periodInputGate';
import { NextRequest, NextResponse } from 'next/server';
import { db } from '@/db/client';
import { getAuthContextFromRequest, requirePlannerAccess } from '@/lib/auth-context';
import { periodDienstDenial } from '@/lib/dienstAccess';
import { aiosNotYetDenial } from '@/lib/aiosPeriod';
import { trashedPeriodDenial } from '@/lib/periodTrash';
import { unauthorizedResponse, internalErrorResponse, parseJsonBody } from '@/lib/api-errors';
import { writeAuditLog } from '@/lib/auditLog';
import { parseISO } from '@/lib/holidays';
import { haalVerlofIn } from '@/lib/verlofNaSluiten';
import { mailNieuweDeadline } from '@/lib/deadlineMail';
import { rememberBaseUrl } from '@/lib/periodInvitations';
import { resolveBaseUrl } from '@/lib/baseUrl';
import type { RosterMailResult } from '@/lib/publication';
import type { ApiSuccessResponse, ApiErrorResponse } from '@/types';
import { periodStatusLabel } from '@/lib/statusLabels';

interface UpdateDeadlineRequest {
  deadline: string;
  rowVersion?: number;
}

export async function PATCH(req: NextRequest, props: { params: Promise<{ id: string }> }): Promise<NextResponse> {
  const params = await props.params;
  try {
    const auth = getAuthContextFromRequest(req);
    if (!requirePlannerAccess(auth)) {
      return unauthorizedResponse();
    }
    const otherDienst = periodDienstDenial(auth, params.id);
    if (otherDienst) return otherDienst;
    // The achterwacht's step; the AIOS's comes later (lib/aiosPeriod.ts).
    const aiosNotYet = aiosNotYetDenial(params.id);
    if (aiosNotYet) return aiosNotYet;
    // Nothing changes in the prullenbak (lib/periodTrash.ts).
    const inTrash = trashedPeriodDenial(params.id);
    if (inTrash) return inTrash;

    const { id } = params;
    const body = (await parseJsonBody(req)) as UpdateDeadlineRequest;

    if (!body.deadline) {
      const response: ApiErrorResponse = {
        success: false,
        error: { code: 'MISSING_DEADLINE', message: 'Deadline is verplicht' },
      };
      return NextResponse.json(response, { status: 400 });
    }

    const period = db
      .prepare('SELECT id, status, start_datum, deadline, row_version FROM dienstrooster_schedule_period WHERE id = ?')
      .get(id) as { id: string; status: string; start_datum: string; deadline: string; row_version: number } | undefined;

    if (!period) {
      const response: ApiErrorResponse = {
        success: false,
        error: { code: 'PERIOD_NOT_FOUND', message: 'Periode niet gevonden' },
      };
      return NextResponse.json(response, { status: 404 });
    }

    // Only meaningful while the period is still collecting input - once
    // it's closed (or beyond), the deadline that mattered has already had
    // its effect, and moving it wouldn't reopen anything (see
    // lib/periodInputGate.ts, which gates on status too, not just the
    // deadline).
    if (period.status !== 'OPEN') {
      const response: ApiErrorResponse = {
        success: false,
        error: {
          code: 'INVALID_STATUS',
          message: `Deadline kan niet aangepast worden in status "${periodStatusLabel(period.status)}"`,
        },
      };
      return NextResponse.json(response, { status: 400 });
    }

    const deadline = new Date(body.deadline);
    if (!isDeadlineText(body.deadline) || isNaN(deadline.getTime())) {
      const response: ApiErrorResponse = {
        success: false,
        error: { code: 'INVALID_DEADLINE', message: 'Ongeldige deadline' },
      };
      return NextResponse.json(response, { status: 400 });
    }

    // Same two rules the wizard already enforces when the deadline is
    // first set, so a planner can't back themselves into the exact
    // confusing states those checks exist to prevent.
    if (deadline < new Date()) {
      const response: ApiErrorResponse = {
        success: false,
        error: { code: 'INVALID_DEADLINE', message: 'Deadline mag niet in het verleden liggen' },
      };
      return NextResponse.json(response, { status: 400 });
    }

    // parseISO gives local midnight; `new Date(period.start_datum)` gave
    // UTC midnight, i.e. 01:00/02:00 that same morning in Europe/Amsterdam,
    // so a deadline in the first hour of the period's own start day slipped
    // through this check.
    if (deadline >= parseISO(period.start_datum)) {
      const response: ApiErrorResponse = {
        success: false,
        error: { code: 'INVALID_DEADLINE', message: 'Deadline moet vóór de startdatum liggen' },
      };
      return NextResponse.json(response, { status: 400 });
    }

    // Optimistic locking, same as ruleset/route.ts - without this, two
    // planners editing the deadline and the ruleset concurrently got
    // inconsistent conflict protection depending on which route they hit.
    if (body.rowVersion !== undefined && body.rowVersion !== period.row_version) {
      const response: ApiErrorResponse = {
        success: false,
        error: {
          code: 'ROW_VERSION_CONFLICT',
          message: 'Deze periode is intussen door iemand anders aangepast. Laad de pagina opnieuw en probeer het nog eens.',
        },
      };
      return NextResponse.json(response, { status: 409 });
    }

    let sql = 'UPDATE dienstrooster_schedule_period SET deadline = ?, row_version = row_version + 1 WHERE id = ?';
    const sqlParams: unknown[] = [body.deadline, id];
    // Folding rowVersion into the UPDATE's own WHERE clause (rather than
    // only comparing it above) closes the race window between that check
    // and this write - see ruleset/route.ts for the same reasoning.
    if (body.rowVersion !== undefined) {
      sql += ' AND row_version = ?';
      sqlParams.push(body.rowVersion);
    }

    const info = db.transaction(() => {
      const gezet = db.prepare(sql).run(...sqlParams);
      // Past its deadline a period takes no leave or part-time days either: with a new one it catches up (2.27.0).
      if (gezet.changes > 0) haalVerlofIn(id);
      return gezet;
    })();

    if (info.changes === 0) {
      // Distinguish "the row was deleted in the meantime" from a genuine
      // version conflict - see ruleset/route.ts for the same reasoning.
      const stillExists = db.prepare('SELECT 1 FROM dienstrooster_schedule_period WHERE id = ?').get(id);
      if (!stillExists) {
        const response: ApiErrorResponse = {
          success: false,
          error: { code: 'PERIOD_NOT_FOUND', message: 'Periode niet gevonden' },
        };
        return NextResponse.json(response, { status: 404 });
      }

      const response: ApiErrorResponse = {
        success: false,
        error: {
          code: 'ROW_VERSION_CONFLICT',
          message: 'Deze periode is intussen door iemand anders aangepast. Laad de pagina opnieuw en probeer het nog eens.',
        },
      };
      return NextResponse.json(response, { status: 409 });
    }

    writeAuditLog({
      actorId: auth!.userId,
      entiteit: 'period',
      entiteitId: id,
      actie: 'UPDATE',
      oud: { deadline: period.deadline },
      nieuw: { wijziging: 'deadline gewijzigd', deadline: body.deadline },
    });

    // Everyone who was invited read the old date (2.32.0). After the change: a failed mail does not undo it.
    const baseUrl = resolveBaseUrl(req);
    const mail = await mailNieuweDeadline(id, period.deadline, baseUrl);
    if (mail?.verstuurd) rememberBaseUrl(id, baseUrl);

    // Re-read rather than compute (period.row_version + 1) - when
    // rowVersion was omitted, the UPDATE has no version guard, so the
    // pre-fetch value could already be stale by the time this responds.
    const freshRowVersion = (
      db.prepare('SELECT row_version FROM dienstrooster_schedule_period WHERE id = ?').get(id) as { row_version: number }
    ).row_version;

    const response: ApiSuccessResponse<{ deadline: string; row_version: number; mail: RosterMailResult | null }> = {
      success: true,
      data: { deadline: body.deadline, row_version: freshRowVersion, mail },
    };
    return NextResponse.json(response);
  } catch (error) {
    return internalErrorResponse('period-deadline-update', error);
  }
}
