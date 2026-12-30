'use client';

/**
 * The diensten on the name of an AIOS who does not take part that day (2.103.0, lib/aiosDienstenNaVertrek.ts), on top
 * of the AIOS's period page until each has somebody else. The AIOS's own copy of components/DienstenNaVertrek.tsx
 * (docs/development/diensten.md, "Copied, not changed"). It proposes nobody.
 */

import { DatumTekst } from '@/components/DatumVeld';
import { weekdagKort } from '@/lib/aiosDiensten';
import type { AiosDienstNaVertrek } from '@/lib/aiosDienstenNaVertrek';

export function AiosDienstenNaVertrek({ diensten, onNaarRooster }: { diensten: AiosDienstNaVertrek[]; onNaarRooster: () => void }) {
  if (diensten.length === 0) return null;
  return (
    <section data-testid="aios-diensten-na-vertrek" aria-label="Diensten zonder deelnemer" className="card p-4 border-2 border-dashed border-amber-700 bg-amber-50 space-y-2 text-sm text-amber-950">
      <h3 className="font-bold">
        ⚠ {diensten.length === 1 ? '1 dienst staat' : `${diensten.length} diensten staan`} bij een AIOS die dan niet meedoet
      </h3>
      <p>Geef elke dienst aan een andere AIOS in het dienstrooster. Een dienst verdwijnt uit deze lijst zodra dat gebeurd is.</p>
      <ul className="list-disc pl-5 max-h-60 overflow-auto">
        {diensten.map((d) => (
          <li key={d.slot_id}>
            {weekdagKort(d.datum)} <DatumTekst iso={d.datum} />, {d.naam.toLowerCase()}: {d.codenaam}
          </li>
        ))}
      </ul>
      <button type="button" onClick={onNaarRooster} className="font-medium text-blue-800 underline hover:text-blue-900">
        Naar het dienstrooster
      </button>
    </section>
  );
}
