/**
 * GET /api/aios/deelnemer/[id]/meldingen - an AIOS's Meldingen (2.18.0):
 * what they were mailed about a swap, newest first and unread on top. A
 * copy of the achterwacht's app/api/person/[id]/notifications, not a
 * change to it (docs/development/diensten.md). Hidden ones (verbergen) and
 * those of a period in the prullenbak are left out.
 */

import { NextRequest, NextResponse } from 'next/server';
import { db } from '@/db/client';
import { getAuthContextFromRequest, personAccessDenial } from '@/lib/auth-context';
import { geenAiosDenial } from '@/lib/aiosToegang';
import { internalErrorResponse } from '@/lib/api-errors';

const ZICHTBAAR = `person_id = ? AND gesloten_op IS NULL
  AND (periode_id IS NULL OR periode_id IN (SELECT id FROM dienstrooster_schedule_period WHERE verwijderd_op IS NULL))`;

export async function GET(req: NextRequest, props: { params: Promise<{ id: string }> }): Promise<NextResponse> {
  const { id } = await props.params;
  try {
    const auth = getAuthContextFromRequest(req);
    const denied = personAccessDenial(auth, id) ?? geenAiosDenial(id);
    if (denied) return denied;
    const meldingen = db
      .prepare(
        `SELECT id, type, onderwerp, inhoud, gelezen, aangemaakt_op FROM dienstrooster_notification
         WHERE ${ZICHTBAAR} ORDER BY gelezen ASC, aangemaakt_op DESC LIMIT 100`
      )
      .all(id) as { id: string; type: string; onderwerp: string; inhoud: string; gelezen: number; aangemaakt_op: string }[];
    const { n } = db.prepare(`SELECT COUNT(*) AS n FROM dienstrooster_notification WHERE ${ZICHTBAAR} AND gelezen = 0`).get(id) as { n: number };
    return NextResponse.json({
      success: true,
      data: { meldingen: meldingen.map((m) => ({ ...m, gelezen: m.gelezen === 1 })), ongelezen: n },
    });
  } catch (error) {
    return internalErrorResponse('aios-meldingen', error);
  }
}
