/**
 * Pre-publication validation.
 *
 * Publishing is the moment a roster becomes real to staff: the period is
 * frozen and every pool member is notified that these are their shifts. So
 * the same checks the planner sees in the dialog have to hold on the server
 * too - the dialog's disabled button is a convenience, not a guarantee, and
 * a direct POST to /publish bypassed it entirely (verified: it published a
 * roster with zero assignments and notified everyone).
 *
 * Shared by the publication-check endpoint and the publish route so the two
 * can never disagree about what "ready" means.
 *
 * Two different kinds of problem live here, and they used to all be treated
 * the same way (`issues`, hard-blocking `valid = false`):
 *
 *   - `issues` - the roster is genuinely not finished: slots nobody was
 *     assigned to. Publishing stays blocked until these are actually fixed.
 *   - `warnings` - a rule the roster deliberately breaks, on a planner's own
 *     say-so. The solver itself can never produce an ABSOLUUT violation or a
 *     window-rule violation - both are hard constraints on its side - so
 *     finding one here means a planner manually overrode it (manual-assign
 *     explicitly allows that, "in consultation with the person taking the
 *     shift" - see lib/windowRule.ts and the manual-assign route), or, for
 *     the window rule, two participants agreed to a swap that puts one of
 *     them two shifts close together (their own call - see
 *     lib/swapWindowRule.ts). Blocking
 *     publication on the same override the planner just made on purpose was
 *     a contradiction: there was no way to ship a roster that used that
 *     override at all. These require explicit confirmation
 *     (`requiresConfirmation`) before /publish will proceed, but do not by
 *     themselves make `valid` false.
 *
 *     A band violation (someone outside their streefbereik) belongs here
 *     too, not in `issues` - and for a similar, if not identical, reason.
 *     The band's upper bound genuinely is a hard constraint on the solver's
 *     side (MAX_BAND_OVERSHOOT = 0, solver/constraints.py), so going over
 *     max can only come from a manual override afterward, same as an
 *     ABSOLUUT or window-rule violation. Going under the minimum is
 *     different again: the solver leaves `under` fully soft on purpose
 *     ("a hard minimum could make the whole model infeasible outright when
 *     demand and supply don't line up", per that same file) - so a roster
 *     can legitimately come straight out of the solver with someone short
 *     of their target, when there simply isn't enough coverage to go
 *     around. Either way, a planner may have a real reason to ship the
 *     roster anyway (nobody else available, a promise to make it up next
 *     period) - and until now there was no way to do that at all, only to
 *     go back and reassign shifts by hand until the numbers lined up.
 */

import { bereikKort } from '@/lib/streefbereikPerPersoon';
import { overnameVerschil } from '@/lib/overname';
import { db } from '@/db/client';
import {
  TELLERS,
  computeMemberTargets,
  countSlotsByTeller,
  loadPeriodMembers,
  resolvePeriodBands,
  resolveRulesetConfig,
  resolveWindowWeeks,
  type BandsByTeller,
} from '@/lib/rosterBands';
import { getFellowIds } from '@/lib/fellows';
import { countWindowRuleViolations } from '@/lib/windowRule';
import { formatSwapDate } from './swapMailDetails';
import { dienstenOpLaatVerlof } from './verlofNaSluiten';

export interface PublicationCheckResult {
  valid: boolean;
  requiresConfirmation: boolean;
  issues: string[];
  warnings: string[];
  checks: {
    slots_filled: boolean;
    no_hard_blocking: boolean;
    band_compliance: boolean;
    window_compliance: boolean;
  };
  bands: BandsByTeller;
  totals: {
    total_slots: number;
    assigned_slots: number;
    people_affected: number;
  };
}

interface PeriodRow {
  id: string;
  pool_id: string;
  start_datum: string;
  eind_datum: string;
  bevroren_ruleset_json: string | null;
}

/** "staf03 op 12 maart 2027, ..." for the first five. */
const voorbeelden = (diensten: Array<{ codenaam: string; datum: string }>) =>
  diensten.slice(0, 5).map((r) => `${r.codenaam} op ${formatSwapDate(r.datum)}`).join(', ') + (diensten.length > 5 ? ' en meer' : '');

export function runPublicationCheck(period: PeriodRow): PublicationCheckResult {
  const periodId = period.id;
  const issues: string[] = [];
  const warnings: string[] = [];

  const slots = db
    .prepare('SELECT COUNT(*) as count FROM dienstrooster_shift_slot WHERE period_id = ?')
    .get(periodId) as { count: number };
  const assignedSlots = db
    .prepare('SELECT COUNT(*) as count FROM dienstrooster_assignment WHERE schedule_version_id = ?')
    .get(periodId) as { count: number };

  const slotsFilled = slots.count === assignedSlots.count;
  if (!slotsFilled) {
    issues.push(`Nog niet alle diensten zijn ingedeeld (${assignedSlots.count} van ${slots.count} ingevuld)`);
  }

  // Someone on a day they don't take part (after Geldig tot, before Geldig
  // vanaf). The solver and every manual path refuse this now, so it only
  // happens when the membership changed after the roster was made - the
  // shift is effectively unmanned, so it blocks like an empty one.
  const outsideMembership = (
    db
      .prepare(
        `SELECT p.codenaam, s.datum FROM dienstrooster_assignment a
         JOIN dienstrooster_shift_slot s ON s.id = a.slot_id
         JOIN dienstrooster_person p ON p.id = a.person_id
         JOIN dienstrooster_schedule_period sp ON sp.id = a.schedule_version_id
         WHERE a.schedule_version_id = ?
           AND NOT EXISTS (
             SELECT 1 FROM dienstrooster_pool_membership pm
             WHERE pm.pool_id = sp.pool_id AND pm.person_id = a.person_id
               AND pm.geldig_vanaf <= s.datum AND pm.geldig_tot >= s.datum
           )
         ORDER BY s.datum`
      )
      .all(periodId) as Array<{ codenaam: string; datum: string }>
  );
  if (outsideMembership.length > 0) {
    issues.push(
      `${outsideMembership.length} ${outsideMembership.length === 1 ? 'dienst staat' : 'diensten staan'} bij iemand die ` +
        `die dag niet meer of nog niet meedoet (${voorbeelden(outsideMembership)}). ` +
        `Geef die diensten aan een ander.`
    );
  }

  const blockingViolations = db
    .prepare(
      `SELECT COUNT(*) as count FROM dienstrooster_assignment a
       JOIN dienstrooster_availability av ON a.person_id = av.person_id AND a.slot_id = av.slot_id
       WHERE a.schedule_version_id = ? AND av.blocking_level = 'ABSOLUUT'`
    )
    .get(periodId) as { count: number };

  if (blockingViolations.count > 0) {
    // A warning, not an issue: the solver can never produce this (ABSOLUUT
    // is a hard constraint on its side), so every one of these is a
    // planner's own deliberate manual-assign override, already made and
    // already in the audit trail. Blocking publication on it would mean
    // that override could never actually be shipped.
    warnings.push(
      `${blockingViolations.count === 1 ? '1 toewijzing staat' : `${blockingViolations.count} toewijzingen staan`} op een dag die geblokkeerd is voor die persoon. ` +
        `Controleer of dit bewust is afgesproken met ${blockingViolations.count === 1 ? 'de betrokkene' : 'de betrokkenen'}.`
    );
  }

  // Leave and part-time days entered too late are not in the period, so nothing above counts them (2.27.0).
  const laatVerlof = dienstenOpLaatVerlof(periodId);
  if (laatVerlof.length > 0) {
    warnings.push(
      `${laatVerlof.length === 1 ? '1 dienst staat' : `${laatVerlof.length} diensten staan`} op een dag met afwezigheid of deeltijd ` +
        `die te laat is opgegeven (${voorbeelden(laatVerlof)}). Bij het genereren telde die niet mee. ` +
        `Geef ${laatVerlof.length === 1 ? 'die dienst' : 'die diensten'} aan een ander of controleer of dit zo is afgesproken.`
    );
  }

  const windowViolations = countWindowRuleViolations(periodId, resolveWindowWeeks(resolveRulesetConfig(period)));
  if (windowViolations > 0) {
    // Same reasoning as the ABSOLUUT check above: the solver never breaks
    // the window rule, so a violation here is a deliberate choice - a
    // planner's manual-assign override, or a swap two participants agreed
    // to themselves (see lib/swapWindowRule.ts).
    warnings.push(
      `${windowViolations}x staat iemand twee diensten binnen het venster van elkaar. ` +
        `Controleer of dit bewust is afgesproken met de betrokkenen.`
    );
  }

  // Band compliance, per counter, against this period's own frozen ruleset.
  // Counting a person's assignments across all counters and comparing that
  // total against a single band mixes three unrelated quotas.
  //
  // Each person's target comes from computeMemberTargets - the same scaling
  // the solver applies (coverage always, deelnamefactor under NAAR_RATO,
  // ledger delta, a fellow's weekend). Comparing against the flat band
  // instead flagged every part-timer under NAAR_RATO, and would flag every
  // fellow for having no weekend shifts.
  // One per person, all their memberships in the period together.
  const members = loadPeriodMembers(period);

  const config = resolveRulesetConfig(period);
  const fellows = getFellowIds(periodId);
  const bands = resolvePeriodBands(
    config,
    countSlotsByTeller(periodId),
    members,
    fellows,
    typeof config.distributionMode === 'string' ? config.distributionMode : 'GELIJK'
  );
  const bandsZonderFellows = resolvePeriodBands(
    config,
    countSlotsByTeller(periodId),
    members,
    new Set(),
    typeof config.distributionMode === 'string' ? config.distributionMode : 'GELIJK'
  );
  const targets = computeMemberTargets(periodId);
  const naarRato = config.distributionMode === 'NAAR_RATO';

  const perPerson = db
    .prepare(
      `SELECT a.person_id, st.teller, COUNT(*) as count
       FROM dienstrooster_assignment a
       JOIN dienstrooster_shift_slot s ON s.id = a.slot_id
       JOIN dienstrooster_shift_type st ON st.id = s.shift_type_id
       WHERE a.schedule_version_id = ?
       GROUP BY a.person_id, st.teller`
    )
    .all(periodId) as Array<{ person_id: string; teller: string; count: number }>;

  const counts = new Map<string, number>();
  for (const row of perPerson) counts.set(`${row.person_id}|${row.teller}`, row.count);
  // Agreed when it was taken over, in a roster that was definitief before (lib/overname.ts).
  for (const [key, v] of overnameVerschil(periodId)) counts.set(key, (counts.get(key) ?? 0) + v.telling);

  // Everyone in the pool, not just people who already have an assignment -
  // somebody scheduled zero times is exactly what a band's lower bound is for.
  let bandViolations = 0;
  let anyPartialCoverage = false;
  for (const member of members) {
    if (member.dekking < 1) anyPartialCoverage = true;
    const target = targets.get(member.id);
    if (!target) continue;
    for (const teller of TELLERS) {
      const { min, max } = target[teller];
      const count = counts.get(`${member.id}|${teller}`) || 0;
      if (count < min || count > max) bandViolations++;
    }
  }

  if (bandViolations > 0) {
    const scalingNotes = [
      anyPartialCoverage ? 'Voor wie een deel van de periode meedraait, is het bereik automatisch naar rato verlaagd.' : null,
      naarRato ? 'Bij naar-rato-verdeling is het bereik geschaald naar ieders deelnamefactor.' : null,
      // A member who is a fellow, as resolvePeriodBands counts them: the
      // tick stays when someone's membership moves off the period.
      // "verhoogd" only when it was: a configured weekend band stays as it is (2.5.0).
      members.some((m) => fellows.has(m.id))
        ? bands.WEEKEND[1] !== bandsZonderFellows.WEEKEND[1] || bands.WEEKEND[0] !== bandsZonderFellows.WEEKEND[0]
          ? 'Fellows tellen niet mee voor de weekenden. Het weekendbereik van de anderen is daarom verhoogd.'
          : 'Fellows tellen niet mee voor de weekenden.'
        : null,
    ].filter((note): note is string => note !== null);

    // A warning, not an issue: going over the band max can only be a
    // deliberate manual override (the solver itself never assigns past
    // it), and going under the min can be a genuine, unavoidable solver
    // outcome when there simply isn't enough coverage to go around (see
    // this module's own doc comment) - either way, blocking publication
    // outright leaves no way to ship the roster except reassigning shifts
    // by hand until the numbers line up, even when a planner has already
    // decided that's not worth it (nobody else available, made up next
    // period, etc.).
    warnings.push(
      // "2 of 3" as everywhere else, not "2 tot 3" (2.6.1), and named as the period's: someone there part of it, a
      // part-timer under naar rato or a saldo has a band of their own (the notes below, the tab Dienstdoende).
      `${bandViolations}x valt een persoon buiten het streefbereik voor een diensttype ` +
        `(bereik van de periode: avond ${bereikKort(...bands.AVOND)}, ` +
        `weekend ${bereikKort(...bands.WEEKEND)}, ` +
        `feestdag ${bereikKort(...bands.FEESTDAG)}; ieders eigen bereik staat bij Dienstdoende).` +
        (scalingNotes.length > 0 ? ` ${scalingNotes.join(' ')}` : '') +
        ` Controleer of dit bewust is. Is het dat niet, pas dan het streefbereik aan bij de instellingen ` +
        `van deze periode of wissel handmatig wie welke dienst draait.`
    );
  }

  return {
    valid: issues.length === 0,
    requiresConfirmation: warnings.length > 0,
    issues,
    warnings,
    checks: {
      slots_filled: slotsFilled,
      no_hard_blocking: blockingViolations.count === 0,
      band_compliance: bandViolations === 0,
      window_compliance: windowViolations === 0,
    },
    bands,
    totals: {
      total_slots: slots.count,
      assigned_slots: assignedSlots.count,
      people_affected: members.length,
    },
  };
}
