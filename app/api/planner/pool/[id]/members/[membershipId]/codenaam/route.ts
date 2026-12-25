/**
 * PATCH /api/planner/pool/[id]/members/[membershipId]/codenaam - the codenaam of the person of this
 * membership (2.9.0, lib/codenaamWijzigen.ts). The achterwacht's: an AIOS pool answers 404, its people are
 * changed in its own screens if ever (docs/development/diensten.md, copied, not changed).
 */
import { NextRequest, NextResponse } from 'next/server';
import { db } from '@/db/client';
import { getAuthContextFromRequest, requirePlannerAccess } from '@/lib/auth-context';
import { poolDienstDenial } from '@/lib/dienstAccess';
import { unauthorizedResponse, internalErrorResponse, parseJsonBody } from '@/lib/api-errors';
import { codenaamExcelZin, wijzigCodenaam } from '@/lib/codenaamWijzigen';
import { metNamen } from '@/lib/namen';
import type { ApiErrorResponse, ApiSuccessResponse } from '@/types';

export async function PATCH(req: NextRequest, props: { params: Promise<{ id: string; membershipId: string }> }): Promise<NextResponse> {
  const params = await props.params;
  try {
    const auth = getAuthContextFromRequest(req);
    if (!requirePlannerAccess(auth)) return unauthorizedResponse();
    const otherDienst = poolDienstDenial(auth, params.id);
    if (otherDienst) return otherDienst;

    const lid = db
      .prepare(
        `SELECT pm.person_id FROM dienstrooster_pool_membership pm JOIN dienstrooster_pool p ON p.id = pm.pool_id
         WHERE pm.id = ? AND pm.pool_id = ? AND p.type = 'ACHTERWACHT'`
      )
      .get(params.membershipId, params.id) as { person_id: string } | undefined;
    if (!lid) {
      const response: ApiErrorResponse = { success: false, error: { code: 'MEMBERSHIP_NOT_FOUND', message: 'Lidmaatschap niet gevonden' } };
      return NextResponse.json(response, { status: 404 });
    }

    if (metNamen('ACHTERWACHT')) {
      const response: ApiErrorResponse = { success: false, error: { code: 'MET_NAMEN', message: 'De achterwacht werkt met namen. Wijzig de naam bij Namen en adressen.' } };
      return NextResponse.json(response, { status: 409 });
    }
    const body = (await parseJsonBody(req)) as { codenaam?: unknown };
    // Writes the audit log itself (lib/codenaamWijzigen.ts writeAuditLog).
    const uit = wijzigCodenaam(lid.person_id, body.codenaam, auth!.userId);
    if (!uit.ok) {
      const response: ApiErrorResponse = { success: false, error: { code: uit.code, message: uit.melding } };
      return NextResponse.json(response, { status: uit.status });
    }
    const response: ApiSuccessResponse<{ codenaam: string; gewijzigd: boolean; excel: string | null }> = {
      success: true,
      data: { codenaam: uit.nieuw, gewijzigd: uit.gewijzigd, excel: uit.gewijzigd ? codenaamExcelZin(uit.oud, uit.nieuw) : null },
    };
    return NextResponse.json(response);
  } catch (error) {
    return internalErrorResponse('planner-codenaam', error);
  }
}
