/**
 * The address of the roosterbureau, one per dienst (2.99.0): the flow used to find it in its Excel list. Shared by
 * both diensten. The planner fills it in for their own dienst and it is there before the codenamen can become names
 * (2.103.0, lib/namen.ts zetOm). Once there it can be changed, not emptied: every swap goes to it.
 */

import { leesInstelling, zetInstelling } from './appSettings';
import { writeAuditLog } from './auditLog';
import { controleerAdres } from './persoonNaam';
import type { NaamDienst } from '@/db/namenZetten';

const sleutelVan = (dienst: NaamDienst) => `namen.roosterbureau.${dienst}`;

export const GEEN_ROOSTERBUREAU = 'Vul eerst het e-mailadres van het roosterbureau in.';

export function roosterbureauAdres(dienst: NaamDienst): string | null {
  return leesInstelling(sleutelVan(dienst)) ?? null;
}

export function bewaarRoosterbureauAdres(dienst: NaamDienst, ruw: unknown, actorId: string): { ok: true } | { ok: false; melding: string } {
  const adres = controleerAdres(ruw);
  if (!adres.ok) return adres;
  zetInstelling(sleutelVan(dienst), adres.email, actorId);
  // That it changed, not to what (lib/namen.ts).
  writeAuditLog({ actorId, entiteit: 'app_setting', entiteitId: sleutelVan(dienst), actie: 'UPDATE', nieuw: { wijziging: 'adres van het roosterbureau gewijzigd', dienst } });
  return { ok: true };
}
