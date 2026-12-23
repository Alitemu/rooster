/**
 * Tells the people themselves that the planner changed a definitief roster by hand (2.30.0): who no longer
 * has the dienst and who has it now, in the app and by mail. Only the roosterbureau heard of it before.
 *
 * The mail waits until the change can no longer be undone (lib/pendingUndo.ts). Undoing it, or giving the
 * dienst back within that time, takes the message away as if nothing happened. After that the opposite
 * change is a message of its own.
 *
 * Names nobody else, like a swap that has not gone through, and gives no reason: why someone gives a dienst
 * away is between them and the planner. The AIOS has its own copy (lib/aiosWijzigingMelding.ts).
 */

import { db } from '@/db/client';
import { UNDO_VENSTER_MS } from '@/lib/pendingUndo';
import { insertNotification } from '@/lib/notifications';
import { planMelding, schrapWachtende } from '@/lib/meldingMail';
import { formatSwapDate } from '@/lib/swapMailDetails';
import { dienstWoord, saldoVoorJou, type OvernameKeuze } from '@/lib/overnameKeuze';
import type { Teller } from '@/lib/rosterBands';

type Richting = 'ERBIJ' | 'ERAF' | 'AFSPRAAK';

const EERSTE_ZIN: Record<Richting, string> = {
  ERBIJ: 'De planner heeft het rooster gewijzigd. Deze dienst staat nu op jouw naam:',
  ERAF: 'De planner heeft het rooster gewijzigd. Deze dienst staat niet meer op jouw naam:',
  AFSPRAAK: 'De planner heeft een afspraak vastgelegd over deze overgenomen dienst:',
};

function meld(periodId: string, slotId: string, personId: string, richting: Richting, saldo: string | null): void {
  const nu = new Date();
  // The opposite of a message that has not gone out yet: they never heard of it, so there is nothing to say.
  const tegen = richting === 'AFSPRAAK' ? ['AFSPRAAK'] : ['AFSPRAAK', richting === 'ERBIJ' ? 'ERAF' : 'ERBIJ'];
  const gesloopt = schrapWachtende(personId, slotId, tegen, nu);
  if (gesloopt > 0 && richting !== 'AFSPRAAK') return;

  const p = db.prepare('SELECT codenaam FROM dienstrooster_person WHERE id = ?').get(personId) as { codenaam: string } | undefined;
  const s = db
    .prepare('SELECT s.datum, st.teller FROM dienstrooster_shift_slot s JOIN dienstrooster_shift_type st ON st.id = s.shift_type_id WHERE s.id = ?')
    .get(slotId) as { datum: string; teller: Teller } | undefined;
  if (!p || !s) return;
  const onderwerp = richting === 'AFSPRAAK' ? 'Afspraak over een overgenomen dienst' : 'Je rooster is gewijzigd';
  const kern = [EERSTE_ZIN[richting], `${dienstWoord(s.teller, 1, true)} op ${formatSwapDate(s.datum)}`, saldo, 'Klopt dit niet? Neem dan contact op met de planner.']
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
    wachtTot: new Date(nu.getTime() + UNDO_VENSTER_MS).toISOString(),
    wijziging: { slotId, richting, meldingId },
  });
}

/** After a change by hand in a definitief roster. `keuze`: what was agreed, null for an ordinary change. */
export function meldWijziging(w: { periodId: string; slotId: string; vanId: string | null; naarId: string | null; keuze: OvernameKeuze | null }): void {
  const teller = tellerVan(w.slotId);
  if (!teller) return;
  if (w.vanId) meld(w.periodId, w.slotId, w.vanId, 'ERAF', w.keuze && saldoVoorJou(w.keuze, teller, 'van'));
  if (w.naarId) meld(w.periodId, w.slotId, w.naarId, 'ERBIJ', w.keuze && saldoVoorJou(w.keuze, teller, 'naar'));
}

/**
 * An agreement about a dienst that changed hands before: another choice, or a dienst that was empty first, where
 * who had it was told without one. `naarId` null: that one is told by meldWijziging.
 */
export function meldAfspraak(w: { periodId: string; slotId: string; vanId: string; naarId: string | null; keuze: OvernameKeuze }): void {
  const teller = tellerVan(w.slotId);
  if (!teller) return;
  const gewoon = 'Er is geen afspraak meer over je saldo. De dienst telt gewoon mee voor wie hem doet.';
  // The message that they lost or got the dienst still waits: that one says it then, instead of two mails.
  const zeg = (persoon: string, kant: 'van' | 'naar', eigen: Richting) => {
    const samen = schrapWachtende(persoon, w.slotId, [eigen]) > 0;
    meld(w.periodId, w.slotId, persoon, samen ? eigen : 'AFSPRAAK', saldoVoorJou(w.keuze, teller, kant) ?? (samen ? null : gewoon));
  };
  zeg(w.vanId, 'van', 'ERAF');
  if (w.naarId) zeg(w.naarId, 'naar', 'ERBIJ');
}

function tellerVan(slotId: string): Teller | null {
  const r = db.prepare('SELECT st.teller FROM dienstrooster_shift_slot s JOIN dienstrooster_shift_type st ON st.id = s.shift_type_id WHERE s.id = ?').get(slotId) as
    | { teller: Teller }
    | undefined;
  return r?.teller ?? null;
}
