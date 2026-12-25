/**
 * The test mail before a dienst switches to names (2.99.0): one encrypted mail to the planner's contact address,
 * through the same flow and with the same report as a real mailing. It belongs to no period, so what became of it
 * is kept in a setting per dienst instead of dienstrooster_verzending.
 */

import { generateAccessToken, hashToken } from './auth';
import { leesInstelling, zetInstelling } from './appSettings';
import { writeAuditLog } from './auditLog';
import type { NaamDienst } from './namen';
import { leesTerugmeldingen, stroomFout } from './terugmeldPostvak';
import { versleuteldeMail, type VersleuteldeMail } from './stroomBericht';

const sleutelVan = (dienst: NaamDienst) => `stroom.proef.${dienst}`;
/** When the flow first reported back: from then on a missing report is worth a warning (lib/verzending.ts EERSTE, lib/aiosVerzending.ts). */
const EERSTE: Record<NaamDienst, string> = { ACHTERWACHT: 'terugmelding.eerste_op', AIOS: 'aios.terugmelding.eerste_op' };

interface Opgeslagen {
  code_hash: string;
  verstuurd_op: string;
  uitslag: 'WACHT' | 'GELUKT' | 'MISLUKT';
  fout: string | null;
}
export type Proef = Omit<Opgeslagen, 'code_hash'>;

const lees = (dienst: NaamDienst) => JSON.parse(leesInstelling(sleutelVan(dienst)) ?? 'null') as Opgeslagen | null;

export function proef(dienst: NaamDienst): Proef | null {
  const p = lees(dienst);
  return p && { verstuurd_op: p.verstuurd_op, uitslag: p.uitslag, fout: p.fout };
}

/** Another key: what an earlier test showed no longer holds. */
export function vergeetProeven(): void {
  for (const dienst of ['ACHTERWACHT', 'AIOS'] as const) zetInstelling(sleutelVan(dienst), null, null);
}

/** Sends the test mail with the dienst's own way of sending (`verstuur`), to the planner's contact address. */
export async function stuurProef(
  dienst: NaamDienst,
  contact: string,
  gmail: string,
  verstuur: (mail: Extract<VersleuteldeMail, { ok: true }>) => Promise<{ ok: true } | { ok: false; message: string }>,
  actorId: string,
  now: Date = new Date()
): Promise<{ ok: true } | { ok: false; message: string }> {
  const code = generateAccessToken();
  const mail = versleuteldeMail(
    {
      dienst,
      soort: 'PROEF',
      automatisch: false,
      periode: 'proef',
      verstuurd_op: now.toISOString(),
      berichten: [
        {
          codenaam: 'Planner',
          onderwerp: 'Proefbericht van Dienstrooster',
          tekst: `Beste planner,\n\nDit is het proefbericht van Dienstrooster voor de ${dienst === 'AIOS' ? 'AIOS' : 'achterwacht'}. Je leest het, dus de stroom kon de versleutelde bijlage openen en versturen.\n\nJe hoeft niets te doen.`,
        },
      ],
    },
    contact,
    { code, aan: gmail }
  );
  if (!mail.ok) return mail;
  const uit = await verstuur(mail);
  if (!uit.ok) return uit;
  zetInstelling(sleutelVan(dienst), JSON.stringify({ code_hash: hashToken(code), verstuurd_op: now.toISOString(), uitslag: 'WACHT', fout: null } satisfies Opgeslagen), actorId);
  writeAuditLog({ actorId, entiteit: 'app_setting', entiteitId: sleutelVan(dienst), actie: 'UPDATE', nieuw: { wijziging: 'proefbericht verstuurd', dienst } });
  return { ok: true };
}

/** Looks in the mailbox for the report of the test mail. */
export async function bekijkProef(dienst: NaamDienst, now: Date = new Date()): Promise<{ ok: true } | { ok: false; message: string }> {
  const p = lees(dienst);
  if (!p || p.uitslag === 'GELUKT') return { ok: true };
  const postvak = await leesTerugmeldingen(new Date(p.verstuurd_op), now);
  if (!postvak.ok) return postvak;
  const mijne = postvak.terugmeldingen.filter((t) => hashToken(t.code) === p.code_hash);
  // Run again after it failed: once sent is sent.
  const gelukt = mijne.some((t) => t.uitslag.split(',').includes('1#0'));
  const laatste = mijne.at(-1);
  if (!laatste) return { ok: true };
  const nieuw: Opgeslagen = { ...p, uitslag: gelukt ? 'GELUKT' : 'MISLUKT', fout: gelukt ? null : (stroomFout(laatste.uitslag) ?? 'De stroom kon het proefbericht niet versturen.') };
  zetInstelling(sleutelVan(dienst), JSON.stringify(nieuw), null);
  if (gelukt && leesInstelling(EERSTE[dienst]) === undefined) zetInstelling(EERSTE[dienst], p.verstuurd_op, null);
  return { ok: true };
}
