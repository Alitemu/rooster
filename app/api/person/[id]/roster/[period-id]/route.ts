/**
 * GET /api/person/[id]/roster/[period-id]
 *
 * Get personal roster for a period (only after PUBLISHED).
 * Shows assignments with details and saldo impact.
 */

import { NextRequest, NextResponse } from 'next/server';
import { db } from '@/db/client';
import { getAuthContextFromRequest, personAccessDenial } from '@/lib/auth-context';
import { aiosPersonDenial } from '@/lib/aiosPeriod';
import { periodUsableFor } from '@/lib/periodAccess';
import { internalErrorResponse } from '@/lib/api-errors';
import { computeMemberTargets, TELLERS, type Teller } from '@/lib/rosterBands';
import { overnameVerschil } from '@/lib/overname';
import { overnameKort } from '@/lib/overnameKeuze';

export async function GET(
  request: NextRequest,
  props: { params: Promise<{ id: string; 'period-id': string }> }
) {
  const params = await props.params;
  try {
    const personId = params.id;
    const periodId = params['period-id'];

    const auth = getAuthContextFromRequest(request);
    const denied = personAccessDenial(auth, personId) ?? aiosPersonDenial(personId);
    if (denied) return denied;

    // Verify person exists
    const person = db
      .prepare('SELECT * FROM dienstrooster_person WHERE id = ?')
      .get(personId) as any;

    if (!person) {
      return NextResponse.json(
        { success: false, error: 'Persoon niet gevonden' },
        { status: 404 }
      );
    }

    // Verify period exists and is published
    const period = db
      .prepare('SELECT * FROM dienstrooster_schedule_period WHERE id = ?')
      .get(periodId) as any;

    // Gone for its participants once in the prullenbak, like the colleagues'
    // roster next to it (lib/periodAccess.ts, audit 13).
    if (!period || !periodUsableFor(auth!, personId, period)) {
      return NextResponse.json(
        { success: false, error: 'Periode niet gevonden' },
        { status: 404 }
      );
    }

    if (period.status !== 'GEPUBLICEERD') {
      return NextResponse.json(
        { success: false, error: 'Rooster is nog niet gepubliceerd' },
        { status: 403 }
      );
    }

    // Get person's assignments (joined to shift_type for the teller -
    // shift_type_id is a UUID, not one of the AVOND/WEEKEND/FEESTDAG counters)
    const assignments = db
      .prepare(
        `SELECT
          a.id,
          a.slot_id,
          s.datum,
          s.iso_jaar,
          s.iso_week,
          s.shift_type_id,
          st.teller,
          a.aangemaakt_op
         FROM dienstrooster_assignment a
         JOIN dienstrooster_shift_slot s ON a.slot_id = s.id
         JOIN dienstrooster_shift_type st ON st.id = s.shift_type_id
         WHERE a.schedule_version_id = ? AND a.person_id = ?
         ORDER BY s.datum ASC`
      )
      .all(periodId, personId) as any[];

    // Count by shift type
    const byShiftType: Record<string, number> = {
      AVOND: 0,
      WEEKEND: 0,
      FEESTDAG: 0,
    };

    for (const a of assignments) {
      if (byShiftType.hasOwnProperty(a.teller)) {
        byShiftType[a.teller]++;
      }
    }

    // Get ledger balance for this period
    const ledger = db
      .prepare(
        `SELECT teller, SUM(delta) as total
         FROM dienstrooster_ledger_entry
         WHERE geldt_voor_periode_id = ? AND person_id = ?
         GROUP BY teller`
      )
      .all(periodId, personId) as any[];

    const balances: Record<string, number> = {
      AVOND: 0,
      WEEKEND: 0,
      FEESTDAG: 0,
    };

    for (const entry of ledger) {
      balances[entry.teller] = entry.total || 0;
    }

    // The target band shown to the participant must be the exact same one
    // the solver actually enforced when building this roster - not a
    // separately-eyeballed number that could quietly disagree with it.
    // computeMemberTargets applies the same per-person scaling, ledger
    // delta and fellow weekend rule as the solver input.
    const target = computeMemberTargets(periodId).get(personId);
    const targetBands: Record<Teller, { min: number; max: number; fellow: boolean }> = {
      AVOND: { min: 0, max: 0, fellow: false },
      WEEKEND: { min: 0, max: 0, fellow: false },
      FEESTDAG: { min: 0, max: 0, fellow: false },
    };
    if (target) {
      for (const teller of TELLERS) targetBands[teller] = { ...target[teller] };
    }

    // Taken over or given by agreement: the count above is who does the dienst, so say that it is settled (2.30.0).
    const verschil = overnameVerschil(periodId);
    const overnames = Object.fromEntries(TELLERS.map((t) => [t, overnameKort(verschil.get(`${personId}|${t}`)?.telling ?? 0)]));

    return NextResponse.json({
      success: true,
      data: {
        person: {
          id: personId,
          codenaam: person.codenaam,
        },
        period: {
          id: periodId,
          naam: period.naam,
          start_datum: period.start_datum,
          eind_datum: period.eind_datum,
          gepubliceerd_op: period.gepubliceerd_op,
          definitief_op: period.definitief_op ?? null,
          // 2.9.0: until when remarks are welcome on a voorlopig roster.
          definitief_deadline: period.definitief_deadline ?? null,
        },
        assignments,
        summary: {
          total_assignments: assignments.length,
          by_shift_type: byShiftType,
          balances,
          target_bands: targetBands,
          overnames,
        },
      },
    });
  } catch (error) {
    return internalErrorResponse('roster-view', error);
  }
}
