/**
 * Tells the people themselves that the planner changed a definitief roster by hand (2.30.0): who no longer
 * has the dienst and who has it now, in the app and by mail. Only the roosterbureau heard of it before.
 *
 * The mail waits a quarter of an hour (2.33.0, the planner's wish; first as long as Ongedaan maken is there,
 * two minutes). Undoing the change puts the messages back as they were before it (bewaarBerichten,
 * maakBerichtenOngedaan). Giving the dienst back by hand within that time takes the message away as if
 * nothing happened. After that the opposite change is a message of its own.
 *
 * Who was promised a dienst fewer or more hears it when that lapses (kwijt), also when the dienst has passed
 * them already.
 *
 * Names nobody else, like a swap that has not gone through, and gives no reason: why someone gives a dienst
 * away is between them and the planner. The AIOS has its own copy (lib/aiosWijzigingMelding.ts).
 */

import { db } from '@/db/client';
import { insertNotification } from '@/lib/notifications';
import { planMelding, schrapWachtende, wachtendeBerichten, zetBerichtenTerug, type WachtendBericht } from '@/lib/meldingMail';
import { formatSwapDate } from '@/lib/swapMailDetails';
import { contactZin } from '@/lib/verzendlijst';
import { getContactPlanner } from '@/lib/appSettings';
import { dienstWoord, saldoVoorJou, type OvernameKeuze } from '@/lib/overnameKeuze';
import type { Teller } from '@/lib/rosterBands';

/** How long the mail waits. Longer than a change can be undone (lib/pendingUndo.ts). */
export const WIJZIGING_WACHT_MS = 15 * 60 * 1000;

type Richting = 'ERBIJ' | 'ERAF' | 'AFSPRAAK' | 'VERVALLEN';

const EERSTE_ZIN: Record<Richting, string> = {
  ERBIJ: 'De planner heeft het rooster gewijzigd. Deze dienst staat nu op jouw naam:',
  ERAF: 'De planner heeft het rooster gewijzigd. Deze dienst staat niet meer op jouw naam:',
  AFSPRAAK: 'De planner heeft een afspraak vastgelegd over deze overgenomen dienst:',
  VERVALLEN: 'De afspraak over je saldo bij deze dienst is vervallen:',
};
const OOK_VERVALLEN = 'De eerdere afspraak over je saldo bij deze dienst is vervallen.';
const WACHT = 'De afspraak over je saldo bij deze dienst telt niet mee zolang niemand de dienst doet.';

function meld(periodId: string, slotId: string, personId: string, richting: Richting, saldo: string | null): void {
  const nu = new Date();
  // What was still to be said about the saldo is said by this one, or no longer true.
  schrapWachtende(personId, slotId, ['AFSPRAAK', 'VERVALLEN'], nu);
  // The opposite of a message that has not gone out yet: they never heard of it, so there is nothing to say.
  if ((richting === 'ERBIJ' || richting === 'ERAF') && schrapWachtende(personId, slotId, [richting === 'ERBIJ' ? 'ERAF' : 'ERBIJ'], nu) > 0) return;

  const p = db.prepare('SELECT codenaam FROM dienstrooster_person WHERE id = ?').get(personId) as { codenaam: string } | undefined;
  const s = db
    .prepare('SELECT s.datum, st.teller FROM dienstrooster_shift_slot s JOIN dienstrooster_shift_type st ON st.id = s.shift_type_id WHERE s.id = ?')
    .get(slotId) as { datum: string; teller: Teller } | undefined;
  if (!p || !s) return;
  const onderwerp = richting === 'AFSPRAAK' || richting === 'VERVALLEN' ? 'Afspraak over een overgenomen dienst' : 'Je rooster is gewijzigd';
  const kern = [EERSTE_ZIN[richting], `${dienstWoord(s.teller, 1, true)} op ${formatSwapDate(s.datum)}`, saldo, `Klopt dit niet? ${contactZin(getContactPlanner())}`]
    .filter((x): x is string => x !== null)
    .join('\n\n');
  const meldingId = insertNotification({ personId, periodId, type: 'TOEWIJZING', onderwerp, inhoud: `Beste ${p.codenaam},\n\n${kern}` });
  planMelding({
    personId,
    periodId,
    template: { naam: 'ROSTER_CHANGED', onderwerp, tekst: `Beste {{codenaam}},\n\n${kern}\n\n{{link}}` },
    placeholders: { codenaam: p.codenaam },
    anderen: [],
    soort: 'ROOSTER_WIJZIGING',
    linkIntro: 'Bekijk je rooster via je persoonlijke link:',
    wachtTot: new Date(nu.getTime() + WIJZIGING_WACHT_MS).toISOString(),
    wijziging: { slotId, richting, meldingId },
  });
}

/**
 * After a change by hand in a definitief roster. `keuze`: what was agreed, null for an ordinary change.
 * `kwijt` and `wacht`: whose earlier agreement lapsed or waits with it (verwerkWissel, lib/overnameBoeking.ts).
 */
export function meldWijziging(w: {
  periodId: string;
  slotId: string;
  vanId: string | null;
  naarId: string | null;
  keuze: OvernameKeuze | null;
  kwijt?: string[];
  wacht?: string[];
  /** For who has it now, behind the rest: they get above their range with it (vertrokkenVoorJou). */
  extraNaar?: string | null;
}): void {
  const teller = tellerVan(w.slotId);
  if (!teller) return;
  const saldo = (persoon: string, kant: 'van' | 'naar') =>
    (w.keuze && saldoVoorJou(w.keuze, teller, kant)) ?? (w.kwijt?.includes(persoon) ? OOK_VERVALLEN : w.wacht?.includes(persoon) ? WACHT : null);
  if (w.vanId) meld(w.periodId, w.slotId, w.vanId, 'ERAF', saldo(w.vanId, 'van'));
  if (w.naarId) meld(w.periodId, w.slotId, w.naarId, 'ERBIJ', [saldo(w.naarId, 'naar'), w.extraNaar].filter(Boolean).join('\n\n') || null);
  for (const persoon of w.kwijt ?? []) {
    if (persoon === w.vanId || persoon === w.naarId) continue;
    // Not told yet that the dienst left them: then only that.
    if (schrapWachtende(persoon, w.slotId, ['ERAF']) > 0) meld(w.periodId, w.slotId, persoon, 'ERAF', null);
    else meld(w.periodId, w.slotId, persoon, 'VERVALLEN', 'Je krijgt er later dus geen dienst extra of minder voor.');
  }
}

/**
 * An agreement about a dienst that changed hands before: another choice (`was`: the one before it), or a dienst
 * that was empty first, where who had it was told without one. `naarId` null: that one is told by meldWijziging.
 */
export function meldAfspraak(w: { periodId: string; slotId: string; vanId: string; naarId: string | null; keuze: OvernameKeuze; was: OvernameKeuze | null }): void {
  const teller = tellerVan(w.slotId);
  if (!teller) return;
  const gewoon = 'Er is geen afspraak meer over je saldo. De dienst telt gewoon mee voor wie hem doet.';
  const zeg = (persoon: string, kant: 'van' | 'naar', eigen: Richting) => {
    const saldo = saldoVoorJou(w.keuze, teller, kant);
    const eerder = w.was && saldoVoorJou(w.was, teller, kant);
    // Nothing changes for this one of the two.
    if (saldo !== null && saldo === eerder) return;
    // The message that they lost or got the dienst still waits: that one says it then, instead of two mails.
    if (schrapWachtende(persoon, w.slotId, [eigen]) > 0) meld(w.periodId, w.slotId, persoon, eigen, saldo);
    else meld(w.periodId, w.slotId, persoon, 'AFSPRAAK', saldo === null ? gewoon : eerder ? `${saldo} Dit komt in plaats van de eerdere afspraak.` : saldo);
  };
  zeg(w.vanId, 'van', 'ERAF');
  if (w.naarId) zeg(w.naarId, 'naar', 'ERBIJ');
}

/** For undoing a change: what waited before it and which messages it made. */
interface Berichten {
  voor: WachtendBericht[];
  gemaakt: string[];
}

const meldingIds = (berichten: WachtendBericht[]) => berichten.map((b) => String(b.melding.id));

/** Keeps with the change that can be undone what waited before it (`voor`) and what it made. After its messages. */
export function bewaarBerichten(periodId: string, slotId: string, voor: WachtendBericht[]): void {
  const al = new Set(meldingIds(voor));
  const berichten: Berichten = { voor, gemaakt: meldingIds(wachtendeBerichten(slotId)).filter((id) => !al.has(id)) };
  db.prepare("UPDATE dienstrooster_pending_undo SET payload_json = json_set(payload_json, '$.berichten', json(?)) WHERE scope_id = ?").run(JSON.stringify(berichten), periodId);
}

/**
 * The messages as they were before the change, whoever they were for. False when one of them has gone out
 * already: then the opposite has to be told (meldWijziging).
 */
export function maakBerichtenOngedaan(slotId: string, berichten: Berichten | undefined): boolean {
  if (!berichten) return false;
  const nu = wachtendeBerichten(slotId);
  const wachten = new Set(meldingIds(nu));
  const bestaat = db.prepare('SELECT 1 FROM dienstrooster_notification WHERE id = ?');
  if (berichten.gemaakt.some((id) => !wachten.has(id) && bestaat.get(id))) return false;
  for (const b of nu) {
    db.prepare('DELETE FROM dienstrooster_mail_queue WHERE id = ?').run(b.mail.id);
    db.prepare('DELETE FROM dienstrooster_notification WHERE id = ?').run(b.melding.id);
  }
  zetBerichtenTerug(berichten.voor);
  return true;
}

function tellerVan(slotId: string): Teller | null {
  const r = db.prepare('SELECT st.teller FROM dienstrooster_shift_slot s JOIN dienstrooster_shift_type st ON st.id = s.shift_type_id WHERE s.id = ?').get(slotId) as
    | { teller: Teller }
    | undefined;
  return r?.teller ?? null;
}
