/**
 * POST /api/planner/period/[id]/generate-roster
 *
 * Initiates roster generation using CP-SAT solver.
 * Fetches constraints, calls solver service, stores assignments.
 */

import { NextRequest, NextResponse } from 'next/server';
import { terugzettenBezig, TERUGZETTEN_BEZIG } from '@/lib/terugzetBezig';
import { db } from '@/db/client';
import { v4 as uuid } from 'uuid';
import { getAuthContextFromRequest, requirePlannerAccess } from '@/lib/auth-context';
import { periodDienstDenial } from '@/lib/dienstAccess';
import { aiosNotYetDenial } from '@/lib/aiosPeriod';
import { trashedPeriodDenial } from '@/lib/periodTrash';
import { unauthorizedResponse, internalErrorResponse, errorReference, internalErrorMessage } from '@/lib/api-errors';
import {
  loadPeriodMembers,
  berekendeBereiken,
  resolvePeriodTargets,
  resolveRulesetConfig,
  resolveWindowWeeks,
  type PeriodMember,
  type Teller,
} from '@/lib/rosterBands';
import { solverVerbindingsFout } from '@/lib/solverFout';
import { legFactorenVast, neemFactorenOp, zetFactorenTerug, type FactorenOpname } from '@/lib/deelnamefactor';
import { getFellowIds } from '@/lib/fellows';
import { clearSolverAssignments } from '@/lib/rosterGaps';
import { afsprakenVoorGeneratie, herstelNaarVooraf, legVoorafVast, type VoorafRij } from '@/lib/voorafAfspraken';
import { postJson } from '@/lib/solverClient';
import {
  createRosterGenerationJob,
  hasRunningJobForPeriod,
  completeRosterGenerationJob,
  failRosterGenerationJob,
  updateRosterGenerationJobProgress,
  setRosterGenerationJobAbortController,
  isRosterGenerationJobCancelRequested,
  type RosterGenerationStoppedReason,
} from '@/lib/rosterGenerationJobs';
import { periodStatusLabel } from '@/lib/statusLabels';
import { blockOutsideMembership, coversDate, membershipWindows } from '@/lib/membershipWindow';
import { refreshCarryOverForPeriod } from '@/lib/carryOver';
import { boekAfspraken, verwijderAfspraken } from '@/lib/overnameBoeking';
import { findPreviousPublishedPeriod, refreshDerivedPriorAssignments } from '@/lib/previousPeriod';
import { clearPendingUndo } from '@/lib/pendingUndo';
import { feestdagTargets } from '@/lib/feestdagHistory';
import { computeBandShortfall, memberBands } from '@/lib/bandShortfall';
import { legBereikenVast } from '@/lib/vastBereik';
import { writeAuditLog } from '@/lib/auditLog';
import { isBetterRoster, isPerfectRoster } from '@/lib/rosterVergelijk';
import { vorigePeriodeDenial } from '@/lib/periodVolgorde';
import { MAX_ZOEKTIJD_SECONDEN, zoektijdVoorGeneratie } from '@/lib/solverZoektijd';
import { metWijziging, type RulesetWijziging } from '@/lib/rulesetWijziging';
import { validateRulesetFields } from '@/lib/rulesetValidation';

/** The period as this route reads it (SELECT *): the columns it uses. */
interface PeriodeRij {
  id: string;
  status: string;
  row_version: number;
  pool_id: string;
  start_datum: string;
  eind_datum: string;
  overloop_bevestigd_op: string | null;
  bevroren_ruleset_json: string | null;
}

/** A dienst of the period with its counter (SELECT s.*, st.teller): the columns sent to the solver. */
interface DienstRij {
  id: string;
  datum: string;
  iso_jaar: number;
  iso_week: number;
  shift_type_id: string;
  teller: string;
  benodigd_aantal_personen: number;
  // SQLite has no boolean: 0 or 1.
  is_feestdag: number;
  feestdag_groep: string | null;
}

/** What POST /solve and /solve-greedy answer (solver/main.py, SolverOutput and SolverDiagnostics). */
interface SolverUitvoer {
  success: boolean;
  assignments: Array<{ person_id: string; slot_id: string }>;
  diagnostics: {
    unfilled_slots: Array<{ slot_id: string; shortfall: number }>;
    total_cost: number;
    time_seconds: number;
    solver_status: string;
    violations: Record<string, number>;
    max_band_deviation?: number;
    total_band_deviation?: number;
    soft_block_violations?: number;
    preference_matches?: number;
  };
  message?: string;
}

/** The solver's input as runMultiStart passes it on, with a random_seed added to the rules each attempt. */
type SolverInvoer = { rules: Record<string, unknown> } & Record<string, unknown>;

export async function POST(request: NextRequest, props: { params: Promise<{ id: string }> }) {
  const params = await props.params;
  try {
    const auth = getAuthContextFromRequest(request);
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
    const actorId = auth!.userId;

    const periodId = params.id;
    const now = new Date().toISOString();

    // Optional body: { time_limit_seconds }, the search time the planner
    // chose before generating, or the longer one after a result comes back
    // FEASIBLE rather than OPTIMAL (RosterGenerationDialog). No body at all
    // is the default 10 minutes (lib/solverZoektijd.ts). Clamped to the same [1, 3600] range the solver
    // enforces so an out-of-range value fails fast here with a clear
    // message instead of a generic solver error.
    let timeLimitSeconds: number | undefined;
    let wijziging: RulesetWijziging | null = null;
    let gezienVersie: unknown;
    const rawBody = await request.text();
    if (rawBody) {
      let parsedBody: unknown;
      try {
        parsedBody = JSON.parse(rawBody);
      } catch {
        return NextResponse.json(
          { success: false, error: 'Ongeldige aanvraag' },
          { status: 400 }
        );
      }
      const candidate = (parsedBody as { time_limit_seconds?: unknown })?.time_limit_seconds;
      if (candidate !== undefined) {
        if (typeof candidate !== 'number' || !Number.isInteger(candidate) || candidate < 1 || candidate > MAX_ZOEKTIJD_SECONDEN) {
          return NextResponse.json(
            { success: false, error: `Tijdslimiet moet een geheel getal tussen 1 en ${MAX_ZOEKTIJD_SECONDEN} seconden zijn` },
            { status: 400 }
          );
        }
        timeLimitSeconds = candidate;
      }
      // Settings changed in the dialog come along here and are saved with the roster they make (2.27.0): until
      // then the roster that is there keeps the settings it was made with, also when this generation fails.
      const ruleset = (parsedBody as { ruleset?: unknown })?.ruleset;
      if (ruleset !== undefined) {
        const invalid =
          ruleset === null || typeof ruleset !== 'object' || Array.isArray(ruleset)
            ? { message: 'Ongeldige aanvraag' }
            : validateRulesetFields(ruleset as Record<string, unknown>);
        if (invalid) return NextResponse.json({ success: false, error: invalid.message }, { status: 400 });
        wijziging = ruleset as RulesetWijziging;
        gezienVersie = (parsedBody as { rowVersion?: unknown }).rowVersion;
      }
    }

    // Fetch period
    const opgeslagen = db
      .prepare('SELECT * FROM dienstrooster_schedule_period WHERE id = ?')
      .get(periodId) as PeriodeRij | undefined;

    if (!opgeslagen) {
      return NextResponse.json(
        { success: false, error: 'Periode niet gevonden' },
        { status: 404 }
      );
    }
    if (wijziging && gezienVersie !== undefined && gezienVersie !== opgeslagen.row_version) {
      return NextResponse.json(
        {
          success: false,
          error: 'Deze periode is intussen door iemand anders aangepast. Laad de pagina opnieuw en probeer het nog eens.',
        },
        { status: 409 }
      );
    }
    // The period with the settings of this run: everything below reads them from here, not from the database.
    const regels = wijziging ? metWijziging(opgeslagen.bevroren_ruleset_json, wijziging) : null;
    const period: PeriodeRij = regels ? { ...opgeslagen, bevroren_ruleset_json: JSON.stringify(regels.nieuw) } : opgeslagen;

    // Only a closed period generates: until it is closed, preferences and
    // absences can still change under the solver. CONCEPT is excluded as
    // well: only /api/periods/[id]/open transitions CONCEPT -> OPEN, and
    // that's also the only place that rounds dates to Monday/Sunday,
    // checks for active staff, and applies carry-over from the previous
    // published period. GEGENEREERD is included
    // so a planner can regenerate - e.g. after manually filling some gaps
    // and wanting the solver to take another pass at the rest, or after a
    // preference changed. GEPUBLICEERD stays excluded: regenerating after
    // publish would silently invalidate a roster staff have already been
    // told about.
    if (!['GESLOTEN', 'GEGENEREERD'].includes(period.status)) {
      return NextResponse.json(
        {
          success: false,
          error: `Rooster kan niet gegenereerd worden vanuit status "${periodStatusLabel(period.status)}". Sluit de periode eerst, zodat voorkeuren en afwezigheid vaststaan.`,
        },
        { status: 400 }
      );
    }

    // The saldo carried over comes from the period before: it has to be published first (lib/periodVolgorde.ts).
    const vorige = vorigePeriodeDenial(periodId);
    if (vorige) return vorige;

    // Only require overloop confirmation when there's actually a previous
    // published period to carry over from - a pool's first-ever period has
    // nothing to confirm.
    if (!period.overloop_bevestigd_op) {
      const hasPreviousPeriod = findPreviousPublishedPeriod(period.pool_id, period.start_datum);

      if (hasPreviousPeriod) {
        return NextResponse.json(
          {
            success: false,
            error: 'Overloopgegevens moeten eerst bevestigd worden voordat het rooster gegenereerd kan worden',
          },
          { status: 400 }
        );
      }
    }

    // Fetch slots (joined to shift_type for the teller - the solver
    // matches slots to counters by this name, not by shift_type_id)
    const allSlots = db
      .prepare(
        `SELECT s.*, st.teller
         FROM dienstrooster_shift_slot s
         JOIN dienstrooster_shift_type st ON st.id = s.shift_type_id
         WHERE s.period_id = ?`
      )
      .all(periodId) as DienstRij[];

    if (allSlots.length === 0) {
      return NextResponse.json(
        { success: false, error: 'Geen diensten gevonden. Genereer eerst de diensten voor deze periode.' },
        { status: 400 }
      );
    }

    // Regenerating must not collide with (or silently overwrite) slots a
    // planner already filled in by hand - dienstrooster_assignment has a
    // UNIQUE(schedule_version_id, slot_id) constraint, and re-solving from
    // scratch has no notion of "this one's already spoken for" otherwise.
    // Exclude those slots from the solver's problem entirely rather than
    // just filtering the insert afterward, so the solver doesn't waste a
    // candidate trying to double-fill an already-covered shift.
    // Since 2.19.0 a roster generated again starts from the vooraf-afspraken, not from whatever was
    // filled in by hand since (lib/voorafAfspraken.ts): what was changed after generation goes.
    const afspraken = afsprakenVoorGeneratie(periodId, period.status);
    const manuallyFilledSlotIds = new Set(afspraken.map((a) => a.slot_id));
    const slots = allSlots.filter((s) => !manuallyFilledSlotIds.has(s.id));

    // Pool members whose membership overlaps this period, one per person:
    // someone who stopped and came back within it has two memberships, and
    // both count for their streefbereik (lib/rosterBands.ts
    // loadPeriodMembers). The days outside them are blocked further down
    // (blockOutsideMembership).
    const poolMembers = loadPeriodMembers(period, { vers: true });

    const people = poolMembers.map((m) => m.id);

    if (people.length === 0) {
      return NextResponse.json(
        { success: false, error: 'Geen actieve poolleden voor deze periode' },
        { status: 400 }
      );
    }

    // A backup being restored replaces the database under any roster written now (lib/terugzetBezig.ts, 1.1.1).
    if (terugzettenBezig()) {
      return NextResponse.json({ success: false, error: TERUGZETTEN_BEZIG }, { status: 409 });
    }
    // Two generations for the same period would both wipe and rewrite its
    // assignments; the second to finish dies on the assignment table's
    // UNIQUE(schedule_version_id, slot_id), after having already cleared
    // part of the first one's roster.
    if (hasRunningJobForPeriod(periodId)) {
      return NextResponse.json(
        {
          success: false,
          error: 'Er loopt al een roostergeneratie voor deze periode. Wacht tot die klaar is of annuleer hem eerst.',
        },
        { status: 409 }
      );
    }

    // What this roster counts with, held for good: the factors of now, replacing those of an earlier
    // roster of this period (lib/deelnamefactor.ts). A change in someone's part-time days after this
    // is for the next period, not for this one.
    const factorenVoor = neemFactorenOp(period.id);
    legFactorenVast(period.id, poolMembers);

    // Everything from here on is the slow part - the solver call itself can
    // legitimately run for minutes (up to 600s plus model-build overhead).
    // That must not sit inside this request/response cycle: a phone's
    // browser can suspend a backgrounded tab's network activity (screen
    // lock, app switch) and a home router's NAT table can silently drop a
    // long-idle-looking connection, either of which previously surfaced to
    // the client as a bare, untranslated "Failed to fetch" with no way to
    // know whether the work actually finished server-side. So: create a job,
    // kick off the slow work WITHOUT awaiting it (it keeps running on the
    // server after this response is sent - see rosterGenerationJobs.ts for
    // why that's safe for this single-process deployment), and let the
    // client poll ./generate-roster/status instead of holding one request
    // open. Each poll is cheap and short, so a dropped one just means "ask
    // again in a moment" rather than losing the whole generation.
    // Carry-over from the previous period was booked when this one opened;
    // that roster may have been corrected since (lib/carryOver.ts, audit 8).
    // Before the balances are read, here rather than in the job, so the
    // ledger the publication check and "Jouw rooster" read is the one the
    // solver got.
    const carryOver = refreshCarryOverForPeriod(periodId, actorId);
    // The agreements about diensten taken over earlier, with it: fixed from here on (lib/overnameBoeking.ts).
    boekAfspraken(period.pool_id, periodId);
    if (carryOver.changed) {
      writeAuditLog({
        actorId,
        entiteit: 'period',
        entiteitId: periodId,
        actie: 'UPDATE',
        nieuw: { wijziging: 'overloop opnieuw berekend bij genereren', regels: carryOver.entries },
      });
    }

    // The same for the previous roster's last weeks ("Eerdere
    // toewijzingen", read further down for the window rule): swaps and sick
    // leave there go on while this period is open (audit 10).
    const prior = refreshDerivedPriorAssignments(periodId, actorId, now, period.bevroren_ruleset_json);
    if (prior.added + prior.changed + prior.removed > 0) {
      writeAuditLog({
        actorId,
        entiteit: 'schedule_period',
        entiteitId: periodId,
        actie: 'UPDATE',
        nieuw: {
          wijziging: 'rooster vooraf bijgewerkt bij genereren',
          nieuw: prior.added,
          bijgewerkt: prior.changed,
          verwijderd: prior.removed,
          uit_periode: prior.previous?.id ?? null,
        },
        now,
      });
    }

    const jobId = createRosterGenerationJob(periodId);
    runGeneration({ jobId, periodId, actorId, now, timeLimitSeconds, period, regels, slots, allSlots, afspraken, poolMembers, people, factorenVoor }).catch(
      (error) => {
        // runGeneration reports its own failures via failRosterGenerationJob;
        // this only catches a genuinely unexpected throw that slipped past
        // that, so a job never gets stuck at RUNNING forever.
        const code = errorReference();
        console.error(`[generate-roster] foutcode ${code} unhandled error in background job`, error);
        zetFactorenTerug(periodId, factorenVoor);
        failRosterGenerationJob(jobId, internalErrorMessage(code));
      }
    );

    return NextResponse.json({ success: true, data: { job_id: jobId } });
  } catch (error) {
    return internalErrorResponse('generate-roster', error);
  }
}

async function runGeneration(args: {
  jobId: string;
  periodId: string;
  actorId: string;
  now: string;
  timeLimitSeconds: number | undefined;
  /** With the settings of this run (`regels`), which are saved together with its roster. */
  period: PeriodeRij;
  /** The settings that came along, before and after; null when they stay as they are. */
  regels: { oud: Record<string, unknown>; nieuw: Record<string, unknown> } | null;
  slots: DienstRij[];
  allSlots: DienstRij[];
  /** What the solver keeps as filled in by hand (lib/voorafAfspraken.ts afsprakenVoorGeneratie). */
  afspraken: VoorafRij[];
  poolMembers: PeriodMember[];
  people: string[];
  /** The factors held before this run replaced them: put back when it ends without a roster. */
  factorenVoor: FactorenOpname;
}): Promise<void> {
  const { jobId, periodId, actorId, now, timeLimitSeconds, period, regels, slots, allSlots, afspraken, poolMembers, people, factorenVoor } = args;
  try {
    // Only consulted by the solver when distribution_mode is NAAR_RATO -
    // see lib/rosterBands's resolveRulesetConfig / the RuleSet comment.
    const participationFactors: Record<string, number> = {};
    for (const m of poolMembers) {
      participationFactors[m.id] = m.deelnamefactor;
    }

    // Unlike participationFactors, this applies regardless of
    // distribution_mode: someone whose membership only partly covers this
    // period (started or stopped mid-period) is a structural fact, not a
    // fairness policy choice like deelnamefactor - see lib/coverageFactor.ts.
    const coverageFactors: Record<string, number> = {};
    for (const m of poolMembers) {
      coverageFactors[m.id] = m.dekking;
    }

    // Build parameterized placeholders for SQL IN clauses
    const personPlaceholders = people.map(() => '?').join(',');
    const slotPlaceholders = slots.map(() => '?').join(',');
    const slotIdList = slots.map((s) => s.id);

    // Fetch preferences
    const preferences = db
      .prepare(
        `SELECT * FROM dienstrooster_availability
         WHERE person_id IN (${personPlaceholders}) AND slot_id IN (${slotPlaceholders})`
      )
      .all(...people, ...slotIdList) as Array<{ person_id: string; slot_id: string; blocking_level: string | null }>;

    // Build person preferences map
    const personPreferences: Record<string, Array<{ slot_id: string; blocking_level: string }>> = {};

    for (const person of people) {
      personPreferences[person] = preferences
        .filter((p) => p.person_id === person)
        .map((p) => ({
          slot_id: p.slot_id,
          blocking_level: p.blocking_level || 'NEUTRAL',
        }));
    }

    // A day before someone starts or after they leave (Geldig vanaf/tot)
    // is not theirs to work: sent to the solver as a hard block, whatever
    // they marked there (lib/membershipWindow.ts). Not stored, so it
    // follows the membership when that changes.
    const windows = membershipWindows(period.pool_id, period.start_datum, period.eind_datum);
    Object.assign(personPreferences, blockOutsideMembership(personPreferences, slots, windows));

    // Fetch balances (ledger sum per person per counter)
    const ledgerEntries = db
      .prepare(
        `SELECT person_id, teller, SUM(delta) as total
         FROM dienstrooster_ledger_entry
         WHERE geldt_voor_periode_id = ? AND person_id IN (${personPlaceholders})
         GROUP BY person_id, teller`
      )
      .all(periodId, ...people) as Array<{ person_id: string; teller: string; total: number | null }>;

    const balances: Record<string, Record<string, number>> = {};
    for (const person of people) {
      balances[person] = { AVOND: 0, WEEKEND: 0, FEESTDAG: 0 };
    }

    for (const entry of ledgerEntries) {
      if (!balances[entry.person_id]) {
        balances[entry.person_id] = { AVOND: 0, WEEKEND: 0, FEESTDAG: 0 };
      }
      balances[entry.person_id][entry.teller] = entry.total || 0;
    }

    // Periods freeze their ruleset as JSON when opened (schedule_period has
    // no ruleset_id column - a period is never live-linked to a ruleset
    // row, so later edits to the pool's ruleset can't retroactively change
    // an open period). Fall back to the pool's current ruleset for periods
    // that predate that freeze happening.
    //
    // Shared with publication-check via lib/rosterBands so the gate before
    // publishing judges the roster by the same bands it was built with.
    const config = resolveRulesetConfig(period);

    // Counted over ALL of the period's slots, including the ones a planner
    // already filled by hand - not just the `slots` still sent to the
    // solver. The solver already subtracts each person's own manual
    // shifts from their band (constraints.py's add_band_constraints,
    // via manual_assignments); deriving the default band from the reduced
    // count as well took those shifts off twice, and made this band
    // disagree with the one lib/publicationCheck.ts then judged the
    // roster by (which counts every slot).
    const slotCountByTeller: Record<Teller, number> = { AVOND: 0, WEEKEND: 0, FEESTDAG: 0 };
    for (const s of allSlots) {
      if (s.teller in slotCountByTeller) slotCountByTeller[s.teller as Teller]++;
    }
    // Fellows (lib/fellows.ts) don't count for the weekend: a derived
    // WEEKEND band is worked out over the others (resolvePeriodTargets; a
    // band the ruleset names stays as it is, 2.5.0), and each fellow gets a
    // band of their own - 0 up to the weekend days they left unblocked, no
    // ledger delta.
    const fellowIds = getFellowIds(periodId);
    const distributionMode = typeof config.distributionMode === 'string' ? config.distributionMode : 'GELIJK';
    const periodTargets = resolvePeriodTargets(
      config,
      slotCountByTeller,
      poolMembers,
      fellowIds,
      distributionMode
    );
    const bands = periodTargets.bands;
    // Everyone's own band, the delta folded in, sent whole as band_overrides
    // (2.5.0): the solver takes it as it is, so it holds each person to the
    // band the planner sees, worked out once, here (lib/rosterBands.ts
    // scaledBandForMember).
    legBereikenVast(periodId, berekendeBereiken(periodId, periodTargets, poolMembers, fellowIds, distributionMode));
    const bandOverrides = memberBands(periodId, periodTargets, poolMembers, fellowIds, distributionMode, balances);

    // What the streefbereik allows at most per counter, everyone together,
    // next to how many shifts there are (lib/bandShortfall.ts, the same
    // calculation the generation dialog shows before generating): when the
    // maximums fall short, the solver must leave the rest empty, and the
    // planner should be told that rather than "not enough people".
    const bereikTekort = computeBandShortfall({
      config,
      slotCountByTeller,
      members: poolMembers,
      fellowIds,
      bands: bandOverrides,
      distributionMode,
    });
    // Members whose Geldig vanaf/tot covers only part of the period: their
    // streefbereik is lower in proportion, which is right for someone who
    // starts or leaves halfway and a puzzle when the dates were a slip.
    const deelsLid = poolMembers.filter((m) => m.dekking < 1).length;

    // Fetch the confirmed carry-over from the previous period (the "Prior
    // Assignments" screen, gated above by overloop_bevestigd_op) - without
    // this, the window rule would only ever see this period's own slots
    // and reset to zero knowledge at week 1, letting the solver hand
    // someone a shift days after they already worked the tail end of the
    // previous period. Rows with no known person (bron='ONBEKEND') carry
    // nothing actionable and are excluded.
    const priorAssignmentRows = db
      .prepare(
        `SELECT person_id, datum, teller FROM dienstrooster_prior_assignment
         WHERE period_id = ? AND person_id IS NOT NULL`
      )
      .all(periodId) as Array<{ person_id: string; datum: string; teller: string }>;

    // Shifts a planner already filled in by hand *within* this period,
    // before the solver ran (e.g. a strong preference for a holiday). These
    // slots are already excluded from `slots` above so the solver can't
    // double-fill them, but without this the solver would otherwise have no
    // idea they exist - it could still hand the same person another shift
    // right next to one they're already committed to (window rule), or
    // independently chase their *full* band target on top of the one they
    // already have (streefbereik). Sent as a separate field from
    // `prior_assignments` - that one specifically means "before this
    // period" (the previous period's tail); this is "within this period,
    // already fixed" - see solver/main.py's SolverInput for how both feed
    // the same window/holiday-spread logic, and constraints.py's
    // add_band_constraints for how this one alone also tightens the band.
    // The afspraken above, with their date and teller (a slot that is gone is left out).
    const slotVanId = new Map(allSlots.map((s) => [s.id, s]));
    const manualAssignmentRows = afspraken.flatMap((a) => {
      const s = slotVanId.get(a.slot_id);
      return s ? [{ person_id: a.person_id, datum: s.datum, teller: s.teller }] : [];
    });

    // Which roster-generation approach this period's ruleset asks for -
    // falls back to 'weighted' (not any of the other three) when a
    // period's frozen ruleset has no objectiveMode at all, matching
    // solver/main.py's RuleSet backward-compat default exactly: a period
    // opened before this field existed must keep behaving as it always
    // has. New periods get 'lexicographic' from SetupWizard's own ruleset
    // payload instead - that default belongs there, not in this fallback.
    const objectiveModeConfig: 'weighted' | 'lexicographic' | 'multi_start' | 'randomized' =
      config.objectiveMode === 'weighted' ||
      config.objectiveMode === 'lexicographic' ||
      config.objectiveMode === 'multi_start' ||
      config.objectiveMode === 'randomized'
        ? config.objectiveMode
        : 'weighted';
    // The planner's search time, else the first run's 5 minutes (0.905.0, lib/solverZoektijd.ts).
    const zoektijd = zoektijdVoorGeneratie(timeLimitSeconds, objectiveModeConfig);

    // Which greedy day-fill order to use - only consulted when
    // objectiveModeConfig is 'randomized'. See solver/greedy.py's module
    // docstring for what each variant actually does differently.
    const randomizedVariant: 'medewerker' | 'dagen' =
      config.randomizedVariant === 'dagen' ? 'dagen' : 'medewerker';

    // What actually gets sent to POST /solve's `rules.objective_mode` on
    // every call - meaningless (and never read) for 'randomized', which
    // calls POST /solve-greedy instead, but still has to be one of the two
    // values the solver's RuleSet.objective_mode actually accepts.
    const solverObjectiveMode: 'weighted' | 'lexicographic' =
      objectiveModeConfig === 'weighted' ? 'weighted' : 'lexicographic';

    // Build solver request
    const solverInput = {
      period_id: periodId,
      slots: slots.map((s) => ({
        id: s.id,
        datum: s.datum,
        iso_jaar: s.iso_jaar,
        iso_week: s.iso_week,
        shift_type_id: s.shift_type_id,
        shift_type_name: s.teller,
        benodigd_aantal_personen: s.benodigd_aantal_personen || 1,
        is_feestdag: s.is_feestdag || false,
        feestdag_groep: s.feestdag_groep || null,
      })),
      person_preferences: personPreferences,
      people,
      rules: {
        // `|| 2` would silently replace an explicit 0 (no minimum gap
        // between shifts, a valid planner choice) with 2 - only fall back
        // when the value is genuinely absent.
        window_weeks: typeof config.windowWeeks === 'number' ? config.windowWeeks : 2,
        // Per-teller windows (AVOND on its own, WEEKEND+FEESTDAG pooled
        // together) - only present on a period opened or regenerated after
        // this existed. Omitted entirely when neither is set, which keeps
        // solver/main.py's plain pooled window_weeks in effect for a period
        // frozen before then. When one is set, both go, as
        // resolveWindowWeeks reads them - the solver reads a missing one as
        // 0 (no window at all, and no floor between avond- and
        // weekenddiensten), while the publication check, pick lists and
        // swap warnings fall back to windowWeeks for it (audit 7).
        ...(typeof config.windowWeeksAvond === 'number' || typeof config.windowWeeksWeekendFeestdag === 'number'
          ? {
              window_weeks_avond: resolveWindowWeeks(config).avond,
              window_weeks_weekend_feestdag: resolveWindowWeeks(config).weekendFeestdag,
            }
          : {}),
        band_avond: bands.AVOND,
        band_weekend: bands.WEEKEND,
        band_feestdag: bands.FEESTDAG,
        distribution_mode: (config.distributionMode as string) || 'GELIJK',
        soft_block_penalty:
          typeof config.softBlockPenalty === 'number' ? config.softBlockPenalty : 1.0,
        band_deviation_penalty: Array.isArray(config.bandDeviationPenalty)
          ? (config.bandDeviationPenalty as number[])
          : [5.0],
        band_deviation_multiplier:
          typeof config.bandDeviationMultiplier === 'number' ? config.bandDeviationMultiplier : 1.0,
        // Only enforced when a period's ruleset explicitly set it - unlike
        // window_weeks this is a brand new rule, not a replacement for an
        // existing default, so an unconfigured period must see no change.
        holiday_spread_weeks:
          typeof config.holidaySpreadWithinPeriod === 'number'
            ? Math.round(config.holidaySpreadWithinPeriod)
            : 0,
        // Solver objective weights - see solver/main.py's RuleSet for the
        // matching Python defaults these fall back to (1000.0 / 0.5 / 0.3).
        shortfall_weight:
          typeof config.shortfallWeight === 'number' ? config.shortfallWeight : 1000.0,
        band_imbalance_weight:
          typeof config.bandImbalanceWeight === 'number' ? config.bandImbalanceWeight : 0.5,
        preference_reward_weight:
          typeof config.preferenceRewardWeight === 'number' ? config.preferenceRewardWeight : 0.3,
        // POST /solve's RuleSet.objective_mode only ever knows 'weighted'
        // or 'lexicographic' - 'multi_start' ("Herhaalplanner") and
        // 'randomized' ("Gerandomiseerde planner") are Next.js-side
        // concepts, see objectiveModeConfig/solverObjectiveMode below:
        // 'multi_start' repeats 'lexicographic' solves with a different
        // random_seed each time and keeps the best; 'randomized' doesn't
        // call /solve at all (see runMultiStart's endpointPath), so this
        // field is simply unused whenever objectiveModeConfig is
        // 'randomized'.
        objective_mode: solverObjectiveMode,
      },
      balances,
      prior_assignments: priorAssignmentRows.map((r) => ({
        person_id: r.person_id,
        datum: r.datum,
        teller: r.teller,
      })),
      manual_assignments: manualAssignmentRows.map((r) => ({
        person_id: r.person_id,
        datum: r.datum,
        teller: r.teller,
      })),
      participation_factors: participationFactors,
      // Feestdagdiensten over the years: per member their fair share of
      // this period's plus what they are behind from earlier periods
      // (lib/feestdagHistory.ts). The number counts, not which feestdag.
      feestdag_targets: feestdagTargets(periodId),
      coverage_factors: coverageFactors,
      band_overrides: bandOverrides,
      ...(zoektijd !== undefined ? { time_limit_seconds: zoektijd } : {}),
    };

    // Call solver service. Not fetch(): see lib/solverClient.ts for why -
    // in short, undici's default 300s headers timeout sits below the 600s
    // a planner can legitimately ask the solver to run for.
    //
    // The extra 5 minutes on top of the requested search time is
    // deliberately generous, not a tight estimate: CP-SAT's
    // max_time_in_seconds only bounds the *search* - building the model
    // itself (one variable per person×slot, plus every window/band/
    // holiday constraint, all in a Python loop - see solver/solver.py's
    // build_model) is unbounded by that parameter and scales with pool
    // and period size. Verified live against this app's own seed data
    // (31 people, 22 weeks): a real solve overran a 30s-over-limit
    // buffer and got killed here mid-response even though the solver had
    // actually finished and answered successfully - a slow-but-legitimate
    // solve must never be mistaken for a dead connection.
    const solverUrl = process.env.SOLVER_URL || 'http://solver:8000';
    const solverTimeoutMs = (zoektijd ?? 120) * 1000 + 300_000;

    let solverOutput: SolverUitvoer;
    let attemptsTried: number | undefined;
    let stoppedReason: RosterGenerationStoppedReason | undefined;

    const maxAttempts =
      typeof config.maxAttempts === 'number' && Number.isFinite(config.maxAttempts) && config.maxAttempts >= 1
        ? Math.floor(config.maxAttempts)
        : 100;

    if (objectiveModeConfig === 'multi_start' || objectiveModeConfig === 'randomized') {
      const multiStart = await runMultiStart({
        jobId,
        solverUrl,
        endpointPath: objectiveModeConfig === 'randomized' ? '/solve-greedy' : '/solve',
        solverInput,
        extraAttemptFields: objectiveModeConfig === 'randomized' ? { variant: randomizedVariant } : undefined,
        timeoutMs: solverTimeoutMs,
        maxAttempts,
      });

      if (!multiStart.ok) {
        zetFactorenTerug(periodId, factorenVoor);
        failRosterGenerationJob(jobId, multiStart.message, multiStart.status);
        return;
      }

      solverOutput = multiStart.output;
      attemptsTried = multiStart.attemptsTried;
      stoppedReason = multiStart.stoppedReason;
    } else {
      const result = await callSolver(solverUrl, '/solve', solverInput, solverTimeoutMs);
      if (!result.ok) {
        zetFactorenTerug(periodId, factorenVoor);
        failRosterGenerationJob(jobId, result.message, result.status);
        return;
      }
      solverOutput = result.output;
    }

    // The solver call above is async and yields the event loop, so a second
    // "generate roster" request (double-click, two tabs) can reach this
    // point concurrently with the same pre-fetch period.status/row_version
    // in hand. Re-check both, atomically with the writes below, and bail
    // out if either moved since we read them - otherwise this request's
    // clearSolverAssignments() would silently wipe the other request's
    // freshly-inserted SOLVER rows.
    const applyGeneratedRoster = db.transaction(() => {
      const current = db
        .prepare('SELECT status, row_version, verwijderd_op FROM dienstrooster_schedule_period WHERE id = ?')
        .get(periodId) as { status: string; row_version: number; verwijderd_op: string | null } | undefined;

      // Moved to the prullenbak (which bumps no row_version) or purged while the solver ran: nothing is
      // written into a period that is on its way out (docs/development/periods.md).
      if (!current || current.verwijderd_op !== null) {
        return { conflict: true, assignmentCount: 0, rowVersion: period.row_version };
      }
      if (current.status !== period.status || current.row_version !== period.row_version) {
        return { conflict: true, assignmentCount: 0, rowVersion: current.row_version };
      }

      // Clear this period's previous solver attempt (a regenerate replaces
      // it) - but never touch MANUAL/OVERRIDE rows, and the slots they cover
      // were already excluded from the solver's input above, so there's no
      // conflict when inserting the fresh results below.
      // From GESLOTEN (the first generation, or the first since the roster was removed) the hand rows of now
      // are the vooraf-afspraken and are laid down; a roster generated again goes back to them first, which
      // takes what was changed by hand after generation away (2.19.0, lib/voorafAfspraken.ts).
      if (period.status === 'GESLOTEN') {
        clearSolverAssignments(periodId);
        legVoorafVast(periodId);
      } else {
        herstelNaarVooraf(periodId);
      }
      // The last "ongedaan maken" belongs to the roster this one replaces,
      // as with "Rooster verwijderen" and "Terug naar open" (audit 10).
      clearPendingUndo(periodId);
      // So do the agreements about its diensten (docs/overname-plan.md).
      verwijderAfspraken(periodId);

      // Store assignments using raw SQL
      let assignmentCount = 0;
      const insertStmt = db.prepare(
        `INSERT INTO dienstrooster_assignment
         (id, schedule_version_id, person_id, slot_id, bron, row_version, aangemaakt_op)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      );

      for (const assign of solverOutput.assignments) {
        insertStmt.run(
          uuid(),
          periodId,
          assign.person_id,
          assign.slot_id,
          'SOLVER',
          1,
          now
        );
        assignmentCount++;
      }

      // Update period status to GEGENEREERD (matches the PeriodStatus enum -
      // publish and manual-assign both gate on this exact value)
      db.prepare(
        `UPDATE dienstrooster_schedule_period
         SET status = ?, row_version = row_version + 1
         WHERE id = ?`
      ).run('GEGENEREERD', periodId);
      if (regels) {
        db.prepare('UPDATE dienstrooster_schedule_period SET bevroren_ruleset_json = ? WHERE id = ?').run(period.bevroren_ruleset_json, periodId);
        writeAuditLog({
          actorId,
          entiteit: 'period',
          entiteitId: periodId,
          actie: 'UPDATE',
          oud: { status: period.status, ruleset: regels.oud },
          nieuw: { wijziging: 'regels gewijzigd', status: 'GEGENEREERD', ruleset: regels.nieuw },
        });
      }

      // Re-read rather than compute (period.row_version + 1): this is the
      // value the client needs to hand back on its *next* call (a
      // regenerate, or "langer proberen" after a FEASIBLE result) so that
      // call's own optimistic-lock check doesn't spuriously 409 against a
      // version this same request already moved past.
      const updated = db
        .prepare('SELECT row_version FROM dienstrooster_schedule_period WHERE id = ?')
        .get(periodId) as { row_version: number };

      return { conflict: false, assignmentCount, rowVersion: updated.row_version };
    });

    const { conflict, assignmentCount, rowVersion } = applyGeneratedRoster();

    if (conflict) {
      zetFactorenTerug(periodId, factorenVoor);
      failRosterGenerationJob(
        jobId,
        'Deze periode is ondertussen door een andere actie gewijzigd. Ververs de pagina en probeer opnieuw.',
        409
      );
      return;
    }

    // Enrich the solver's bare slot IDs with what the planner actually
    // needs to see to fill a gap by hand: date and shift type.
    // And why it stayed empty, where that is certain: nobody is a member on
    // that date (Geldig vanaf/tot), or every member blocked it. Otherwise
    // the streefbereik or the window held everyone back (bereik_tekort says
    // which). A planner whose memberships ended halfway the period saw 160
    // empty shifts with every planner and window and no hint why.
    const slotById = new Map(slots.map((s) => [s.id, s]));
    const blocked = new Set(
      Object.entries(personPreferences).flatMap(([person, prefs]) =>
        prefs.filter((p) => p.blocking_level === 'ABSOLUUT').map((p) => `${person}|${p.slot_id}`)
      )
    );
    const unfilledSlots = (solverOutput.diagnostics.unfilled_slots || []).map(
      (u: { slot_id: string; shortfall: number }) => {
        const slot = slotById.get(u.slot_id);
        const leden = slot ? people.filter((p) => coversDate(windows.get(p), slot.datum)) : [];
        const reden: 'GEEN_LID' | 'IEDEREEN_GEBLOKKEERD' | null = !slot
          ? null
          : leden.length === 0
            ? 'GEEN_LID'
            : leden.every((p) => blocked.has(`${p}|${slot.id}`))
              ? 'IEDEREEN_GEBLOKKEERD'
              : null;
        return {
          slot_id: u.slot_id,
          shortfall: u.shortfall,
          datum: slot?.datum ?? null,
          teller: slot?.teller ?? null,
          reden,
        };
      }
    );

    // Log audit entry
    db.prepare(
      `INSERT INTO dienstrooster_audit_log
       (id, actor_id, entiteit, entiteit_id, actie, oud_json, nieuw_json, tijdstip)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      uuid(),
      actorId,
      'schedule_period',
      periodId,
      'GENERATE_ROSTER',
      JSON.stringify({ status: period.status }),
      JSON.stringify({
        status: 'GEGENEREERD',
        assignments_created: assignmentCount,
        unfilled_slots: unfilledSlots.length,
        cost: solverOutput.diagnostics.total_cost,
      }),
      now
    );

    completeRosterGenerationJob(jobId, {
      assignments_created: assignmentCount,
      unfilled_slots: unfilledSlots,
      fully_covered: unfilledSlots.length === 0,
      bereik_tekort: bereikTekort,
      deels_lid: deelsLid,
      cost: solverOutput.diagnostics.total_cost,
      violations: solverOutput.diagnostics.violations,
      time_seconds: solverOutput.diagnostics.time_seconds,
      solver_status: solverOutput.diagnostics.solver_status,
      // So the caller (RosterGenerationDialog) can track the period's
      // real current row_version - this handler bumps it once more on
      // top of any ruleset PATCH the dialog already did, so the
      // dialog's own pre-generate value is stale the moment this
      // response lands. Without this, a second generate in the same
      // dialog session (regenerate, or "langer proberen") sends a
      // version that's already one behind and gets rejected with a
      // conflict that has nothing to do with anyone else editing it.
      row_version: rowVersion,
      ...(attemptsTried !== undefined ? { attempts_tried: attemptsTried } : {}),
      ...(stoppedReason !== undefined ? { stopped_reason: stoppedReason } : {}),
    });
  } catch (error) {
    const code = errorReference();
    console.error(`[generate-roster] foutcode ${code}`, error);
    zetFactorenTerug(periodId, factorenVoor);
    failRosterGenerationJob(jobId, internalErrorMessage(code));
  }
}

// ============================================================================
// Solver call + multi-start orchestration ("Herhaalplanner" and
// "Gerandomiseerde planner")
// ============================================================================

type SolverCallResult = { ok: true; output: SolverUitvoer } | { ok: false; message: string; status: number };

/**
 * One POST to the solver (path is '/solve' for the CP-SAT models,
 * '/solve-greedy' for the "Gerandomiseerde planner" - see
 * solver/greedy.py), translated into a client-safe Dutch outcome. Shared
 * by the plain single-solve path and each attempt of runMultiStart below,
 * so both report failures identically.
 */
async function callSolver(
  solverUrl: string,
  path: '/solve' | '/solve-greedy',
  solverInput: unknown,
  timeoutMs: number,
  signal?: AbortSignal
): Promise<SolverCallResult> {
  let solverResponse: Awaited<ReturnType<typeof postJson>>;
  try {
    solverResponse = await postJson(`${solverUrl}${path}`, solverInput, timeoutMs, signal);
  } catch (error) {
    // A cancel by the planner is the caller's to handle; a lost connection is told as what it is.
    if (error instanceof Error && error.name === 'AbortError') throw error;
    const verbinding = solverVerbindingsFout(error);
    if (!verbinding) throw error;
    console.error(`[generate-roster] verbinding met de solver op ${solverUrl} mislukt`, error);
    return { ok: false, ...verbinding };
  }

  if (!solverResponse.ok) {
    const error = await solverResponse.text();
    // Never forward the solver's raw response (stack traces, internal
    // exception text) to the client - log it server-side and return a
    // generic, client-safe Dutch message instead, per CLAUDE.md.
    console.error('[generate-roster] solver error', error);
    return {
      ok: false,
      message: 'De solver kon geen rooster genereren. Probeer het opnieuw of neem contact op met de beheerder.',
      status: 500,
    };
  }

  const output: SolverUitvoer = await solverResponse.json();

  if (!output.success) {
    // Capacity and band limits are soft constraints (see solver/constraints.py),
    // so the solver almost always returns a best-effort roster even when
    // there aren't enough people - this only fires when no assignment at
    // all is possible without breaking a hard rule (ABSOLUUT block,
    // window rule), or the solver genuinely errored. A real business
    // outcome, not a server fault, so 422 rather than 500.
    //
    // output.message is English and, for a genuine failure, was never
    // actually a useful explanation ("Solve did not succeed (status:
    // INFEASIBLE)") - never forward it directly, per CLAUDE.md.
    const status = output.diagnostics?.solver_status;
    const statusExplanation: Record<string, string> = {
      INFEASIBLE: 'Er is geen enkele geldige indeling mogelijk binnen de harde regels (bijv. geblokkeerde dagen of het minimumvenster tussen diensten). Versoepel de instellingen of vraag deelnemers hun blokkades te herzien.',
      UNKNOWN: 'De solver kon binnen de tijdslimiet geen oplossing vinden. Probeer het opnieuw. Blijft dit gebeuren, versoepel dan de instellingen.',
      ERROR: 'Er is een onverwachte fout opgetreden in de solver.',
    };
    const message = statusExplanation[status] || 'De solver kon geen rooster genereren. Probeer het opnieuw of neem contact op met de beheerder.';
    return { ok: false, message, status: 422 };
  }

  return { ok: true, output };
}

type MultiStartResult =
  | { ok: true; output: SolverUitvoer; attemptsTried: number; stoppedReason: RosterGenerationStoppedReason }
  | { ok: false; message: string; status: number };

/**
 * Shared multi-attempt loop behind both "Herhaalplanner" (endpointPath
 * '/solve', a plain 'lexicographic' solve with a different CP-SAT
 * random_seed each attempt) and "Gerandomiseerde planner" (endpointPath
 * '/solve-greedy', a greedy construction attempt with a different
 * random_seed each time - see solver/greedy.py). Both repeat up to
 * maxAttempts times and keep the best result found (see isBetterRoster) -
 * the ranking is identical either way since both endpoints return
 * diagnostics in the same shape. Stops early the moment an attempt is
 * "perfect" (isPerfectRoster), or when the job's cancellation flag is set
 * (checked before every new attempt, and via the AbortController
 * registered for whichever attempt is currently in flight) - either of
 * those, like reaching maxAttempts, just ends the loop with whatever was
 * best so far; only having *no* successful attempt at all is a failure.
 */
async function runMultiStart(args: {
  jobId: string;
  solverUrl: string;
  endpointPath: '/solve' | '/solve-greedy';
  solverInput: SolverInvoer;
  // Merged onto the top-level request body for every attempt - e.g.
  // { variant: 'dagen' } for the greedy endpoint. Undefined for
  // "Herhaalplanner", which needs nothing beyond the per-attempt
  // random_seed already added below.
  extraAttemptFields?: Record<string, unknown>;
  timeoutMs: number;
  maxAttempts: number;
}): Promise<MultiStartResult> {
  const { jobId, solverUrl, endpointPath, solverInput, extraAttemptFields, timeoutMs, maxAttempts } = args;

  let best: SolverUitvoer | null = null;
  let attemptsTried = 0;
  let stoppedReason: RosterGenerationStoppedReason = 'max_attempts';

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    if (isRosterGenerationJobCancelRequested(jobId)) {
      stoppedReason = 'cancelled';
      break;
    }

    updateRosterGenerationJobProgress(jobId, {
      attempt,
      maxAttempts,
      bestSoFar: best
        ? {
            unfilled_slots: best.diagnostics.unfilled_slots.length,
            max_band_deviation: best.diagnostics.max_band_deviation ?? 0,
          }
        : null,
    });

    const controller = new AbortController();
    setRosterGenerationJobAbortController(jobId, controller);

    // random_seed is a signed int32 field on both endpoints - well within
    // Math.random()'s usable range, and doesn't need to be
    // cryptographically random, only different per attempt.
    const attemptInput = {
      ...solverInput,
      ...extraAttemptFields,
      rules: { ...solverInput.rules, random_seed: Math.floor(Math.random() * 2_147_483_647) },
    };

    let result: SolverCallResult;
    try {
      result = await callSolver(solverUrl, endpointPath, attemptInput, timeoutMs, controller.signal);
    } catch (err) {
      if (err instanceof Error && err.name === 'AbortError') {
        stoppedReason = 'cancelled';
        break;
      }
      throw err;
    }

    attemptsTried = attempt;

    if (!result.ok) {
      if (!best && attempt === 1) {
        // Feasibility doesn't depend on random_seed - if the very first
        // attempt can't find any valid assignment at all, every remaining
        // attempt would fail identically. Fail now instead of burning
        // through up to maxAttempts calls for nothing.
        return { ok: false, message: result.message, status: result.status };
      }
      // A later attempt failing (a transient solver hiccup) shouldn't
      // discard whatever was already found - skip it and keep going.
      console.error(`[generate-roster] multi-start poging ${attempt} (${endpointPath}) mislukt`, result.message);
      continue;
    }

    if (!best || isBetterRoster(result.output.diagnostics, best.diagnostics)) {
      best = result.output;
    }

    if (isPerfectRoster(result.output.diagnostics)) {
      stoppedReason = 'perfect';
      break;
    }
  }

  if (!best) {
    return stoppedReason === 'cancelled'
      ? { ok: false, message: 'Genereren geannuleerd voordat er een bruikbaar rooster was gevonden.', status: 400 }
      : { ok: false, message: 'De solver kon in geen van de pogingen een rooster genereren.', status: 422 };
  }

  return { ok: true, output: best, attemptsTried, stoppedReason };
}
