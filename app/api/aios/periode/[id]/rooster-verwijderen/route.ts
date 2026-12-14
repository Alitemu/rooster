/**
 * POST /api/aios/periode/[id]/rooster-verwijderen - "Rooster verwijderen":
 * back to gesloten, so it can be made again or reopened, with what was
 * filled in vooraf as agreed and every other dienst empty (2.22.0). With
 * `ook_vooraf` every dienst empty and the afspraken forgotten. Not once
 * published, not while a generation runs.
 */

import { NextRequest, NextResponse } from 'next/server';
import { getAuthContextFromRequest, requirePlannerAccess } from '@/lib/auth-context';
import { periodDienstDenial } from '@/lib/dienstAccess';
import { unauthorizedResponse, internalErrorResponse, parseJsonBody } from '@/lib/api-errors';
import { writeAuditLog } from '@/lib/auditLog';
import { periodStatusLabel } from '@/lib/aiosTeksten';
import { aiosFout, laadAiosPeriode } from '@/lib/aiosRoute';
import { haalTweedeNachtWeg } from '@/lib/aiosFeestdagBlokken';
import { AIOS_GENERATIE_LOOPT, aiosGeneratieLoopt, verwijderAiosRooster } from '@/lib/aiosGenereren';

export async function POST(req: NextRequest, props: { params: Promise<{ id: string }> }): Promise<NextResponse> {
  const { id } = await props.params;
  try {
    const auth = getAuthContextFromRequest(req);
    if (!requirePlannerAccess(auth)) return unauthorizedResponse();
    const otherDienst = periodDienstDenial(auth, id);
    if (otherDienst) return otherDienst;
    const period = laadAiosPeriode(id);
    if (period instanceof NextResponse) return period;
    if (period.status !== 'GEGENEREERD') {
      return aiosFout(409, 'INVALID_STATUS', `Er is geen rooster om te verwijderen in status "${periodStatusLabel(period.status)}".`);
    }
    if (aiosGeneratieLoopt(period.id)) return aiosFout(409, 'GENERATION_RUNNING', AIOS_GENERATIE_LOOPT);
    const body = await parseJsonBody(req);
    const ookVooraf = body.ook_vooraf ?? false;
    if (typeof ookVooraf !== 'boolean') return aiosFout(400, 'INVALID_INPUT', 'Kies of ook de vooraf ingevulde diensten weg moeten.');
    const verwijderd = verwijderAiosRooster(period.id, ookVooraf);
    // The second night of oudjaar belongs to a generation, as when the period is opened again.
    haalTweedeNachtWeg(period);
    writeAuditLog({
      actorId: auth!.userId,
      entiteit: 'period',
      entiteitId: period.id,
      actie: 'DELETE',
      oud: { status: 'GEGENEREERD', diensten: verwijderd },
      nieuw: { wijziging: 'rooster AIOS verwijderd', status: 'GESLOTEN', ook_vooraf: ookVooraf },
    });
    return NextResponse.json({ success: true, data: { verwijderd, status: 'GESLOTEN' } });
  } catch (error) {
    return internalErrorResponse('aios-rooster-verwijderen', error);
  }
}
