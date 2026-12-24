/**
 * The AIOS's Meldingen (2.18.0): what the AIOS's flow mails a participant
 * about a swap is also written to their in-app inbox, so it can be read on
 * their own page like the achterwacht's (components/AiosMeldingen.tsx).
 *
 * A copy, not a change (docs/development/diensten.md, "Copied, not
 * changed"): the achterwacht's lib/notifications.ts is left as it is. The
 * table is shared, like the database: dienstrooster_notification, with the
 * AIOS's period in periode_id (its periods are schedule_period rows too),
 * so a period put in the prullenbak takes its meldingen along. Its type is
 * one of the table's own (a CHECK in the seed), so a swap message is
 * sorted into the three that fit.
 */

import { randomUUID } from 'crypto';
import { db } from '@/db/client';
import type { VerzendlijstSoort } from '@/lib/aiosVerzendlijst';

export type AiosMeldingType = 'RUILVERZOEK' | 'RUIL_GOEDGEKEURD' | 'RUIL_AFGEWEZEN' | 'TOEWIJZING' | 'PUBLICATIE_BERICHT';

/**
 * Which kind of melding a swap message is. A request and a reminder of it
 * ask for an answer; an outcome went through or did not; a confirmation
 * that a request or reminder went out belongs with the request.
 */
export function aiosMeldingType(soort: VerzendlijstSoort, onderwerp: string): AiosMeldingType {
  if (soort === 'ROOSTER_WIJZIGING') return 'TOEWIJZING';
  // 2.32.0: published, made definitief or withdrawn (lib/aiosPublicatie.ts).
  if (soort === 'ROOSTER_VOORLOPIG' || soort === 'ROOSTER_DEFINITIEF' || soort === 'ROOSTER_INGETROKKEN') return 'PUBLICATIE_BERICHT';
  if (soort === 'RUIL_INGETROKKEN') return 'RUIL_AFGEWEZEN';
  if (soort === 'RUIL_UITKOMST') return /goedgekeurd/i.test(onderwerp) ? 'RUIL_GOEDGEKEURD' : 'RUIL_AFGEWEZEN';
  return 'RUILVERZOEK';
}

/**
 * The mail's text as a melding: without the greeting (it is their own
 * page) and with the names as plain code names, where the mail marks them
 * {[aios03]} for the flow to fill in.
 */
export function aiosMeldingTekst(tekst: string): string {
  return tekst
    .replace(/^Beste [^\n]*,\n+/, '')
    .replace(/\{\[([^\]]*)\]\}/g, '$1')
    .trim();
}

/** Writes the melding; the caller has already sent (or queued) the mail. */
export function meldAios(periodId: string, personId: string, soort: VerzendlijstSoort, onderwerp: string, tekst: string, now = new Date()): string {
  const id = randomUUID();
  db.prepare(
    `INSERT INTO dienstrooster_notification (id, person_id, periode_id, type, onderwerp, inhoud, gelezen, aangemaakt_op)
     VALUES (?, ?, ?, ?, ?, ?, 0, ?)`
  ).run(id, personId, periodId, aiosMeldingType(soort, onderwerp), onderwerp, aiosMeldingTekst(tekst), now.toISOString());
  return id;
}
