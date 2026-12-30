'use client';

/**
 * The diensten on the name of somebody who does not take part that day (2.103.0, lib/dienstenNaVertrek.ts), on top of
 * the period page until each has somebody else. It names them and proposes nobody: the planner decides, with the
 * button Wijzigen in the roster. The AIOS has its own (components/AiosDienstenNaVertrek.tsx).
 */

import { DatumTekst } from '@/components/DatumVeld';
import { DIENST_NAAM } from '@/lib/dienstNaVertrekTekst';
import type { DienstNaVertrek } from '@/lib/dienstenNaVertrek';

const dag = (iso: string) => new Date(`${iso}T12:00:00`).toLocaleDateString('nl-NL', { weekday: 'short' });

export function DienstenNaVertrek({ diensten, onNaarRooster }: { diensten: DienstNaVertrek[]; onNaarRooster: () => void }) {
  if (diensten.length === 0) return null;
  return (
    <section id="diensten-na-vertrek" data-testid="diensten-na-vertrek" aria-label="Diensten zonder deelnemer" className="card p-4 border-2 border-dashed border-amber-700 bg-amber-50 space-y-2 text-sm text-amber-950">
      <h3 className="font-bold">
        ⚠ {diensten.length === 1 ? '1 dienst staat' : `${diensten.length} diensten staan`} bij iemand die dan niet meedoet
      </h3>
      <p>Geef elke dienst aan iemand anders met Wijzigen in het rooster. Een dienst verdwijnt uit deze lijst zodra dat gebeurd is.</p>
      <ul className="list-disc pl-5 max-h-60 overflow-auto">
        {diensten.map((d) => (
          <li key={d.slot_id}>
            {dag(d.datum)} <DatumTekst iso={d.datum} />, {DIENST_NAAM[d.teller] ?? 'dienst'}: {d.codenaam}
          </li>
        ))}
      </ul>
      <button type="button" onClick={onNaarRooster} className="font-medium text-blue-800 underline hover:text-blue-900">
        Naar het rooster
      </button>
    </section>
  );
}
