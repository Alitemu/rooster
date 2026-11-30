/**
 * The planner's reminder once the deadline for remarks has passed (2.9.0, the planner's wish): one mail per
 * publication to the codenaam Planner, the row the mail flow already has for the swaps it passes on
 * (lib/swapMailDetails.ts DOORGEVEN_CC_PLANNER), so the flow needs no change. The roster is never made
 * definitief by it: that stays the planner's step (lib/definitiefDeadline.ts).
 *
 * Run every hour with the other tasks (instrumentation-node.ts). Claimed before it is sent
 * (deadline_herinnering_op), so two ticks never both send it; given back when the mail fails, so the next
 * hour tries again. Without mail set up nothing is claimed: it goes once the mail works.
 */
import { db } from '@/db/client';
import { localIsoDate } from './localDate';
import { isoNaarInvoer } from './datumInvoer';
import { deadlineVoorbij } from './definitiefDeadline';
import { DOORGEVEN_CC_PLANNER } from './swapMailDetails';
import { buildVerzendlijst, type VerzendlijstBericht } from './verzendlijst';
import { sendVerzendlijst, verzendlijstMailConfigured } from './verzendlijstMail';

export function definitiefHerinneringBericht(periode: string, deadline: string): VerzendlijstBericht {
  return {
    soort: 'DEADLINE_DEFINITIEF',
    codenaam: DOORGEVEN_CC_PLANNER,
    personen: [],
    onderwerp: `Rooster ${periode}: de deadline voor opmerkingen is voorbij`,
    tekst:
      `De deadline voor opmerkingen over het voorlopige rooster van ${periode} was ${isoNaarInvoer(deadline)}.\n\n` +
      'Verwerk wat er binnenkwam en maak het rooster definitief op de periodepagina, bij Periode. ' +
      'Het rooster wordt niet vanzelf definitief.',
  };
}

export async function stuurDefinitiefHerinneringen(nu: Date = new Date()): Promise<number> {
  if (!verzendlijstMailConfigured()) return 0;
  const vandaag = localIsoDate(nu);
  const perioden = db
    .prepare(
      `SELECT sp.id, sp.naam, sp.definitief_deadline FROM dienstrooster_schedule_period sp
       JOIN dienstrooster_pool pl ON pl.id = sp.pool_id
       WHERE sp.status = 'GEPUBLICEERD' AND sp.definitief_op IS NULL AND sp.definitief_deadline IS NOT NULL
         AND sp.deadline_herinnering_op IS NULL AND sp.verwijderd_op IS NULL AND pl.type = 'ACHTERWACHT'`
    )
    .all() as Array<{ id: string; naam: string; definitief_deadline: string }>;
  let verstuurd = 0;
  for (const p of perioden) {
    if (!deadlineVoorbij(p.definitief_deadline, vandaag)) continue;
    const geclaimd = db
      .prepare('UPDATE dienstrooster_schedule_period SET deadline_herinnering_op = ? WHERE id = ? AND deadline_herinnering_op IS NULL')
      .run(nu.toISOString(), p.id);
    if (geclaimd.changes === 0) continue;
    const uit = await sendVerzendlijst(
      buildVerzendlijst({ soort: 'DEADLINE_DEFINITIEF', automatisch: true, periode: p.naam }, [definitiefHerinneringBericht(p.naam, p.definitief_deadline)])
    );
    if (!uit.ok) {
      db.prepare('UPDATE dienstrooster_schedule_period SET deadline_herinnering_op = NULL WHERE id = ?').run(p.id);
      continue;
    }
    verstuurd += 1;
  }
  return verstuurd;
}
