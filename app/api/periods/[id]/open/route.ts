/**
 * POST /api/periods/[id]/open - Open a CONCEPT period
 *
 * Saves the period's final naam/dates/deadline, freezes the ruleset as JSON
 * on the period (so a later edit to the pool's default ruleset can't
 * retroactively change an already-open period), generates and persists
 * shift slots, and transitions status CONCEPT -> OPEN.
 */

import { isDeadlineText } from '@/lib/periodInputGate';
import { NextRequest, NextResponse } from 'next/server';
import { db } from '@/db/client';
import { persistSlotsForPeriod } from '@/lib/slotPersistence';
import { syncAvailabilityForPeriod } from '@/lib/parttimeSync';
import { syncAvailabilityForPeriod as syncAbsenceAvailabilityForPeriod } from '@/lib/absenceSync';
import { applyCarryOverForPeriod } from '@/lib/carryOver';
import { boekAfspraken } from '@/lib/overnameBoeking';
import { roundToMonday, roundToSunday, dateToISO, parseISO } from '@/lib/holidays';
import { getAuthContextFromRequest, requirePlannerAccess } from '@/lib/auth-context';
import { periodDienstDenial } from '@/lib/dienstAccess';
import { aiosNotYetDenial } from '@/lib/aiosPeriod';
import { trashedPeriodDenial } from '@/lib/periodTrash';
import { unauthorizedResponse, internalErrorResponse, parseJsonBody } from '@/lib/api-errors';
import { writeAuditLog } from '@/lib/auditLog';
import { validateRulesetFields } from '@/lib/rulesetValidation';
import { isValidIsoDate, periodRangeProblem } from '@/lib/isoDate';
import { validateSingleLine, PERIODE_NAAM_MAX_LENGTH } from '@/lib/vrijeTekst';
import { overlappingPeriod, overlapMessage } from '@/lib/periodOverlap';
import type { ApiErrorResponse, ApiSuccessResponse } from '@/types';
import { periodStatusLabel } from '@/lib/statusLabels';

interface BlockBudgetPerTeller {
  AVOND: { maxFraction: number };
  WEEKEND: { maxFraction: number };
  FEESTDAG: { maxFraction: number };
}

/**
 * The shape SetupWizard sends. Only the fields this route names are typed;
 * the rest of what the wizard sends (softBlockPenalty, shortfallWeight, ...)
 * is persisted into bevroren_ruleset_json verbatim. Every field, named here
 * or not, is checked by validateRulesetFields below.
 */
interface RulesetConfig {
  // Legacy pooled window - SetupWizard now always sends windowWeeksAvond/
  // windowWeeksWeekendFeestdag below instead (kept here only so an older
  // caller shape still type-checks).
  windowWeeks: number;
  windowWeeksAvond?: number;
  windowWeeksWeekendFeestdag?: number;
  bandAvond: [number, number];
  bandWeekend: [number, number];
  bandFeestdag: [number, number];
  distributionMode: string;
  blockBudget?: BlockBudgetPerTeller & { parttimeExempt: boolean };
  softBlockBudget?: BlockBudgetPerTeller & { parttimeExempt: boolean };
  objectiveMode?: 'weighted' | 'lexicographic' | 'multi_start' | 'randomized';
}

interface OpenPeriodRequest {
  naam: string;
  start_datum: string;
  eind_datum: string;
  deadline: string;
  ruleset: RulesetConfig;
}

interface OpenPeriodResponse {
  period_id: string;
  status: string;
  slots_generated: number;
  weeks_covered: number;
  carry_over_entries: number;
  start_datum: string;
  eind_datum: string;
}

export async function POST(req: NextRequest, props: { params: Promise<{ id: string }> }): Promise<NextResponse> {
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
    const body = await parseJsonBody<OpenPeriodRequest>(req);
    const { deadline, ruleset } = body;
    let { start_datum, eind_datum } = body;
    const naamBody = body.naam;

    if (!naamBody || !start_datum || !eind_datum || !deadline || !ruleset) {
      const response: ApiErrorResponse = {
        success: false,
        error: {
          code: 'MISSING_FIELDS',
          message: 'naam, start_datum, eind_datum, deadline en ruleset zijn allemaal verplicht',
        },
      };
      return NextResponse.json(response, { status: 400 });
    }

    // The name ends up on every screen and mail: one line, within the same
    // limits as when the period was created (planner/periods).
    const naamCheck = validateSingleLine(naamBody, 'Naam', PERIODE_NAAM_MAX_LENGTH);
    if (!naamCheck.valid) {
      const response: ApiErrorResponse = {
        success: false,
        error: { code: 'INVALID_INPUT', message: naamCheck.message },
      };
      return NextResponse.json(response, { status: 400 });
    }
    const naam = naamCheck.value;

    // Before anything touches these: parseISO doesn't reject a bad string,
    // it produces an Invalid Date, and every downstream step trusted it
    // silently rather than erroring on it. dateToISO(Invalid Date) is the
    // literal string "NaN-NaN-NaN", not a thrown error - and comparing two
    // Invalid Dates with >= is always false, so the "start before end"
    // check just below would have waved it through instead of catching it.
    // start_datum/eind_datum end up as this period's own row - the one
    // value every membership, capacity and slot-generation query in the
    // app compares against from here on - so a value that merely looks
    // like a date is exactly the kind of input this route is not allowed
    // to trust.
    if (!isValidIsoDate(start_datum) || !isValidIsoDate(eind_datum)) {
      const response: ApiErrorResponse = {
        success: false,
        error: { code: 'INVALID_DATE', message: 'Datums moeten in het formaat JJJJ-MM-DD staan' },
      };
      return NextResponse.json(response, { status: 400 });
    }

    // Auto-round to Monday start / Sunday end on ISO-week boundaries, so
    // every generated week has a full 7 slots
    start_datum = dateToISO(roundToMonday(parseISO(start_datum)));
    eind_datum = dateToISO(roundToSunday(parseISO(eind_datum)));

    // The wizard lets a planner re-edit dates and deadline right up until
    // this call - the create-period form validates the same relationship,
    // but nothing re-checks it here, and the step indicator tabs let a
    // planner jump straight to "Bevestigen" without ever passing back
    // through step 1's own validation. This is the actual point of
    // enforcement; the client-side check is only an early warning.
    const startCheck = parseISO(start_datum);
    const endCheck = parseISO(eind_datum);
    const deadlineCheck = new Date(deadline);

    if (!isDeadlineText(deadline) || isNaN(deadlineCheck.getTime())) {
      const response: ApiErrorResponse = {
        success: false,
        error: { code: 'INVALID_DEADLINE', message: 'Ongeldige deadline' },
      };
      return NextResponse.json(response, { status: 400 });
    }

    // Start before end, and at most two years: every day becomes a slot
    // (lib/isoDate.ts periodRangeProblem, audit 11).
    const rangeProblem = startCheck >= endCheck ? 'Startdatum moet vóór einddatum liggen' : periodRangeProblem(start_datum, eind_datum);
    if (rangeProblem) {
      const response: ApiErrorResponse = {
        success: false,
        error: { code: 'INVALID_PERIOD', message: rangeProblem },
      };
      return NextResponse.json(response, { status: 400 });
    }

    if (deadlineCheck < new Date()) {
      const response: ApiErrorResponse = {
        success: false,
        error: { code: 'INVALID_DEADLINE', message: 'Deadline mag niet in het verleden liggen' },
      };
      return NextResponse.json(response, { status: 400 });
    }

    if (deadlineCheck >= startCheck) {
      const response: ApiErrorResponse = {
        success: false,
        error: { code: 'INVALID_DEADLINE', message: 'Deadline moet vóór de startdatum liggen' },
      };
      return NextResponse.json(response, { status: 400 });
    }

    // This is the route that freezes the ruleset onto the period, so it has
    // to hold every value to the same standard PATCH .../ruleset does - it
    // only checked the bands, and even those it let through fractional. See
    // lib/rulesetValidation.ts.
    const invalidRuleset = validateRulesetFields(ruleset as unknown as Record<string, unknown>, {
      requireBands: true,
    });
    if (invalidRuleset) {
      const response: ApiErrorResponse = { success: false, error: invalidRuleset };
      return NextResponse.json(response, { status: 400 });
    }

    const period = db
      .prepare('SELECT id, pool_id, status FROM dienstrooster_schedule_period WHERE id = ?')
      .get(id) as { id: string; pool_id: string; status: string } | undefined;

    if (!period) {
      const response: ApiErrorResponse = {
        success: false,
        error: { code: 'PERIOD_NOT_FOUND', message: 'Periode niet gevonden' },
      };
      return NextResponse.json(response, { status: 404 });
    }

    if (period.status !== 'CONCEPT') {
      const response: ApiErrorResponse = {
        success: false,
        error: { code: 'INVALID_STATUS', message: `Periode kan niet geopend worden vanuit status "${periodStatusLabel(period.status)}"` },
      };
      return NextResponse.json(response, { status: 400 });
    }

    // Every day belongs to at most one period of the pool: the rounding to
    // Monday above could otherwise reach back into the last week of the
    // one before (lib/periodOverlap.ts, audit 12).
    const overlap = overlappingPeriod(period.pool_id, start_datum, eind_datum, period.id);
    if (overlap) {
      const response: ApiErrorResponse = {
        success: false,
        error: { code: 'PERIOD_OVERLAP', message: overlapMessage(overlap) },
      };
      return NextResponse.json(response, { status: 409 });
    }

    // A period with nobody active to fill it isn't a mistake the planner
    // would want to discover only after publishing an empty roster - same
    // overlap check the pool-members list and the capacity check already
    // use for "active in this period". Also requires p.actief = 1, same as
    // every other "who's really available for this period" query
    // (generate-roster, capacity, publish, ...) - a deactivated person
    // with a still-open-ended membership window used to count here even
    // though nothing else in the app would ever actually schedule them,
    // so this check could pass while generate-roster's own "geen actieve
    // poolleden" check then failed right after opening.
    const activeStaffCount = db
      .prepare(
        `SELECT COUNT(*) as count FROM dienstrooster_pool_membership pm
         JOIN dienstrooster_person p ON p.id = pm.person_id
         WHERE pm.pool_id = ? AND pm.geldig_vanaf <= ? AND pm.geldig_tot >= ? AND p.actief = 1`
      )
      .get(period.pool_id, eind_datum, start_datum) as { count: number };

    if (activeStaffCount.count === 0) {
      const response: ApiErrorResponse = {
        success: false,
        error: {
          code: 'NO_ACTIVE_STAFF',
          message:
            'Er is geen personeel actief voor deze periode. Voeg personeel toe of activeer bestaande leden bij stap 2 (Personeel) voordat je de periode opent.',
        },
      };
      return NextResponse.json(response, { status: 400 });
    }

    // One transaction for all of it: slots, the status change, the
    // part-time/absence backfill and the carry-over. As separate steps, a
    // failure after the status change left the period OPEN without its
    // carry-over - and since this route only accepts CONCEPT, there was
    // no way to retry it. The slots still go first inside it, so a
    // missing shift type rolls everything back and leaves CONCEPT as is.
    const opened = db.transaction(() => {
      const slotResult = persistSlotsForPeriod(id, period.pool_id, start_datum, eind_datum);
      if (!slotResult.success) return { slotResult, carryOverEntries: 0 };

      db.prepare(
        `UPDATE dienstrooster_schedule_period
         SET naam = ?, start_datum = ?, eind_datum = ?, deadline = ?,
             bevroren_ruleset_json = ?, status = 'OPEN', row_version = row_version + 1
         WHERE id = ?`
      ).run(naam, start_datum, eind_datum, deadline, JSON.stringify(ruleset), id);
      writeAuditLog({
        actorId: auth!.userId,
        entiteit: 'period',
        entiteitId: id,
        actie: 'UPDATE',
        oud: { status: 'CONCEPT' },
        nieuw: { wijziging: 'periode geopend', status: 'OPEN', naam, start_datum, eind_datum, deadline, ruleset },
      });

      // Backfill part-time blocking now that the period is OPEN and pool
      // members can see it
      syncAvailabilityForPeriod(id);
      syncAbsenceAvailabilityForPeriod(id);

      // Roll forward what people over- or under-worked in the pool's last
      // published period. Done here rather than at publish time because the
      // entries have to be booked against a period that exists, and when a
      // period is published its successor usually hasn't been created yet.
      const carryOverEntries = applyCarryOverForPeriod(id, auth!.userId);
      // And what was agreed about diensten taken over in an earlier period (docs/overname-plan.md).
      boekAfspraken(period.pool_id);
      return { slotResult, carryOverEntries };
    })();

    const { slotResult, carryOverEntries } = opened;
    if (!slotResult.success) {
      const response: ApiErrorResponse = {
        success: false,
        error: { code: slotResult.code, message: slotResult.message },
      };
      return NextResponse.json(response, { status: 400 });
    }

    const response: ApiSuccessResponse<OpenPeriodResponse> = {
      success: true,
      data: {
        period_id: id,
        status: 'OPEN',
        slots_generated: slotResult.totalSlotsGenerated,
        weeks_covered: slotResult.weeksCovered,
        carry_over_entries: carryOverEntries,
        start_datum,
        eind_datum,
      },
    };

    return NextResponse.json(response);
  } catch (error) {
    return internalErrorResponse('open-period', error);
  }
}
