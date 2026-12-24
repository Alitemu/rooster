/**
 * The planner moved the deadline after the invitations went out (2.32.0, the planner's wish): everyone who
 * takes part gets a mail with the new one. Before that every mail kept naming the old date, and with an
 * earlier deadline people were late without knowing.
 *
 * Whoever has not handed in is told so as well: it counts as a reminder, so none follows the same day.
 * The AIOS has its own copy (lib/aiosDeadlineMail.ts).
 */
import { db } from '@/db/client';
import { getContactPlanner } from './appSettings';
import { logRemindersSent } from './autoReminders';
import { LINK_VERVANGT, LINK_WAARSCHUWING, issuePersonLink, linkGrens } from './periodInvitations';
import { publicationRecipients, type RosterMailResult } from './publication';
import { buildVerzendlijst, contactZin, deadlineTekst, naamInMail, verzendlijstPersonen, type VerzendlijstBericht } from './verzendlijst';
import { sendVerzendlijst, verzendlijstMailConfigured } from './verzendlijstMail';

export type DeadlineGroep = 'NIET_BEGONNEN' | 'BEZIG' | 'INGEDIEND';

const STAND: Record<DeadlineGroep, string> = {
  NIET_BEGONNEN: 'Je hebt je voorkeuren nog niet ingevuld.',
  BEZIG: 'Je bent begonnen met je voorkeuren, maar je hebt ze nog niet ingediend. Klik op "Bevestigen en indienen" om ze definitief te maken.',
  INGEDIEND: 'Je hebt je voorkeuren al ingediend. Je hoeft dus niets te doen.',
};

export function nieuweDeadlineBericht(
  period: { naam: string; deadline: string },
  was: string,
  ontvanger: { codenaam: string; groep: DeadlineGroep },
  link: string,
  contact: string | null
): VerzendlijstBericht {
  return {
    soort: 'DEADLINE_GEWIJZIGD',
    codenaam: ontvanger.codenaam,
    personen: verzendlijstPersonen(ontvanger.codenaam),
    onderwerp: `Nieuwe deadline voor je voorkeuren voor ${period.naam}`,
    tekst: `Beste ${naamInMail(ontvanger.codenaam)},

De deadline voor je voorkeuren voor ${period.naam} is gewijzigd. De nieuwe deadline is ${deadlineTekst(period.deadline)}. Eerst was dat ${deadlineTekst(was)}.

${STAND[ontvanger.groep]}

Ga naar je persoonlijke link:
${link}

${LINK_WAARSCHUWING}

${LINK_VERVANGT.ROOSTER}

Heb je vragen? ${contactZin(contact)}`,
  };
}

/** Null when nobody has to hear of it: the period was not invited yet. */
export async function mailNieuweDeadline(periodId: string, was: string, baseUrl: string, now: Date = new Date()): Promise<RosterMailResult | null> {
  const period = db
    .prepare('SELECT id, naam, pool_id, start_datum, eind_datum, deadline, uitgenodigd_op FROM dienstrooster_schedule_period WHERE id = ?')
    .get(periodId) as { id: string; naam: string; pool_id: string; start_datum: string; eind_datum: string; deadline: string; uitgenodigd_op: string | null };
  if (!period.uitgenodigd_op || period.deadline === was) return null;
  if (!verzendlijstMailConfigured()) {
    return {
      verstuurd: false,
      reden: 'NIET_INGESTELD',
      melding: 'Er is geen e-mail over de nieuwe deadline verstuurd, omdat automatisch versturen nog niet is ingesteld. Dat doet de beheerder bij Mailinstellingen.',
    };
  }
  const status = db.prepare('SELECT status FROM dienstrooster_submission WHERE person_id = ? AND schedule_period_id = ?');
  const contact = getContactPlanner();
  const grens = linkGrens();
  const ontvangers = publicationRecipients(period).map((o) => {
    const s = (status.get(o.person_id, periodId) as { status: string } | undefined)?.status;
    return { ...o, groep: (s === 'BEVESTIGD' ? 'INGEDIEND' : s === 'BEZIG' ? 'BEZIG' : 'NIET_BEGONNEN') as DeadlineGroep };
  });
  if (ontvangers.length === 0) return null;
  const berichten = db.transaction(() =>
    ontvangers.map((o) => nieuweDeadlineBericht(period, was, o, issuePersonLink(o.person_id, periodId, baseUrl), contact))
  )();
  const result = await sendVerzendlijst(
    buildVerzendlijst({ soort: 'DEADLINE_GEWIJZIGD', automatisch: false, periode: period.naam, deadline: period.deadline }, berichten, now),
    periodId,
    { soort: 'ROOSTER', grens }
  );
  if (!result.ok) return { verstuurd: false, reden: 'MISLUKT', melding: `De deadline is aangepast, maar de e-mail daarover is niet verstuurd: ${result.message}` };
  logRemindersSent(
    ontvangers.filter((o) => o.groep !== 'INGEDIEND').map((o) => o.person_id),
    periodId,
    false,
    now
  );
  return { verstuurd: true, aantal: result.aantal };
}
