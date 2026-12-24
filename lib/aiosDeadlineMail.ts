/**
 * The planner moved the AIOS's deadline after the invitations went out (2.32.0): everyone who takes part gets
 * a mail with the new one. The AIOS's copy of lib/deadlineMail.ts (docs/development/diensten.md, "Copied,
 * not changed"). Counts as a reminder for whoever has not handed in, so none follows the same day.
 */
import { db } from '@/db/client';
import { aiosContactAdres, aiosMailIngesteld, verstuurAiosVerzendlijst } from '@/lib/aiosMail';
import type { AiosMailUitslag } from '@/lib/aiosPublicatie';
import { AIOS_LINK_VERVANGT, aiosDeelnemers, aiosLinkGrens, aiosNogNietIngediend, aiosPeriodeStand, aiosPersoonlijkeLink, logAiosHerinneringen, type AiosUitnodigPeriode } from '@/lib/aiosUitnodigen';
import { AIOS_LINK_WAARSCHUWING, aiosContactZin, aiosNaamInMail, buildVerzendlijst, deadlineTekst, verzendlijstPersonen, type VerzendlijstBericht } from '@/lib/aiosVerzendlijst';

export type AiosDeadlineGroep = 'NIET_BEGONNEN' | 'BEZIG' | 'INGEDIEND';

const STAND: Record<AiosDeadlineGroep, string> = {
  NIET_BEGONNEN: 'Je hebt je voorkeuren nog niet ingevuld.',
  BEZIG: 'Je bent begonnen met je voorkeuren, maar je hebt ze nog niet ingediend. Klik bij Bevestigen op "Bevestigen en indienen" om ze definitief te maken.',
  INGEDIEND: 'Je hebt je voorkeuren al ingediend. Je hoeft dus niets te doen.',
};

export function aiosNieuweDeadlineBericht(
  period: { naam: string; deadline: string },
  was: string,
  ontvanger: { codenaam: string; groep: AiosDeadlineGroep },
  link: string,
  contact: string | null
): VerzendlijstBericht {
  return {
    soort: 'DEADLINE_GEWIJZIGD',
    codenaam: ontvanger.codenaam,
    personen: verzendlijstPersonen(ontvanger.codenaam),
    onderwerp: `Nieuwe deadline voor je voorkeuren voor ${period.naam}`,
    tekst: `Beste ${aiosNaamInMail(ontvanger.codenaam)},

De deadline voor je voorkeuren voor ${period.naam} is gewijzigd. De nieuwe deadline is ${deadlineTekst(period.deadline)}. Eerst was dat ${deadlineTekst(was)}.

${STAND[ontvanger.groep]}

Ga naar je persoonlijke link:
${link}

${AIOS_LINK_WAARSCHUWING}

${AIOS_LINK_VERVANGT.ROOSTER}

Heb je vragen? ${aiosContactZin(contact)}`,
  };
}

/** `period` with the new deadline, `was` the one before. Null when nobody has to hear of it: not invited yet, or the same. */
export async function mailAiosNieuweDeadline(period: AiosUitnodigPeriode, was: string, baseUrl: string, now: Date = new Date()): Promise<AiosMailUitslag | null> {
  if (!aiosPeriodeStand(period.id).uitgenodigd_op || period.deadline === was) return null;
  if (!aiosMailIngesteld()) {
    return {
      verstuurd: false,
      melding: 'Er is geen e-mail over de nieuwe deadline verstuurd, omdat de mail voor de AIOS nog niet is ingesteld. Dat doe je bij de mailinstellingen van de AIOS.',
    };
  }
  const open = new Map(aiosNogNietIngediend(period).map((o) => [o.id, o.groep]));
  const ontvangers = aiosDeelnemers(period).map((d) => ({ ...d, groep: open.get(d.id) ?? ('INGEDIEND' as const) }));
  if (ontvangers.length === 0) return null;
  const contact = aiosContactAdres();
  const grens = aiosLinkGrens();
  const berichten = db.transaction(() =>
    ontvangers.map((o) => aiosNieuweDeadlineBericht(period, was, o, aiosPersoonlijkeLink(o.id, period.id, baseUrl), contact))
  )();
  const uit = await verstuurAiosVerzendlijst(
    buildVerzendlijst({ soort: 'DEADLINE_GEWIJZIGD', automatisch: false, periode: period.naam, deadline: period.deadline }, berichten, now),
    period.id,
    { soort: 'ROOSTER', grens }
  );
  if (!uit.ok) return { verstuurd: false, melding: `De deadline is aangepast, maar de e-mail daarover is niet verstuurd: ${uit.message}` };
  logAiosHerinneringen([...open.keys()], period.id, false, now);
  return { verstuurd: true, aantal: uit.aantal };
}
