/**
 * PATCH /api/periods/[id]/ruleset - Adjust a period's frozen window/band,
 * blokkadebudget, and solver objective-weight ("Geavanceerde instellingen")
 * settings
 *
 * The ruleset is frozen onto the period as JSON when it's opened
 * (bevroren_ruleset_json), specifically so later edits to the pool's
 * default ruleset can't retroactively change an already-open period. But
 * that freeze also meant a planner regenerating the roster always got the
 * exact same window/band/budget back with no way to see or change them - a
 * regenerate with nothing adjusted just reproduces the same result, and a
 * budget that was set (or, via a since-fixed SetupWizard input bug, ended up
 * set) too restrictively for this period had no way back except editing the
 * database directly.
 *
 * This lets a planner update window/band/blockBudget/softBlockBudget, which
 * of the four optimization methods to use (objectiveMode: 'weighted' /
 * "Puntenplanner", 'lexicographic' / "Prioriteitenplanner", 'multi_start' /
 * "Herhaalplanner" - repeats 'lexicographic' with maxAttempts different
 * random seeds and keeps the best - or 'randomized' / "Gerandomiseerde
 * planner" - repeats a non-CP-SAT greedy construction instead, in either
 * randomizedVariant 'medewerker' or 'dagen', maxAttempts times, same
 * "keep the best" idea), and the weighted method's own objective weights
 * (softBlockPenalty, bandDeviationPenalty, bandDeviationMultiplier,
 * shortfallWeight, bandImbalanceWeight, preferenceRewardWeight - unused by
 * the other three methods) on the frozen ruleset itself (distributionMode
 * and anything else already stored is left alone), right before a
 * (re)generate. Only while there is no roster: OPEN and GESLOTEN. CONCEPT has
 * no frozen ruleset yet (that's set via POST .../open instead), a made roster
 * gets new settings from generate-roster itself, together with the roster they
 * make (2.27.0), and GEPUBLICEERD is frozen for good.
 */

import { NextRequest, NextResponse } from 'next/server';
import { db } from '@/db/client';
import { getAuthContextFromRequest, requirePlannerAccess } from '@/lib/auth-context';
import { periodDienstDenial } from '@/lib/dienstAccess';
import { aiosNotYetDenial } from '@/lib/aiosPeriod';
import { trashedPeriodDenial } from '@/lib/periodTrash';
import { unauthorizedResponse, internalErrorResponse, parseJsonBody } from '@/lib/api-errors';
import { writeAuditLog } from '@/lib/auditLog';
import { validateRulesetFields } from '@/lib/rulesetValidation';
import type { ApiSuccessResponse, ApiErrorResponse } from '@/types';
import { periodStatusLabel } from '@/lib/statusLabels';
import { metWijziging, type RulesetWijziging } from '@/lib/rulesetWijziging';

/** The settings with the period's row_version as the planner saw it. */
type UpdateRulesetRequest = RulesetWijziging & { rowVersion?: number };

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
    const body = (await parseJsonBody(req)) as UpdateRulesetRequest;

    const period = db
      .prepare('SELECT id, status, bevroren_ruleset_json, row_version FROM dienstrooster_schedule_period WHERE id = ?')
      .get(id) as { id: string; status: string; bevroren_ruleset_json: string | null; row_version: number } | undefined;

    if (!period) {
      const response: ApiErrorResponse = {
        success: false,
        error: { code: 'PERIOD_NOT_FOUND', message: 'Periode niet gevonden' },
      };
      return NextResponse.json(response, { status: 404 });
    }

    // A roster and the settings it was made with belong together (2.27.0). This route used to send a made roster
    // back to GESLOTEN with the diensten still in it: a hand change of after the generation then counted as an
    // afspraak vooraf and stayed, and a generation that failed left half a roster behind. The dialog sends new
    // settings along with generate-roster now, which saves them with the roster it makes.
    if (period.status === 'GEGENEREERD') {
      const response: ApiErrorResponse = {
        success: false,
        error: {
          code: 'ROSTER_EXISTS',
          message: 'Er is al een rooster. Wijzig de instellingen in het venster "Rooster genereren". Ze gaan in met het nieuwe rooster.',
        },
      };
      return NextResponse.json(response, { status: 409 });
    }

    if (!['OPEN', 'GESLOTEN'].includes(period.status)) {
      const response: ApiErrorResponse = {
        success: false,
        error: {
          code: 'INVALID_STATUS',
          message: `Venster/streefbereik kan niet aangepast worden in status "${periodStatusLabel(period.status)}"`,
        },
      };
      return NextResponse.json(response, { status: 400 });
    }

    // Shared with POST .../open, which freezes the very same ruleset - see
    // lib/rulesetValidation.ts for why both entry points have to agree.
    const invalid = validateRulesetFields(body as Record<string, unknown>);
    if (invalid) {
      const response: ApiErrorResponse = { success: false, error: invalid };
      return NextResponse.json(response, { status: 400 });
    }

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

    const { oud: config, nieuw: updated } = metWijziging(period.bevroren_ruleset_json, body);

    let sql = 'UPDATE dienstrooster_schedule_period SET bevroren_ruleset_json = ?, row_version = row_version + 1 WHERE id = ?';
    const sqlParams: unknown[] = [JSON.stringify(updated), id];

    // When the caller supplies rowVersion, fold it into the UPDATE's own
    // WHERE clause rather than only comparing it in the SELECT above - a
    // second planner's write landing in the gap between that SELECT and
    // this UPDATE would otherwise slip through unnoticed (a TOCTOU race),
    // silently overwriting their change instead of reporting a conflict.
    if (body.rowVersion !== undefined) {
      sql += ' AND row_version = ?';
      sqlParams.push(body.rowVersion);
    }

    const info = db.prepare(sql).run(...sqlParams);

    if (info.changes === 0) {
      // Two distinct reasons the UPDATE could match nothing: the row was
      // deleted between the SELECT above and this write (possible even
      // without a supplied rowVersion, since that path has no WHERE
      // row_version clause to fail on), or a genuine version conflict.
      // Reporting the wrong one as "someone else edited this" would be
      // misleading when the real cause is that the period is simply gone.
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
      oud: { status: period.status, ruleset: config },
      nieuw: {
        wijziging: 'regels gewijzigd',
        status: period.status,
        ruleset: updated,
      },
    });

    // Re-read rather than compute (period.row_version + 1) - when
    // rowVersion was omitted, the UPDATE has no version guard, so the
    // pre-fetch value could already be stale by the time this responds.
    const freshRowVersion = (
      db.prepare('SELECT row_version FROM dienstrooster_schedule_period WHERE id = ?').get(id) as { row_version: number }
    ).row_version;

    const response: ApiSuccessResponse<{ ruleset: Record<string, unknown>; row_version: number }> = {
      success: true,
      data: { ruleset: updated, row_version: freshRowVersion },
    };
    return NextResponse.json(response);
  } catch (error) {
    return internalErrorResponse('period-ruleset-update', error);
  }
}
