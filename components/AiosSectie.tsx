'use client';

/**
 * A section of the AIOS period page (1.13.0, lib/aiosIndeling.ts): the page shows one section at a time,
 * chosen in the list. Every section says its title and hint to the list itself (`meld`), wherever it is
 * on the page, so the list holds what is there and nothing else. A copy of the achterwacht's Section, not
 * shared with it (docs/development/diensten.md, "Copied, not changed").
 *
 * Until 2.16.0 it also folded, as an accordion with a pin (0.86.0): the planner's page behind
 * ?indeling=oud and the participant's page, which has tabs now (components/AiosDeelnemerTabs.tsx).
 */

import { createContext, useContext, useEffect, type ReactNode } from 'react';
import type { AiosOnderdeel } from '@/lib/aiosIndeling';

/** What a section says to the list of the new layout. */
export interface AiosMelding {
  titel: string;
  hint?: string;
}

/** The new layout, for the sections under it (components/AiosPeriodOverview.tsx). */
export interface AiosIndelingWaarde {
  actief: AiosOnderdeel;
  meld: (sleutel: AiosOnderdeel, melding: AiosMelding | null) => void;
}

export const AiosIndelingContext = createContext<AiosIndelingWaarde | null>(null);

/**
 * One section. `blijfGeladen` keeps the body mounted (hidden) while another
 * is chosen: for a body whose state must survive (unsaved choices, a
 * generation that runs) or that tells the hint what to say.
 */
export function AiosSectie({
  sleutel,
  titel,
  hint,
  testId,
  blijfGeladen = false,
  children,
}: {
  sleutel: string;
  titel: string;
  hint?: string;
  testId?: string;
  blijfGeladen?: boolean;
  children: ReactNode;
}) {
  const indeling = useContext(AiosIndelingContext)!;
  // Tell the list this section is there, with its title and hint, and that it left.
  const meld = indeling.meld;
  useEffect(() => {
    meld(sleutel as AiosOnderdeel, { titel, hint });
    return () => meld(sleutel as AiosOnderdeel, null);
  }, [meld, sleutel, titel, hint]);

  const actief = indeling.actief === sleutel;
  if (!actief && !blijfGeladen) return null;
  // A section whose state must survive (blijfGeladen) stays on the page unseen while another is chosen: in the
  // same element, only hidden, so React keeps what is in it (2.0.1: a different element for the two cases threw
  // away the unsaved choices about the feestdag blocks on the way to "Periode").
  // scroll-mt: under the blue bar, which sticks to the top below 1100 px. The title takes the focus after a choice.
  return (
    <div hidden={!actief} className="card p-4 sm:p-6 scroll-mt-28 min-[1100px]:scroll-mt-4" data-testid={testId} data-onderdeel={actief ? sleutel : undefined}>
      <h2 tabIndex={-1} className="text-xl font-bold text-neutral-900 focus:outline-none">
        {titel}
      </h2>
      {hint && <p className="text-sm text-neutral-500 mt-1">{hint}</p>}
      <div className="mt-4 space-y-3">{children}</div>
    </div>
  );
}
