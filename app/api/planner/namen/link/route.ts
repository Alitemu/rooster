/**
 * POST /api/planner/namen/link { dienst, person_id } - "Nieuwe link sturen" at Namen en adressen (2.104.0): mails one
 * person a new personal link, to the address in the app. For after another address, which withdraws the links sent
 * to the one before it (lib/namen.ts bewaarPersoon), or after the beheerder withdrew them.
 *
 * Not sent by itself with the new address: a second typing mistake would send a working link to a stranger again.
 * A planner sends for their own dienst, the beheerder for both.
 */
import { NextRequest, NextResponse } from 'next/server';
import { getAuthContextFromRequest, requirePlannerAccess } from '@/lib/auth-context';
import { internalErrorResponse, parseJsonBody, unauthorizedResponse } from '@/lib/api-errors';
import { eigenDienstDenial } from '@/lib/dienstAccess';
import { writeAuditLog } from '@/lib/auditLog';
import { badRequest } from '@/lib/requestFields';
import { metNamen, personen, trekLinksIn } from '@/lib/namen';
import { linkGrens } from '@/lib/periodInvitations';
import { linkBerichten } from '@/lib/linkAanvraag';
import { buildVerzendlijst } from '@/lib/verzendlijst';
import { sendVerzendlijst } from '@/lib/verzendlijstMail';
import { aiosLinkBerichten } from '@/lib/aiosLinkAanvraag';
import { buildVerzendlijst as bouwAiosVerzendlijst } from '@/lib/aiosVerzendlijst';
import { verstuurAiosVerzendlijst } from '@/lib/aiosMail';

const fout = (status: number, code: string, message: string) => NextResponse.json({ success: false, error: { code, message } }, { status });
const KOP = { soort: 'LINK_AANVRAAG', automatisch: false } as const;

type Uitkomst = { periode: string | null; uit: { ok: true } | { ok: false; message: string } };

async function stuur(personId: string, now: Date): Promise<Uitkomst> {
  const { periode, periodId, berichten } = linkBerichten(personId, now, true);
  return { periode, uit: periode ? await sendVerzendlijst(buildVerzendlijst({ ...KOP, periode }, berichten, now), periodId) : { ok: true } };
}

async function stuurAios(personId: string, now: Date): Promise<Uitkomst> {
  const { periode, periodId, berichten } = aiosLinkBerichten(personId, now, true);
  return { periode, uit: periode ? await verstuurAiosVerzendlijst(bouwAiosVerzendlijst({ ...KOP, periode }, berichten, now), periodId) : { ok: true } };
}

export async function POST(req: NextRequest): Promise<NextResponse> {
  try {
    const auth = getAuthContextFromRequest(req);
    if (!requirePlannerAccess(auth)) return unauthorizedResponse();
    const body = await parseJsonBody<Record<string, unknown>>(req);
    const { dienst, person_id: personId } = body;
    if ((dienst !== 'ACHTERWACHT' && dienst !== 'AIOS') || typeof personId !== 'string') return badRequest('INVALID_INPUT', 'Kies de achterwacht of de AIOS.');
    const andere = eigenDienstDenial(auth!, dienst);
    if (andere) return andere;
    const persoon = personen(dienst).find((p) => p.person_id === personId);
    if (!persoon) return fout(404, 'PERSON_NOT_FOUND', 'Persoon niet gevonden.');
    if (!metNamen(dienst) || !persoon.email) return fout(409, 'GEEN_ADRES', 'Vul eerst het e-mailadres in.');

    const now = new Date();
    const grens = linkGrens();
    const { periode, uit } = dienst === 'AIOS' ? await stuurAios(personId, now) : await stuur(personId, now);
    if (!periode) return fout(409, 'GEEN_PERIODE', `Er is nu geen periode waarvoor ${persoon.codenaam} een link kan krijgen. Bij een volgende uitnodiging zit er vanzelf een link.`);
    if (!uit.ok) {
      // Nobody has the link that was made for it: without this the person seems to have one that works.
      trekLinksIn(personId, grens);
      return fout(502, 'MAIL_FAILED', uit.message);
    }
    writeAuditLog({ actorId: auth!.userId, entiteit: 'person', entiteitId: personId, actie: 'UPDATE', nieuw: { wijziging: 'nieuwe persoonlijke link verstuurd', periode } });
    return NextResponse.json({ success: true, data: personen(dienst).find((p) => p.person_id === personId) });
  } catch (error) {
    return internalErrorResponse('planner-namen-link', error);
  }
}
