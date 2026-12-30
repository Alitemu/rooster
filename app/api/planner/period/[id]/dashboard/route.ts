/**
 * Planner Dashboard Route
 *
 * GET /api/planner/period/[id]/dashboard - Complete dashboard data
 */

import { NextRequest, NextResponse } from 'next/server';
import { db } from '@/db/client';
import { getAuthContextFromRequest, requirePlannerAccess } from '@/lib/auth-context';
import { periodDienstDenial } from '@/lib/dienstAccess';
import { unauthorizedResponse, internalErrorResponse } from '@/lib/api-errors';
import { resolveRulesetConfig } from '@/lib/rosterBands';
import { dienstenGeweest, INTREKKEN_DICHT } from '@/lib/roosterLoopt';
import { roosterbureauStand } from '@/lib/roosterbureauStand';
import { roosterGemaild } from '@/lib/publication';
import type { ApiSuccessResponse, ApiErrorResponse } from '@/types';
import { tellendeAfspraken } from '@/lib/overname';
import { dienstenNaVertrek, type DienstNaVertrek } from '@/lib/dienstenNaVertrek';

interface SubmissionStats {
  not_started: number;
  in_progress: number;
  confirmed: number;
}

interface ImbalanceItem {
  person_id: string;
  codenaam: string;
  counter: string;
  delta: number;
  from_period: string;
}

interface DashboardData {
  period_id: string;
  period_name: string;
  status: string;
  deadline: string;
  pool_id: string;
  /** GEPUBLICEERD only: when the roster was made definitief; null = still voorlopig. */
  definitief_op: string | null;
  definitief_deadline: string | null;
  rooster_gemaild: boolean;
  roosterbureau_heeft_rooster: boolean | null;
  // For "Volgende stap" (lib/volgendeStap.ts, 1.8.0): since when voorlopig, and whether the invitations went out.
  gepubliceerd_op: string | null;
  uitgenodigd_op: string | null;
  /** GEPUBLICEERD only: why the publication can't be taken back any more, or null when it can (lib/roosterLoopt.ts). */
  intrekken_dicht: string | null;
  submission_stats: SubmissionStats;
  large_imbalances: ImbalanceItem[];
  large_balance_threshold: number;
  total_staff: number;
  staff_with_parttime: number;
  // How many dienstrooster_assignment rows this period already has -
  // drives the "Dienstrooster (nog niet ingevuld / handmatig deels
  // ingevuld / automatisch ingevuld)" heading and the generate button's
  // label before the period reaches GEGENEREERD (once it has, status
  // alone already answers that question).
  assignment_count: number;
  /** Agreements about diensten taken over that count now (lib/overname.ts). */
  overnames: number;
  /** From today on, on the name of somebody who does not take part that day (lib/dienstenNaVertrek.ts). */
  diensten_na_vertrek: DienstNaVertrek[];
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

    // Get period info
    const periodStmt = db.prepare(
      'SELECT id, naam, status, deadline, pool_id, bevroren_ruleset_json, definitief_op, gepubliceerd_op, uitgenodigd_op, definitief_deadline, voorlopig_gemaild_op, rooster_ontvangers_json FROM dienstrooster_schedule_period WHERE id = ?'
    );
    const period = periodStmt.get(periodId) as any;

    if (!period) {
      const response: ApiErrorResponse = {
        success: false,
        error: {
          code: 'NOT_FOUND',
          message: 'Periode niet gevonden',
        },
      };
      return NextResponse.json(response, { status: 404 });
    }

    const config = resolveRulesetConfig(period);
    const largeBalanceThreshold =
      typeof config.largeBalanceThreshold === 'number' ? config.largeBalanceThreshold : 2;

    // Get submission stats
    const statsStmt = db.prepare(`
      SELECT
        COUNT(CASE WHEN s.status IS NULL OR s.status = 'NIET_BEGONNEN' THEN 1 END) as not_started,
        COUNT(CASE WHEN s.status = 'BEZIG' THEN 1 END) as in_progress,
        COUNT(CASE WHEN s.status = 'BEVESTIGD' THEN 1 END) as confirmed
      FROM dienstrooster_person p
      LEFT JOIN dienstrooster_submission s ON p.id = s.person_id AND s.schedule_period_id = ?
      WHERE p.actief = 1
        AND p.id IN (
        SELECT DISTINCT person_id
        FROM dienstrooster_pool_membership pm
        JOIN dienstrooster_schedule_period sp2 ON sp2.id = ?
        WHERE pm.pool_id = sp2.pool_id
          AND pm.geldig_vanaf <= sp2.eind_datum AND pm.geldig_tot >= sp2.start_datum
      )
    `);

    const stats = statsStmt.get(periodId, periodId) as any;

    // Get large imbalances - the ruleset's largeBalanceThreshold decides
    // what counts as "large" (falls back to 2 when unset, see above)
    const imbalancesStmt = db.prepare(`
      SELECT
        p.id as person_id,
        p.codenaam,
        le.teller as counter,
        SUM(le.delta) as delta,
        sp.naam as from_period
      FROM dienstrooster_ledger_entry le
      JOIN dienstrooster_person p ON p.id = le.person_id
      JOIN dienstrooster_schedule_period sp ON le.geldt_voor_periode_id = sp.id
      WHERE le.geldt_voor_periode_id = ?
        AND p.actief = 1
        AND p.id IN (
          SELECT DISTINCT pm.person_id
          FROM dienstrooster_pool_membership pm
          JOIN dienstrooster_schedule_period sp2 ON sp2.id = ?
          WHERE pm.pool_id = sp2.pool_id
            AND pm.geldig_vanaf <= sp2.eind_datum AND pm.geldig_tot >= sp2.start_datum
        )
      GROUP BY p.id, le.teller
      HAVING ABS(delta) >= ?
      ORDER BY ABS(delta) DESC
    `);

    const imbalances = imbalancesStmt.all(periodId, periodId, largeBalanceThreshold) as ImbalanceItem[];

    // Staff with a part-time pattern in this period, as lib/periodProgress.ts
    // counts them: one that ended before it is no part-time now (audit 16).
    const parttimeStmt = db.prepare(`
      SELECT COUNT(DISTINCT p.id) as count
      FROM dienstrooster_person p
      WHERE p.actief = 1
      AND p.id IN (
        SELECT pp.person_id FROM dienstrooster_parttime_pattern pp
        JOIN dienstrooster_schedule_period sp1 ON sp1.id = ?
        WHERE pp.geldig_vanaf <= sp1.eind_datum AND pp.geldig_tot >= sp1.start_datum
      )
      AND p.id IN (
        SELECT DISTINCT pm.person_id
        FROM dienstrooster_pool_membership pm
        JOIN dienstrooster_schedule_period sp2 ON sp2.id = ?
        WHERE pm.pool_id = sp2.pool_id
          AND pm.geldig_vanaf <= sp2.eind_datum AND pm.geldig_tot >= sp2.start_datum
      )
    `);

    const parttimeCount = parttimeStmt.get(periodId, periodId) as any;

    // Get total staff
    const totalStaffStmt = db.prepare(`
      SELECT COUNT(DISTINCT pm.person_id) as count
      FROM dienstrooster_pool_membership pm
      JOIN dienstrooster_person p ON p.id = pm.person_id AND p.actief = 1
      JOIN dienstrooster_schedule_period sp2 ON sp2.id = ?
      WHERE pm.pool_id = sp2.pool_id
        AND pm.geldig_vanaf <= sp2.eind_datum AND pm.geldig_tot >= sp2.start_datum
    `);

    const totalStaff = totalStaffStmt.get(periodId) as any;

    const assignmentCountStmt = db.prepare(
      'SELECT COUNT(*) as count FROM dienstrooster_assignment WHERE schedule_version_id = ?'
    );
    const assignmentCount = assignmentCountStmt.get(periodId) as any;

    const response: ApiSuccessResponse<DashboardData> = {
      success: true,
      data: {
        period_id: period.id,
        period_name: period.naam,
        status: period.status,
        deadline: period.deadline,
        pool_id: period.pool_id,
        diensten_na_vertrek: dienstenNaVertrek(periodId),
        definitief_op: period.definitief_op ?? null,
        definitief_deadline: period.definitief_deadline ?? null,
        rooster_gemaild: roosterGemaild(period),
        roosterbureau_heeft_rooster: period.definitief_op ? roosterbureauStand(periodId).bekend : null,
        gepubliceerd_op: period.gepubliceerd_op ?? null,
        uitgenodigd_op: period.uitgenodigd_op ?? null,
        intrekken_dicht: period.status === 'GEPUBLICEERD' && dienstenGeweest(periodId) ? INTREKKEN_DICHT : null,
        submission_stats: {
          not_started: stats.not_started || 0,
          in_progress: stats.in_progress || 0,
          confirmed: stats.confirmed || 0,
        },
        large_imbalances: imbalances,
        large_balance_threshold: largeBalanceThreshold,
        total_staff: totalStaff?.count || 0,
        staff_with_parttime: parttimeCount?.count || 0,
        assignment_count: assignmentCount?.count || 0,
        overnames: tellendeAfspraken(periodId).length,
      },
    };

    return NextResponse.json(response);
  } catch (error) {
    return internalErrorResponse('planner-dashboard', error);
  }
}
