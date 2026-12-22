/**
 * POST /api/aios/periode/[id]/genereren { tijdslimiet_seconden? } - make the
 * AIOS quarter's roster with the AIOS's solver, in the background
 * (lib/aiosGenereren.ts); poll .../genereren/status. Only when the period
 * is gesloten, or gegenereerd to make it again (that replaces the whole
 * roster); one at a time per period (409); only after the quarter before is
 * published (409, lib/aiosPeriodVolgorde.ts); and only once every question
 * about the blocks around feestdagen is answered (409,
 * lib/aiosFeestdagBlokken.ts). The second night of New Year's Eve is made
 * or taken away first, as the planner chose.
 */

import { NextRequest, NextResponse } from 'next/server';
import { terugzettenBezig, TERUGZETTEN_BEZIG } from '@/lib/terugzetBezig';
import { db } from '@/db/client';
import { getAuthContextFromRequest, requirePlannerAccess } from '@/lib/auth-context';
import { periodDienstDenial } from '@/lib/dienstAccess';
import { unauthorizedResponse, internalErrorResponse, parseJsonBody } from '@/lib/api-errors';
import { writeAuditLog } from '@/lib/auditLog';
import { periodStatusLabel } from '@/lib/aiosTeksten';
import { aiosFout, laadAiosPeriode } from '@/lib/aiosRoute';
import { aiosFeestdagVragen, zorgVoorOudjaar } from '@/lib/aiosFeestdagBlokken';
import { EINDDATUMS_CONTROLEREN, einddatumsNietGecontroleerd } from '@/lib/aiosEinddatums';
import { VORIG_KWARTAAL_CODE, vorigKwartaalOpen } from '@/lib/aiosPeriodVolgorde';
import { AIOS_GENERATIE_LOOPT, AIOS_MAX_MINUTEN, AIOS_STANDAARD_TIJDSLIMIET, aiosGeneratieLoopt, isAiosTijdslimiet, startAiosGeneratie } from '@/lib/aiosGenereren';

export async function POST(req: NextRequest, props: { params: Promise<{ id: string }> }): Promise<NextResponse> {
  const { id } = await props.params;
  try {
    const auth = getAuthContextFromRequest(req);
    if (!requirePlannerAccess(auth)) return unauthorizedResponse();
    const otherDienst = periodDienstDenial(auth, id);
    if (otherDienst) return otherDienst;
    const period = laadAiosPeriode(id);
    if (period instanceof NextResponse) return period;

    const body = await parseJsonBody<{ tijdslimiet_seconden: unknown; einddatums_gecontroleerd: unknown }>(req);
    const tijdslimiet = body.tijdslimiet_seconden ?? AIOS_STANDAARD_TIJDSLIMIET;
    if (!isAiosTijdslimiet(tijdslimiet)) {
      return aiosFout(400, 'VALIDATION_ERROR', `Kies een tijd van 1 tot ${AIOS_MAX_MINUTEN} minuten, in hele minuten.`);
    }
    if (period.status !== 'GESLOTEN' && period.status !== 'GEGENEREERD') {
      return aiosFout(
        409,
        'INVALID_STATUS',
        `Een rooster maken kan als de periode gesloten is, niet in status "${periodStatusLabel(period.status)}". Sluit eerst de periode.`
      );
    }
    if (aiosGeneratieLoopt(period.id)) return aiosFout(409, 'GENERATION_RUNNING', AIOS_GENERATIE_LOOPT);
    // A backup being restored replaces the database under any roster written now (lib/terugzetBezig.ts, 1.1.1).
    if (terugzettenBezig()) return aiosFout(409, 'TERUGZETTEN_BEZIG', TERUGZETTEN_BEZIG);
    // What each AIOS carries over comes from the quarter before: that one goes first (2.27.0).
    const vorig = vorigKwartaalOpen(period);
    if (vorig) return aiosFout(409, VORIG_KWARTAAL_CODE, vorig);
    const { open } = aiosFeestdagVragen(period);
    if (open > 0) {
      return aiosFout(
        409,
        'QUESTIONS_OPEN',
        `Kies eerst wat er met de blokken rond de feestdagen gebeurt: nog ${open} ${open === 1 ? 'blok' : 'blokken'} zonder keuze.`
      );
    }
    // Who stops soon according to the app: the planner ticked that the end dates are right (2.23.0).
    if (einddatumsNietGecontroleerd(period, body.einddatums_gecontroleerd)) return aiosFout(409, 'EINDDATUMS_CONTROLEREN', EINDDATUMS_CONTROLEREN);
    zorgVoorOudjaar(period);

    const { row_version } = db.prepare('SELECT row_version FROM dienstrooster_schedule_period WHERE id = ?').get(period.id) as {
      row_version: number;
    };
    const jobId = startAiosGeneratie({ ...period, row_version }, tijdslimiet);
    writeAuditLog({
      actorId: auth!.userId,
      entiteit: 'period',
      entiteitId: period.id,
      actie: 'UPDATE',
      nieuw: { wijziging: 'rooster AIOS laten maken', tijdslimiet_seconden: tijdslimiet },
    });
    return NextResponse.json({ success: true, data: { job_id: jobId } }, { status: 202 });
  } catch (error) {
    return internalErrorResponse('aios-genereren', error);
  }
}
