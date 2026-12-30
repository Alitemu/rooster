'use client';

/**
 * The address of the roosterbureau on Namen en adressen, above the names (2.103.0): the planner fills it in for their
 * own dienst. It stood in the beheerder's settings under the whole list, where a planner never saw that it was missing.
 */

import { useState } from 'react';
import { withBasePath } from '@/lib/basePath';
import { foutTekst } from '@/lib/foutTekst';
import type { NaamDienst } from '@/lib/namen';

export function RoosterbureauAdres({ dienst, adres, onOpgeslagen }: { dienst: NaamDienst; adres: string | null; onOpgeslagen: (adres: string) => void }) {
  const [invoer, setInvoer] = useState(adres ?? '');
  const [bezig, setBezig] = useState(false);
  const [fout, setFout] = useState<string | null>(null);
  const [klaar, setKlaar] = useState(false);
  const gewijzigd = invoer.trim().toLowerCase() !== (adres ?? '');

  const opslaan = async () => {
    setBezig(true);
    setFout(null);
    setKlaar(false);
    try {
      const res = await fetch(withBasePath('/api/planner/namen/roosterbureau'), {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ dienst, adres: invoer }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.success) throw new Error(data?.error?.message || 'Opslaan is mislukt.');
      setInvoer(data.data.roosterbureau);
      setKlaar(true);
      onOpgeslagen(data.data.roosterbureau);
    } catch (err) {
      setFout(foutTekst(err, 'Opslaan is mislukt.'));
    } finally {
      setBezig(false);
    }
  };

  return (
    <section
      data-testid="roosterbureau-adres-vak"
      aria-label="E-mailadres van het roosterbureau"
      className={`card p-4 sm:p-6 space-y-2 border ${adres ? 'border-neutral-200' : 'border-amber-300 bg-amber-50'}`}
    >
      <label htmlFor="roosterbureau-adres" className="block text-lg font-bold text-neutral-900">
        E-mailadres van het roosterbureau
      </label>
      <p className="text-sm text-neutral-800">
        Hierheen gaan het definitieve rooster, elke ruil en elke latere wijziging.
        {!adres && ' Het is nog niet ingevuld. Zonder dit adres krijgt het roosterbureau niets.'}
      </p>
      <div className="flex flex-wrap gap-2">
        <input
          id="roosterbureau-adres"
          type="email"
          autoComplete="off"
          value={invoer}
          onChange={(e) => {
            setInvoer(e.target.value);
            setKlaar(false);
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && gewijzigd && !bezig) void opslaan();
          }}
          className="px-2 py-2 border rounded text-sm w-full sm:w-80 bg-white"
        />
        <button
          type="button"
          onClick={opslaan}
          disabled={bezig || !gewijzigd}
          className="px-3 py-2 rounded text-sm font-medium bg-blue-600 text-white hover:bg-blue-700 disabled:bg-neutral-500"
        >
          {bezig ? 'Bezig…' : 'Adres opslaan'}
        </button>
      </div>
      {fout && (
        <p role="alert" className="text-sm text-red-700">
          {fout}
        </p>
      )}
      {klaar && (
        <p role="status" className="text-sm text-green-700">
          Het adres is opgeslagen.
        </p>
      )}
    </section>
  );
}
