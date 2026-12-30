'use client';

/**
 * "Overgenomen diensten" (docs/overname-plan.md): the changes by hand in a definitief roster, what was agreed
 * about the saldo of both and in which period that counts. The choice can change until that period has a
 * roster. A change of before 2.30.0 is here too, so what was agreed about it can still be laid down.
 */

import { useCallback, useEffect, useState } from 'react';
import { withBasePath } from '@/lib/basePath';
import { foutTekst } from '@/lib/foutTekst';
import { DatumTekst } from '@/components/DatumVeld';
import { KEUZE_LABEL, OVERNAME_KEUZES, dienstWoord, isAfspraak, saldoZin, vervaltSlot, type OvernameKeuze } from '@/lib/overnameKeuze';
import type { OvernameRegel } from '@/lib/overnameBoeking';

function meetelZin(r: OvernameRegel): string | null {
  if (r.vervallen) return `Vervallen, omdat de dienst daarna nog is gewijzigd${vervaltSlot(r.verwerkt_in)}`;
  if (!isAfspraak(r.keuze) || r.keuze === 'ONDERLING') return null;
  return r.telt_in ? `Telt mee in ${r.telt_in}.` : 'Telt mee in de eerste periode hierna die nog geen rooster heeft.';
}

export function OvernameLijst({ periodId, onGewijzigd }: { periodId: string; onGewijzigd?: () => void }) {
  const [regels, setRegels] = useState<OvernameRegel[] | null>(null);
  const [definitief, setDefinitief] = useState(true);
  const [fout, setFout] = useState<string | null>(null);
  const [bezig, setBezig] = useState(false);

  const laad = useCallback(async () => {
    try {
      const res = await fetch(withBasePath(`/api/planner/period/${periodId}/overnames`));
      const data = await res.json();
      if (!res.ok) throw new Error(typeof data.error === 'string' ? data.error : data.error?.message);
      setRegels(data.data.regels);
      setDefinitief(data.data.definitief);
      setFout(null);
    } catch (err) {
      setFout(foutTekst(err, 'Laden van de overgenomen diensten mislukt'));
    }
  }, [periodId]);

  useEffect(() => {
    laad();
  }, [laad]);

  const kies = async (r: OvernameRegel, keuze: OvernameKeuze) => {
    setBezig(true);
    setFout(null);
    try {
      const res = await fetch(withBasePath(`/api/planner/period/${periodId}/overnames`), {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: r.id, slot_id: r.slot_id, keuze }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(typeof data.error === 'string' ? data.error : data.error?.message);
      setRegels(data.data.regels);
      onGewijzigd?.();
    } catch (err) {
      setFout(foutTekst(err, 'Opslaan van de keuze mislukt'));
    } finally {
      setBezig(false);
    }
  };

  return (
    <div className="space-y-4" data-testid="overgenomen-diensten">
      <p className="text-sm text-neutral-600">
        Diensten die je in het definitieve rooster met de hand op een ander hebt gezet, met de afspraak over het saldo. De
        app verrekent die vanzelf in de eerste periode hierna die nog geen rooster heeft. Tot dan kun je de keuze nog
        wijzigen. Een ruil tussen collega&apos;s staat bij Ruilverzoeken.
      </p>
      {fout && (
        <p role="alert" className="text-sm text-red-700">
          {fout}
        </p>
      )}
      {regels === null && !fout && <p className="text-sm text-neutral-600">Laden...</p>}
      {regels?.length === 0 && <p className="text-sm text-neutral-600">Er is nog geen dienst overgenomen.</p>}
      <ul className="space-y-3">
        {regels?.map((r) => (
          <li key={r.id ?? r.slot_id} className={`card p-4 space-y-2 ${r.vervallen ? 'bg-neutral-50' : ''}`} data-testid="overname-regel">
            <p className="text-sm font-medium text-neutral-900">
              {dienstWoord(r.teller, 1, true)} van <DatumTekst iso={r.datum} />
            </p>
            <p className="text-sm text-neutral-700">
              Eerst {r.van}, daarna {r.naar}.
            </p>
            {r.open && definitief && !(r.vertrokken && r.keuze === 'GEWOON') ? (
              <select
                aria-label={`Afspraak over de ${dienstWoord(r.teller, 1)}`}
                value={r.keuze}
                disabled={bezig}
                onChange={(e) => kies(r, e.target.value as OvernameKeuze)}
                className="w-full sm:w-auto px-2 py-1 border rounded text-sm"
              >
                {OVERNAME_KEUZES.filter((k) => !r.vertrokken || k === 'GEWOON' || k === r.keuze).map((k) => (
                  <option key={k} value={k}>
                    {KEUZE_LABEL[k]}
                  </option>
                ))}
              </select>
            ) : (
              <p className="text-sm text-neutral-700">{KEUZE_LABEL[r.keuze]}</p>
            )}
            {!r.vervallen && <p className="text-sm text-neutral-700">{saldoZin(r.keuze, r.teller, r.naar, r.van, r.te_laat)}</p>}
            {meetelZin(r) && <p className="text-xs text-neutral-600">{meetelZin(r)}</p>}
            {r.wacht.length > 0 && (
              <p className="text-xs text-neutral-600">
                {r.wacht.join(' en ')} {r.wacht.length === 1 ? 'doet' : 'doen'} die periode niet mee. Dat deel wacht tot de eerste
                periode waarin {r.wacht.length === 1 ? 'die persoon weer meedoet' : 'zij weer meedoen'}.
              </p>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}
