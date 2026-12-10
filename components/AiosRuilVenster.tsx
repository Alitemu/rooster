'use client';

/**
 * "Ruilverzoek indienen" for an AIOS (2.11.0): opened by "Dienst ruilen" behind a dienst in Jouw rooster,
 * with that dienst's eenheid chosen (a whole block when the dienst is part of one). The colleagues' equal
 * eenheden that break no hard rule for either (lib/aiosRuilen.ts), a note, and "Vraag aan" per colleague.
 * Until 2.11.0 this was the part "Een dienst ruilen" of components/AiosRuilen.tsx. The AIOS's own copy of the
 * achterwacht's dialog idea (docs/development/diensten.md, "Copied, not changed"): the AIOS swaps eenheden,
 * not single slots, so it shares no code with components/SwapRequestDialog.tsx.
 */

import { useEffect, useState } from 'react';
import { withBasePath } from '@/lib/basePath';
import { useAiosDialoogSluiten, useAiosScrollSlot } from '@/lib/aiosDialoog';
import type { EenheidUit, Kandidaat } from '@/lib/aiosRuilen';
import { foutTekst } from '@/lib/aiosFoutTekst';

const kort = (d: string) => new Date(`${d}T12:00:00`).toLocaleDateString('nl-NL', { weekday: 'short', day: 'numeric', month: 'short' });
export const aiosEenheidTekst = (e: EenheidUit) => (e.van === e.tot ? `${e.naam}, ${kort(e.van)}` : `${e.naam}, ${kort(e.van)} t/m ${kort(e.tot)}`);

async function json(res: Response, fallback: string) {
  const data = await res.json().catch(() => null);
  if (!res.ok || !data?.success) throw new Error(data?.error?.message || fallback);
  return data.data;
}

export function AiosRuilVenster({
  personId,
  periodId,
  eenheid,
  onSluit,
  onVerstuurd,
}: {
  personId: string;
  periodId: string;
  eenheid: EenheidUit;
  onSluit: () => void;
  /** The request went out: what to tell the AIOS on the page. */
  onVerstuurd: (melding: string) => void;
}) {
  const [kandidaten, setKandidaten] = useState<Kandidaat[] | null>(null);
  const [toelichting, setToelichting] = useState('');
  const [bezig, setBezig] = useState(false);
  const [fout, setFout] = useState<string | null>(null);

  useAiosScrollSlot(true);
  const sluitAchtergrond = useAiosDialoogSluiten(true, onSluit, !bezig);

  useEffect(() => {
    let actueel = true;
    fetch(withBasePath(`/api/aios/deelnemer/${personId}/periode/${periodId}/ruilen/kandidaten?eenheid=${encodeURIComponent(eenheid.id)}`))
      .then((res) => json(res, 'Laden is mislukt.'))
      .then((lijst) => actueel && setKandidaten(lijst))
      .catch((err) => actueel && setFout(foutTekst(err, 'Laden is mislukt.')));
    return () => {
      actueel = false;
    };
  }, [personId, periodId, eenheid.id]);

  const vraag = async (k: Kandidaat) => {
    setBezig(true);
    setFout(null);
    try {
      const data = await json(
        await fetch(withBasePath(`/api/aios/deelnemer/${personId}/periode/${periodId}/ruilen`), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ aangeboden: eenheid.id, gevraagd: k.eenheid.id, toelichting }),
        }),
        'Dat is mislukt.'
      );
      onVerstuurd(
        data.mail
          ? 'Je ruilverzoek is verstuurd. Je ziet het bij Ruilverzoeken bekijken.'
          : 'Je ruilverzoek is verstuurd. Je ziet het bij Ruilverzoeken bekijken. Er ging geen mail: de mail voor de AIOS is nog niet ingesteld.'
      );
    } catch (err) {
      setFout(foutTekst(err, 'Dat is mislukt.'));
      setBezig(false);
    }
  };

  const knop = 'px-3 py-1 rounded text-sm font-medium bg-neutral-200 text-neutral-900 hover:bg-neutral-300 disabled:opacity-50';

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Ruilverzoek indienen"
      onClick={sluitAchtergrond}
      className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-50 p-4"
    >
      <div className="card p-4 sm:p-6 max-w-md w-full max-h-full overflow-y-auto space-y-3 text-sm" data-testid="aios-ruil-kandidaten">
        <h2 className="text-xl font-bold">Ruilverzoek indienen</h2>
        <p className="font-medium">Ruilen: {aiosEenheidTekst(eenheid)}</p>
        {eenheid.id.startsWith('blok:') && <p className="text-neutral-700">Deze dienst hoort bij een blok. Je ruilt het hele blok.</p>}
        <p className="text-neutral-700">
          Ruil een blok tegen een blok van dezelfde soort. Een losse dienst ruil je tegen een gelijkwaardige: een dagdienst en een avonddienst in het
          weekend zijn gelijkwaardig. Je collega keurt het goed of wijst het af. De app laat alleen ruilen zien die voor jullie allebei binnen de regels
          blijven.
        </p>
        {kandidaten === null && !fout ? (
          <p className="text-neutral-600">Laden...</p>
        ) : kandidaten !== null && kandidaten.length === 0 ? (
          <p>Er is geen collega met een gelijkwaardige dienst waarmee deze ruil binnen de regels blijft.</p>
        ) : kandidaten !== null ? (
          <>
            <label className="block">
              <span className="block text-xs text-neutral-600">Toelichting voor je collega (mag leeg)</span>
              <input type="text" maxLength={200} value={toelichting} onChange={(e) => setToelichting(e.target.value)} className="w-full px-2 py-1 border rounded text-sm" />
            </label>
            <ul className="divide-y">
              {kandidaten.map((k) => (
                <li key={k.eenheid.id} className="flex items-center justify-between gap-2 py-1.5">
                  <span>
                    <span className="font-medium">{k.collega.codenaam}</span>: {aiosEenheidTekst(k.eenheid)}
                  </span>
                  <button
                    type="button"
                    className={knop}
                    disabled={bezig}
                    aria-label={`Vraag ${k.collega.codenaam}: ${aiosEenheidTekst(k.eenheid)}`}
                    onClick={() => vraag(k)}
                  >
                    Vraag aan
                  </button>
                </li>
              ))}
            </ul>
          </>
        ) : null}
        {fout && (
          <p role="alert" className="text-red-700">
            {fout}
          </p>
        )}
        <button type="button" className={knop} disabled={bezig} onClick={onSluit}>
          Annuleren
        </button>
      </div>
    </div>
  );
}
