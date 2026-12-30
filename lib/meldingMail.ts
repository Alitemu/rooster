/**
 * Mails an in-app notification (a swap request, its outcome) through the
 * same verzendlijst as the invitations (lib/verzendlijst.ts), so the Power
 * Automate flow delivers it to the person's own address without any change
 * on that side: it is simply a verzendlijst with one bericht in it.
 *
 * The in-app notification stays the record. This is an extra nudge: it
 * never holds up or fails the request that caused it (the caller starts it
 * and moves on). A mail that can't go out right now - sending not set up,
 * or the mail server refusing - waits in dienstrooster_mail_queue and is
 * sent later by flushMailQueue: every hour, right after new mail settings
 * are saved, and as soon as any other mail goes out again. Dropped after 7 days, or as soon as the swap has
 * moved on (see stillRelevant).
 *
 * The mail carries a fresh personal link for that period. The plaintext of
 * any earlier link isn't stored, so it can't be reused here, and a mail
 * saying "someone wants to swap" is only useful if it opens the request.
 */

import { db } from '@/db/client';
import { LINK_VERVANGT, LINK_WAARSCHUWING, issuePersonLink, linkGrens } from './periodInvitations';
import { getContactPlanner } from './appSettings';
import { mailBaseUrl } from './baseUrl';
import { renderNotificationTemplate, renderTemplate } from './notifications';
import { sendVerzendlijst, verzendlijstMailConfigured } from './verzendlijstMail';
import { buildVerzendlijst, contactZin, naamInMail, type VerzendlijstSoort } from './verzendlijst';
import { DOORGEGEVEN, DOORGEGEVEN_BUREAU, DOORGEVEN_AAN, DOORGEVEN_CC_PLANNER, NOG_NIET_DOORGEGEVEN, NOG_NIET_DOORGEGEVEN_BUREAU, swapDoorgevenBericht, type SwapShift } from './swapMailDetails';
import { legStandVast } from './roosterbureauStand';

export interface MeldingMail {
  personId: string;
  periodId: string;
  /**
   * A stored template (dienstrooster_notification_template.sleutel), or the
   * text itself for a mail that has no in-app counterpart - the requester's
   * own confirmation. Both use {{placeholders}}, including {{link}}.
   */
  template: { sleutel: string } | { naam: string; onderwerp: string; tekst: string };
  placeholders: Record<string, string>;
  /** Other people's codenamen the text mentions (the reader's own is added). */
  anderen: string[];
  soort: VerzendlijstSoort;
  /** The sentence above the link, e.g. "Bekijk het verzoek via je persoonlijke link:". */
  linkIntro: string;
  /** The swap request this mail is about, so a queued mail can be dropped once it no longer applies. */
  swapId?: string;
  /** Not before this moment: a change the planner can still undo (lib/wijzigingMelding.ts). ISO. */
  wachtTot?: string;
  /** The change it is about, so the opposite one drops it. */
  wijziging?: { slotId: string; richting: 'ERBIJ' | 'ERAF' | 'AFSPRAAK' | 'VERVALLEN'; meldingId: string };
}

/**
 * The confirmation of an approved swap for the planner and the rostering
 * department (lib/swapMailDetails.ts DOORGEVEN_AAN): built from the swap
 * row when it is sent, with today's codenamen, no personal link.
 */
export interface DoorgevenMail {
  doorgeven: true;
  soort: 'RUIL_DOORGEVEN';
  swapId: string;
  periodId: string;
}

type Mail = MeldingMail | DoorgevenMail;

/** How long a queued mail is still worth sending. */
export const MAIL_QUEUE_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

/** Mails about a request that is still open: pointless once it was answered, withdrawn or lapsed. */
const ONLY_WHILE_PENDING = new Set<VerzendlijstSoort>(['RUILVERZOEK', 'RUIL_BEVESTIGING', 'RUIL_HERINNERING', 'RUIL_HERINNERING_BEVESTIGING']);

/** NO_ADDRESS: this one waits for an address in the app, the ones behind it do not (2.103.0). */
type Delivery = 'SENT' | 'FAILED' | 'NO_ADDRESS' | 'GONE';

/** Builds the mail (with a fresh personal link) and sends it. GONE: the person, period or template no longer exists. */
async function deliver(mail: Mail): Promise<Delivery> {
  if ('doorgeven' in mail) return deliverDoorgeven(mail);
  const melding = mail;
  const person = db
    .prepare('SELECT codenaam FROM dienstrooster_person WHERE id = ?')
    .get(melding.personId) as { codenaam: string } | undefined;
  const period = db
    .prepare('SELECT naam FROM dienstrooster_schedule_period WHERE id = ?')
    .get(melding.periodId) as { naam: string } | undefined;
  if (!person || !period) return 'GONE';

  // Worked out now, never taken from the request that set this off (see
  // lib/baseUrl.ts mailBaseUrl) - also not from a queued mail's JSON,
  // which older versions stored it in.
  const baseUrl = mailBaseUrl(melding.periodId);
  const grens = linkGrens();
  const link = baseUrl
    ? `${melding.linkIntro}\n${issuePersonLink(melding.personId, melding.periodId, baseUrl, 'RUIL')}\n\n${LINK_WAARSCHUWING}\n\n${LINK_VERVANGT.RUIL}`
    : 'Open Dienstrooster via de persoonlijke link uit je uitnodiging.';
  // A placeholder that is a codenaam of this mail (the reader's, or one of `anderen`) goes in marked
  // (2.12.0, lib/verzendlijst.ts naamInMail); the same placeholders unmarked are the in-app notice's.
  const genoemd = new Set([person.codenaam, ...melding.anderen].filter((c) => c.length > 0));
  const placeholders = {
    ...Object.fromEntries(Object.entries(melding.placeholders).map(([k, v]) => [k, genoemd.has(v) ? naamInMail(v) : v])),
    link,
  };
  if (melding.soort === 'RUIL_UITKOMST' && melding.swapId && 'details' in placeholders) placeholders.details += doorgegevenZin(melding.swapId);
  const rendered =
    'sleutel' in melding.template
      ? renderNotificationTemplate(melding.template.sleutel, placeholders)
      : {
          onderwerp: renderTemplate(melding.template.onderwerp, placeholders),
          inhoud: renderTemplate(melding.template.tekst, placeholders),
        };
  if (!rendered) return 'GONE';

  const result = await sendVerzendlijst(
    // Automatisch: it goes out because a participant did something, not
    // because the planner pressed a button.
    buildVerzendlijst({ soort: melding.soort, automatisch: true, periode: period.naam }, [
      {
        soort: melding.soort,
        codenaam: person.codenaam,
        onderwerp: rendered.onderwerp,
        // The templates use **bold** for the in-app view; a plain-text
        // mail would show the asterisks.
        tekst: metContact(rendered.inhoud.replace(/\*\*(.+?)\*\*/g, '$1')),
      },
    ]),
    melding.periodId,
    // This person's older swap links lapse once the flow confirms (2.32.0, lib/verzending.ts). Only with a
    // link in it: without an address to build one, no link was made.
    baseUrl ? { soort: 'RUIL', grens } : null
  );
  if (!result.ok) {
    console.error(`[melding-mail] ${templateName(melding)} not sent: ${result.message}`);
    return result.geenAdres ? 'NO_ADDRESS' : 'FAILED';
  }
  return 'SENT';
}

/**
 * Under the outcome of a swap that went through: whether the roosterbureau and the planner know. Worked out when this
 * mail leaves, not when the swap was approved: until their own mail is out, saying so would not be true (2.103.0).
 */
function doorgegevenZin(swapId: string): string {
  const swap = db.prepare('SELECT status FROM dienstrooster_swap_request WHERE id = ?').get(swapId) as { status: string } | undefined;
  if (swap?.status !== 'GOEDGEKEURD') return '';
  const wacht = db.prepare(`SELECT 1 FROM dienstrooster_mail_queue WHERE swap_id = ? AND soort = 'RUIL_DOORGEVEN'`).get(swapId);
  if (!getContactPlanner()) return `\n\n${wacht ? NOG_NIET_DOORGEGEVEN_BUREAU : DOORGEGEVEN_BUREAU}`;
  return `\n\n${wacht ? NOG_NIET_DOORGEGEVEN : DOORGEGEVEN}`;
}

/** Where to go with a question (2.32.0), unless the mail says so already (lib/wijzigingMelding.ts). */
function metContact(tekst: string): string {
  const zin = contactZin(getContactPlanner());
  return tekst.includes(zin) ? tekst : `${tekst.trimEnd()}\n\nHeb je vragen? ${zin}`;
}

async function deliverDoorgeven(mail: DoorgevenMail): Promise<Delivery> {
  const swap = db
    .prepare(
      `SELECT p.naam AS periode, a.codenaam AS aanvrager, r.codenaam AS collega,
              sr.periode_id, sr.aangeboden_slot_id, sr.gevraagde_slot_id, sr.aanvrager_person_id, sr.respondent_person_id,
              os.datum AS aangeboden_datum, ot.teller AS aangeboden_teller,
              gs.datum AS gevraagd_datum, gt.teller AS gevraagd_teller
       FROM dienstrooster_swap_request sr
       JOIN dienstrooster_schedule_period p ON p.id = sr.periode_id
       JOIN dienstrooster_person a ON a.id = sr.aanvrager_person_id
       JOIN dienstrooster_person r ON r.id = sr.respondent_person_id
       JOIN dienstrooster_shift_slot os ON os.id = sr.aangeboden_slot_id
       JOIN dienstrooster_shift_type ot ON ot.id = os.shift_type_id
       JOIN dienstrooster_shift_slot gs ON gs.id = sr.gevraagde_slot_id
       JOIN dienstrooster_shift_type gt ON gt.id = gs.shift_type_id
       WHERE sr.id = ? AND sr.status = 'GOEDGEKEURD'`
    )
    .get(mail.swapId) as
    | {
        periode: string;
        aanvrager: string;
        collega: string;
        periode_id: string;
        aangeboden_slot_id: string;
        gevraagde_slot_id: string;
        aanvrager_person_id: string;
        respondent_person_id: string;
        aangeboden_datum: string;
        aangeboden_teller: string;
        gevraagd_datum: string;
        gevraagd_teller: string;
      }
    | undefined;
  if (!swap) return 'GONE';
  const aangeboden: SwapShift = { datum: swap.aangeboden_datum, teller: swap.aangeboden_teller };
  const gevraagd: SwapShift = { datum: swap.gevraagd_datum, teller: swap.gevraagd_teller };
  const { onderwerp, tekst } = swapDoorgevenBericht({
    periode: swap.periode,
    aanvrager: swap.aanvrager,
    collega: swap.collega,
    aangeboden,
    gevraagd,
  });
  // The two who swapped are in the CC with the Planner.
  const cc = [swap.aanvrager, swap.collega, DOORGEVEN_CC_PLANNER];
  const result = await sendVerzendlijst(
    buildVerzendlijst({ soort: 'RUIL_DOORGEVEN', automatisch: true, periode: swap.periode }, [
      { soort: 'RUIL_DOORGEVEN' as const, codenaam: DOORGEVEN_AAN, onderwerp, tekst, cc },
    ]),
    swap.periode_id
  );
  if (!result.ok) {
    console.error(`[melding-mail] RUIL_DOORGEVEN not sent: ${result.message}`);
    return result.geenAdres ? 'NO_ADDRESS' : 'FAILED';
  }
  // The roosterbureau knows these two diensten now, as the swap left them (2.12.0, lib/roosterbureauStand.ts).
  legStandVast(swap.periode_id, [
    { slot_id: swap.aangeboden_slot_id, person_id: swap.respondent_person_id },
    { slot_id: swap.gevraagde_slot_id, person_id: swap.aanvrager_person_id },
  ]);
  return 'SENT';
}

function enqueue(melding: Mail): void {
  db.prepare(
    `INSERT INTO dienstrooster_mail_queue (id, period_id, swap_id, soort, melding_json, aangemaakt_op)
     VALUES (?, ?, ?, ?, ?, ?)`
  ).run(
    crypto.randomUUID(),
    melding.periodId,
    melding.swapId ?? null,
    melding.soort,
    JSON.stringify(melding),
    new Date().toISOString()
  );
}

/**
 * A request is off (withdrawn or lapsed) before its mails ever went out:
 * drop them. Returns whether the colleague's request mail was among them -
 * then they never heard of it, and a mail saying it is off would only
 * confuse.
 */
function dropQueuedRequest(swapId: string): boolean {
  const removed = db
    .prepare(
      `DELETE FROM dienstrooster_mail_queue
       WHERE swap_id = ? AND soort IN ('RUILVERZOEK', 'RUIL_BEVESTIGING', 'RUIL_HERINNERING', 'RUIL_HERINNERING_BEVESTIGING')
       RETURNING soort`
    )
    .all(swapId) as Array<{ soort: string }>;
  return removed.some((r) => r.soort === 'RUILVERZOEK');
}

/**
 * Request mails still on their way out, by swap: a withdrawal waits for
 * its request mail to be sent or queued first. Otherwise a withdrawal made
 * while the request mail was still being tried could go out, after which
 * the request mail failed and was queued - and the colleague heard of a
 * withdrawal for a request they never got.
 */
const requestsInFlight = new Map<string, Promise<void>>();

/** Resolves once the mail is sent, queued or skipped. Never rejects. */
export function mailMelding(melding: Mail): Promise<void> {
  const run = sendOrQueue(melding);
  const swapId = melding.swapId;
  if (melding.soort === 'RUILVERZOEK' && swapId) {
    requestsInFlight.set(swapId, run);
    void run.then(() => {
      if (requestsInFlight.get(swapId) === run) requestsInFlight.delete(swapId);
    });
  }
  return run;
}

async function sendOrQueue(melding: Mail): Promise<void> {
  try {
    if (melding.soort === 'RUIL_INGETROKKEN' && melding.swapId) {
      await requestsInFlight.get(melding.swapId);
      if (dropQueuedRequest(melding.swapId)) return;
    }
    if (!verzendlijstMailConfigured()) {
      enqueue(melding);
      return;
    }
    const delivery = await deliver(melding);
    if (delivery === 'FAILED' || delivery === 'NO_ADDRESS') enqueue(melding);
  } catch (error) {
    console.error(`[melding-mail] ${templateName(melding)} failed`, error);
  }
}

/**
 * The roster is withdrawn (2.32.0): what still waits about a change or a swap in it is not true any more, and
 * would arrive after the mail that the roster is gone.
 */
export function schrapNaIntrekken(periodId: string): number {
  return db
    .prepare(`DELETE FROM dienstrooster_mail_queue WHERE period_id = ? AND soort IN ('ROOSTER_WIJZIGING', 'RUIL_DOORGEVEN', 'RUIL_UITKOMST')`)
    .run(periodId).changes;
}

/** What waits, for the beheerder: which kind, for whom, since when. No addresses and no texts. */
export function mailWachtrijItems(): Array<{ soort: string; codenaam: string; sinds: string; pogingen: number; laatste_poging_op: string | null }> {
  const rijen = db
    .prepare(`SELECT soort, melding_json, aangemaakt_op, pogingen, laatste_poging_op FROM dienstrooster_mail_queue WHERE ${KLAAR} ORDER BY aangemaakt_op, rowid`)
    .all(new Date().toISOString()) as Array<{ soort: string; melding_json: string; aangemaakt_op: string; pogingen: number; laatste_poging_op: string | null }>;
  return rijen.map((r) => {
    const mail = JSON.parse(r.melding_json) as Mail;
    const codenaam = 'doorgeven' in mail
      ? DOORGEVEN_AAN
      : ((db.prepare('SELECT codenaam FROM dienstrooster_person WHERE id = ?').get(mail.personId) as { codenaam: string } | undefined)?.codenaam ?? '');
    return { soort: r.soort, codenaam, sinds: r.aangemaakt_op, pogingen: r.pogingen, laatste_poging_op: r.laatste_poging_op };
  });
}

/** Mails that wait on purpose are no backlog. */
const KLAAR = `COALESCE(json_extract(melding_json, '$.wachtTot'), '') <= ?`;

export function queuedMailCount(now: Date = new Date()): number {
  return (db.prepare(`SELECT COUNT(*) AS n FROM dienstrooster_mail_queue WHERE ${KLAAR}`).get(now.toISOString()) as { n: number }).n;
}

/** Puts a mail in the queue that may go out from `wachtTot` on. The hourly run sends it when the app was restarted meanwhile. */
export function planMelding(melding: MeldingMail & { wachtTot: string }): void {
  enqueue(melding);
  verstuurOp(melding.wachtTot);
}

/** Takes the mails and in-app notices away that still wait about this dienst for this person, of these kinds. Returns how many. */
export function schrapWachtende(personId: string, slotId: string, richtingen: string[], now: Date = new Date()): number {
  const weg = db
    .prepare(
      `DELETE FROM dienstrooster_mail_queue
       WHERE json_extract(melding_json, '$.wachtTot') > ? AND json_extract(melding_json, '$.personId') = ?
         AND json_extract(melding_json, '$.wijziging.slotId') = ?
         AND json_extract(melding_json, '$.wijziging.richting') IN (SELECT value FROM json_each(?))
       RETURNING json_extract(melding_json, '$.wijziging.meldingId') AS melding`
    )
    .all(now.toISOString(), personId, slotId, JSON.stringify(richtingen)) as Array<{ melding: string }>;
  for (const w of weg) db.prepare('DELETE FROM dienstrooster_notification WHERE id = ?').run(w.melding);
  return weg.length;
}

/** A message about a dienst that has not gone out yet, whole: its mail and what it says in the app. */
export interface WachtendBericht {
  mail: { id: string; period_id: string; soort: string; melding_json: string; aangemaakt_op: string };
  melding: Record<string, string | number | null>;
}

export function wachtendeBerichten(slotId: string, now: Date = new Date()): WachtendBericht[] {
  const rijen = db
    .prepare(
      `SELECT id, period_id, soort, melding_json, aangemaakt_op FROM dienstrooster_mail_queue
       WHERE json_extract(melding_json, '$.wachtTot') > ? AND json_extract(melding_json, '$.wijziging.slotId') = ? ORDER BY aangemaakt_op, rowid`
    )
    .all(now.toISOString(), slotId) as Array<WachtendBericht['mail']>;
  return rijen
    .map((mail) => ({
    mail,
    melding: db.prepare('SELECT * FROM dienstrooster_notification WHERE id = ?').get((JSON.parse(mail.melding_json) as { wijziging: { meldingId: string } }).wijziging.meldingId) as WachtendBericht['melding'],
  }))
    .filter((b) => b.melding !== undefined);
}

/** Puts back what a change that was undone had taken away. It goes out at its own time. What went out meanwhile stays as it is. */
export function zetBerichtenTerug(berichten: WachtendBericht[]): void {
  const bestaat = db.prepare('SELECT 1 FROM dienstrooster_notification WHERE id = ?');
  for (const { mail, melding } of berichten) {
    if (bestaat.get(melding.id)) continue;
    const kolommen = Object.keys(melding);
    db.prepare(`INSERT INTO dienstrooster_notification (${kolommen.join(', ')}) VALUES (${kolommen.map(() => '?').join(', ')})`).run(...Object.values(melding));
    db.prepare('INSERT INTO dienstrooster_mail_queue (id, period_id, soort, melding_json, aangemaakt_op) VALUES (?, ?, ?, ?, ?)').run(
      mail.id, mail.period_id, mail.soort, mail.melding_json, mail.aangemaakt_op
    );
    verstuurOp((JSON.parse(mail.melding_json) as { wachtTot: string }).wachtTot);
  }
}

function verstuurOp(wachtTot: string): void {
  setTimeout(() => void flushMailQueue(), Math.max(0, Date.parse(wachtTot) - Date.now()) + 500).unref();
}

function inPrullenbak(periodId: string): boolean {
  return Boolean(db.prepare('SELECT 1 FROM dienstrooster_schedule_period WHERE id = ? AND verwijderd_op IS NOT NULL').get(periodId));
}

function stillRelevant(soort: string, swapId: string | null): boolean {
  if (!ONLY_WHILE_PENDING.has(soort as VerzendlijstSoort) || !swapId) return true;
  const swap = db.prepare('SELECT status FROM dienstrooster_swap_request WHERE id = ?').get(swapId) as
    | { status: string }
    | undefined;
  return swap?.status === 'PENDING';
}

let flushing = false;
let currentFlush: Promise<unknown> = Promise.resolve();

/** Resolves once no flush is running. For tests, which clean up after themselves. */
export function mailQueueSettled(): Promise<unknown> {
  return currentFlush;
}

/**
 * Drops what is too old or no longer applies. Runs even while sending
 * isn't set up, so the count on the period page (MailWarning) stays what
 * would really still go out.
 */
function pruneMailQueue(now: Date): number {
  const rows = db
    .prepare('SELECT id, swap_id, soort, aangemaakt_op FROM dienstrooster_mail_queue')
    .all() as Array<{ id: string; swap_id: string | null; soort: string; aangemaakt_op: string }>;
  const remove = db.prepare('DELETE FROM dienstrooster_mail_queue WHERE id = ?');
  let vervallen = 0;
  for (const row of rows) {
    if (now.getTime() - Date.parse(row.aangemaakt_op) > MAIL_QUEUE_MAX_AGE_MS || !stillRelevant(row.soort, row.swap_id)) {
      remove.run(row.id);
      vervallen++;
    }
  }
  return vervallen;
}

/**
 * Drops what is too old or no longer applies, then sends what is left,
 * oldest first. Stops at the first failure (the mail server is still
 * refusing; the next run tries again), but not at a mail without an
 * address: that one waits by itself. Sends nothing while sending isn't
 * set up. One run at a time.
 */
export function flushMailQueue(now: Date = new Date()): Promise<{ verstuurd: number; vervallen: number; over: number }> {
  if (flushing) return Promise.resolve({ verstuurd: 0, vervallen: 0, over: queuedMailCount() });
  flushing = true;
  const run = runFlush(now).finally(() => {
    flushing = false;
  });
  currentFlush = run.catch(() => {});
  return run;
}

async function runFlush(now: Date): Promise<{ verstuurd: number; vervallen: number; over: number }> {
  const result = { verstuurd: 0, vervallen: 0, over: 0 };
  try {
    result.vervallen = pruneMailQueue(now);
    if (!verzendlijstMailConfigured()) return result;
    const rows = db
      .prepare(`SELECT id, melding_json FROM dienstrooster_mail_queue WHERE ${KLAAR} ORDER BY aangemaakt_op, rowid`)
      .all(now.toISOString()) as Array<{ id: string; melding_json: string }>;
    const remove = db.prepare('DELETE FROM dienstrooster_mail_queue WHERE id = ?');
    for (const row of rows) {
      // Checked again per mail: an answer given while this run was sending
      // the ones before it makes a request mail pointless.
      const current = db
        .prepare('SELECT swap_id, soort, period_id FROM dienstrooster_mail_queue WHERE id = ?')
        .get(row.id) as { swap_id: string | null; soort: string; period_id: string } | undefined;
      if (!current) continue;
      if (!stillRelevant(current.soort, current.swap_id)) {
        remove.run(row.id);
        result.vervallen++;
        continue;
      }
      // A period in the prullenbak is closed to its people, the link in the mail too: the mail waits until the
      // period is back, and goes with it when it is purged (0.905.1).
      if (inPrullenbak(current.period_id)) continue;
      db.prepare(
        'UPDATE dienstrooster_mail_queue SET pogingen = pogingen + 1, laatste_poging_op = ? WHERE id = ?'
      ).run(now.toISOString(), row.id);
      const delivery = await deliver(JSON.parse(row.melding_json) as Mail);
      if (delivery === 'FAILED') break;
      if (delivery === 'NO_ADDRESS') continue;
      remove.run(row.id);
      if (delivery === 'SENT') result.verstuurd++;
    }
  } catch (error) {
    console.error('[melding-mail] wachtrij versturen mislukt', error);
  } finally {
    result.over = queuedMailCount();
  }
  return result;
}

/**
 * Called by lib/verzendlijstMail.ts after every successful send (an
 * invitation, a reminder, a new swap mail): sending works, so what waited
 * goes too. The flushing guard keeps the flush's own sends from starting
 * another run.
 */
export function flushAfterSend(): void {
  if (!flushing && queuedMailCount() > 0) void flushMailQueue();
}

function templateName(melding: Mail): string {
  if ('doorgeven' in melding) return melding.soort;
  return 'sleutel' in melding.template ? melding.template.sleutel : melding.template.naam;
}

/**
 * The colleague's mail about a new request. Anonymous, unlike the in-app
 * notice (SWAP_REQUESTED, which shows the requester's codenaam): see
 * lib/swapMailDetails.ts.
 */
export const SWAP_REQUESTED_MAIL_TEMPLATE = {
  naam: 'SWAP_REQUESTED_MAIL',
  onderwerp: 'Nieuw ruilverzoek',
  tekst: 'Beste {{codenaam}},\n\nEr is een ruilverzoek voor je ingediend met het volgende voorstel:\n\n{{details}}\n\n{{link}}',
};

/** The requester's confirmation that their swap request went out. Names nobody, like every mail before a swap goes through. */
export const SWAP_SUBMITTED_TEMPLATE = {
  naam: 'SWAP_SUBMITTED',
  onderwerp: 'Je ruilverzoek is verstuurd',
  tekst:
    'Beste {{codenaam}},\n\nJe ruilverzoek is verstuurd met het volgende voorstel:\n\n{{details}}\n\n' +
    'Je krijgt een mail zodra je collega het verzoek heeft goedgekeurd of afgewezen. ' +
    'Tot die tijd blijft je rooster zoals het is.\n\n{{link}}',
};

/** The confirmation for the colleague who approved a swap: now with the requester's name. */
export const SWAP_APPROVED_COLLEAGUE_TEMPLATE = {
  naam: 'SWAP_APPROVED_COLLEAGUE',
  onderwerp: 'Je hebt een ruil goedgekeurd',
  tekst: 'Beste {{codenaam}},\n\nJe hebt het ruilverzoek van {{aanvrager}} goedgekeurd. Je rooster is aangepast.\n\n{{details}}\n\n{{link}}',
};
