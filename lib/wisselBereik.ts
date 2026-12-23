/**
 * Whether a dienst moved by hand puts someone outside their own streefbereik (2.7.0, the planner's choice:
 * warn, never refuse). Said after Wisselen in the list, on the page of one person and when an empty
 * dienst gets someone: the one who took it may now have more than their range, the one who gave it fewer.
 *
 * The range is each person's own, saldo included (lib/rosterBands.ts computeMemberTargets), the same as
 * under the bars in Dienstdoende. Dienstdoende then shows the difference in red, and after publication it
 * counts in the next period (lib/carryOver.ts).
 */
import { db } from '@/db/client';
import { computeMemberTargets, type Teller } from './rosterBands';
import { bereikKort } from './bereikKort';
import { telwoord } from './telwoord';
import { overnameVerschil } from './overname';

const DIENST: Record<Teller, [string, string]> = {
  AVOND: ['avonddienst', 'avonddiensten'],
  WEEKEND: ['weekenddienst', 'weekenddiensten'],
  FEESTDAG: ['feestdagdienst', 'feestdagdiensten'],
};

export interface StandNaWissel {
  codenaam: string;
  aantal: number;
  min: number;
  max: number;
}

/** The warning in words, or null when both stay inside their range. Pure, for the tests. */
export function bereikWaarschuwingTekst(teller: Teller, ontvanger: StandNaWissel | null, afgever: StandNaWissel | null): string | null {
  const [een, meer] = DIENST[teller];
  const zinnen: string[] = [];
  if (ontvanger && ontvanger.aantal > ontvanger.max) {
    const teVeel = ontvanger.aantal - ontvanger.max;
    zinnen.push(`${ontvanger.codenaam} heeft nu ${telwoord(teVeel, een, meer)} meer dan het eigen bereik (${bereikKort(ontvanger.min, ontvanger.max)}).`);
  }
  if (afgever && afgever.aantal < afgever.min) {
    const tekort = afgever.min - afgever.aantal;
    zinnen.push(`${afgever.codenaam} heeft nu ${telwoord(tekort, een, meer)} minder dan het eigen bereik (${bereikKort(afgever.min, afgever.max)}).`);
  }
  return zinnen.length > 0 ? `Let op: ${zinnen.join(' ')}` : null;
}

/**
 * After the move, for the one who now has the dienst and, on a swap, the one who had it. A person without
 * a range in this period (not a member any more) is left out.
 */
export function bereikNaWissel(periodId: string, teller: Teller, ontvangerId: string, afgeverId: string | null): string | null {
  const doelen = computeMemberTargets(periodId);
  const telling = db.prepare(
    `SELECT COUNT(*) AS n FROM dienstrooster_assignment a
     JOIN dienstrooster_shift_slot s ON s.id = a.slot_id
     JOIN dienstrooster_shift_type st ON st.id = s.shift_type_id
     WHERE a.schedule_version_id = ? AND a.person_id = ? AND st.teller = ?`
  );
  const naam = db.prepare('SELECT codenaam FROM dienstrooster_person WHERE id = ?');
  // Diensten taken over by agreement are settled already (lib/overname.ts).
  const verschil = overnameVerschil(periodId);
  const stand = (id: string | null): StandNaWissel | null => {
    const doel = id ? doelen.get(id)?.[teller] : undefined;
    if (!id || !doel) return null;
    return {
      codenaam: (naam.get(id) as { codenaam: string } | undefined)?.codenaam ?? 'iemand',
      aantal: (telling.get(periodId, id, teller) as { n: number }).n + (verschil.get(`${id}|${teller}`)?.telling ?? 0),
      min: doel.min,
      max: doel.max,
    };
  };
  return bereikWaarschuwingTekst(teller, stand(ontvangerId), stand(afgeverId));
}
