/**
 * The overgenomen diensten of a period of the achterwacht (docs/overname-plan.md, lib/overname.ts).
 *
 * GET: the list, with the period each agreement counts in. With ?slot_id=...&naar=...: what the planner has to
 * be asked when that dienst goes to that person (who has it now or had it last, whether it goes back).
 * PATCH { id, slot_id, keuze }: another choice for a change that is in the roster, as long as no later roster
 * was made with it. `id` null: a change of before 2.30.0, which the log knows and this list did not.
 */

import { NextRequest, NextResponse } from 'next/server';
import { db } from '@/db/client';
import { getAuthContextFromRequest, requirePlannerAccess } from '@/lib/auth-context';
import { periodDienstDenial } from '@/lib/dienstAccess';
import { aiosNotYetDenial } from '@/lib/aiosPeriod';
import { trashedPeriodDenial } from '@/lib/periodTrash';
import { unauthorizedResponse, internalErrorResponse, parseJsonBody } from '@/lib/api-errors';
import { writeAuditLog } from '@/lib/auditLog';
import { krijgtMinder } from '@/lib/carryOver';
import type { Teller } from '@/lib/rosterBands';
import { doetDanNietMee, gaatTerug, hadDienstLaatst, isDefinitiefRooster } from '@/lib/overname';
import { overnameLijst, volgendeHeeftRooster, watVervalt, wijzigKeuze } from '@/lib/overnameBoeking';
import { isOvernameKeuze } from '@/lib/overnameKeuze';
import { meldAfspraak } from '@/lib/wijzigingMelding';

const codenaam = (id: string | null): string | null =>
  id ? ((db.prepare('SELECT codenaam FROM dienstrooster_person WHERE id = ?').get(id) as { codenaam: string } | undefined)?.codenaam ?? null) : null;

export async function GET(request: NextRequest, props: { params: Promise<{ id: string }> }): Promise<NextResponse> {
  const { id } = await props.params;
  try {
    const auth = getAuthContextFromRequest(request);
    if (!requirePlannerAccess(auth)) return unauthorizedResponse();
    const otherDienst = periodDienstDenial(auth, id);
    if (otherDienst) return otherDienst;
    const aiosNotYet = aiosNotYetDenial(id);
    if (aiosNotYet) return aiosNotYet;

    const slotId = request.nextUrl.searchParams.get('slot_id');
    const naar = request.nextUrl.searchParams.get('naar');
    if (slotId === null || naar === null) {
      return NextResponse.json({ success: true, data: { definitief: isDefinitiefRooster(id), regels: overnameLijst(id) } });
    }
    const dienst = db
      .prepare(
        `SELECT st.teller, a.person_id FROM dienstrooster_shift_slot s
         JOIN dienstrooster_shift_type st ON st.id = s.shift_type_id
         LEFT JOIN dienstrooster_assignment a ON a.slot_id = s.id AND a.schedule_version_id = s.period_id
         WHERE s.id = ? AND s.period_id = ?`
      )
      .get(slotId, id) as { teller: string; person_id: string | null } | undefined;
    const ontvanger = codenaam(naar);
    if (!dienst || !ontvanger) return NextResponse.json({ success: false, error: 'Dienst of persoon niet gevonden' }, { status: 404 });
    const vanId = dienst.person_id ?? hadDienstLaatst(id, slotId);
    const terug = vanId !== null && gaatTerug(id, slotId, vanId, naar);
    const vertrokken = doetDanNietMee(id, slotId, vanId);
    return NextResponse.json({
      success: true,
      data: {
        definitief: isDefinitiefRooster(id),
        teller: dienst.teller,
        van: codenaam(vanId),
        naar: ontvanger,
        // Back to who had it: nothing to choose, the agreement lapses.
        terug,
        // What lapses when it goes back, or with an ordinary change.
        ...(vanId === null ? { vervalt: false, verwerkt_in: null } : watVervalt(id, slotId, vanId, naar, terug)),
        volgende_gemaakt: volgendeHeeftRooster(id),
        // Who had it does not take part that day: nothing to choose (2.104.0).
        vertrokken,
        minder: vertrokken && isDefinitiefRooster(id) && krijgtMinder(id, naar, dienst.teller as Teller, false),
      },
    });
  } catch (error) {
    return internalErrorResponse('overnames', error);
  }
}

export async function PATCH(request: NextRequest, props: { params: Promise<{ id: string }> }): Promise<NextResponse> {
  const { id } = await props.params;
  try {
    const auth = getAuthContextFromRequest(request);
    if (!requirePlannerAccess(auth)) return unauthorizedResponse();
    const otherDienst = periodDienstDenial(auth, id);
    if (otherDienst) return otherDienst;
    const aiosNotYet = aiosNotYetDenial(id);
    if (aiosNotYet) return aiosNotYet;
    const inTrash = trashedPeriodDenial(id);
    if (inTrash) return inTrash;

    const body = await parseJsonBody(request);
    if ((body.id !== null && typeof body.id !== 'string') || typeof body.slot_id !== 'string' || !isOvernameKeuze(body.keuze)) {
      return NextResponse.json({ success: false, error: 'Kies wat de wijziging voor het saldo betekent' }, { status: 400 });
    }
    if (!isDefinitiefRooster(id)) {
      return NextResponse.json({ success: false, error: 'Dit kan alleen bij een definitief rooster.' }, { status: 409 });
    }
    const { slot_id: slotId, keuze } = body;
    const uitkomst = wijzigKeuze(id, slotId, body.id, keuze, auth!.userId);
    if (!uitkomst.ok) return NextResponse.json({ success: false, error: uitkomst.message }, { status: uitkomst.status });
    if (uitkomst.was !== keuze) {
      writeAuditLog({
        actorId: auth!.userId,
        entiteit: 'overname',
        entiteitId: slotId,
        actie: 'UPDATE',
        oud: { keuze: uitkomst.was },
        nieuw: { wijziging: 'keuze bij een overgenomen dienst', periode_id: id, keuze },
      });
      meldAfspraak({ periodId: id, slotId, vanId: uitkomst.vanId, naarId: uitkomst.naarId, keuze, was: uitkomst.was });
    }
    return NextResponse.json({ success: true, data: { tekst: uitkomst.tekst, regels: overnameLijst(id) } });
  } catch (error) {
    return internalErrorResponse('overnames-keuze', error);
  }
}
