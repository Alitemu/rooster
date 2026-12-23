'use client';

/**
 * What removing the roster, going back to open or generating again does to the hand work (2.19.0): read
 * from GET /api/planner/period/[id]/vooraf, in the words of lib/voorafTekst.ts. `alleenBijVerschil`
 * shows nothing when nothing done by hand changes (under the button that generates again).
 */

import { useEffect, useState } from 'react';
import { withBasePath } from '@/lib/basePath';
import { overnamesVervallen, voorafGevolgen, voorafVerandertIets } from '@/lib/voorafTekst';
import type { VoorafOverzicht } from '@/lib/voorafAfspraken';

export function VoorafGevolgen({
  periodId,
  refreshKey,
  alleenBijVerschil = false,
  alleenOvernames = false,
  kop,
  testId = 'vooraf-gevolgen',
}: {
  periodId: string;
  refreshKey?: unknown;
  alleenBijVerschil?: boolean;
  /** Only what happens to the agreements about diensten taken over: the hand work goes anyway. */
  alleenOvernames?: boolean;
  kop?: string;
  testId?: string;
}) {
  const [overzicht, setOverzicht] = useState<(VoorafOverzicht & { overnames: number }) | null>(null);
  useEffect(() => {
    let actueel = true;
    fetch(withBasePath(`/api/planner/period/${periodId}/vooraf`))
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => actueel && setOverzicht(data?.data ?? null))
      .catch(() => actueel && setOverzicht(null));
    return () => {
      actueel = false;
    };
  }, [periodId, refreshKey]);
  if (!overzicht) return null;
  const vervallen = overnamesVervallen(overzicht.overnames);
  const vooraf = alleenOvernames || (alleenBijVerschil && !voorafVerandertIets(overzicht)) ? [] : voorafGevolgen(overzicht);
  const zinnen = vervallen ? [...vooraf, vervallen] : vooraf;
  if (zinnen.length === 0) return null;
  return (
    <div className="space-y-1 text-sm text-neutral-800" data-testid={testId}>
      {kop && <p className="font-medium">{kop}</p>}
      {zinnen.map((zin) => (
        <p key={zin}>{zin}</p>
      ))}
    </div>
  );
}
