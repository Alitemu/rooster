'use client';

/**
 * "Voorstellen voor herverdeling" for the AIOS (2.21.0), the AIOS's own copy of the achterwacht's
 * (components/RebalanceSuggestions.tsx): per suggestion which dienst or block could go from whom to whom, both
 * their numbers in words beside what is fair, and "Toepassen". Applying is the planner's change by hand
 * (POST .../rooster/wijzigen), with a reason on a published roster. The section is in the list only while
 * there is a suggestion (lib/aiosHerverdeling.ts), never on a definitief roster (2.26.0).
 */

import { useCallback, useEffect, useState } from 'react';
import { withBasePath } from '@/lib/basePath';
import { foutTekst } from '@/lib/aiosFoutTekst';
import { telwoord } from '@/lib/aiosTelwoord';
import { EERLIJK_SOORTEN, bereikWoorden } from '@/lib/aiosEerlijk';
import { AiosSectie } from '@/components/AiosSectie';
import { REDEN_MAX } from '@/components/AiosRoosterWijzigen';
import type { AiosVoorstel, AiosVoorstelKant } from '@/lib/aiosHerverdeling';

const datumKort = (datum: string) =>
  new Date(`${datum}T12:00:00`).toLocaleDateString('nl-NL', { weekday: 'short', day: 'numeric', month: 'short' });

function wanneer(v: AiosVoorstel): string {
  return v.van_datum === v.tot_datum ? `${v.naam} ${datumKort(v.van_datum)}` : `${v.naam} ${datumKort(v.van_datum)} tot en met ${datumKort(v.tot_datum)}`;
}

function kant(v: AiosVoorstel, k: AiosVoorstelKant): string {
  const s = EERLIJK_SOORTEN.find((x) => x.soort === v.soort)!;
  return `${k.codenaam} heeft nu ${telwoord(k.aantal, s.enkelvoud, s.meervoud)}. Eerlijk is ${bereikWoorden(k.bereik)}.`;
}

export function AiosHerverdeling({
  periodId,
  status,
  definitief,
  versie,
  onHandmatig,
}: {
  periodId: string;
  status: string;
  definitief: boolean;
  versie: number;
  onHandmatig: () => void;
}) {
  const [voorstellen, setVoorstellen] = useState<AiosVoorstel[] | null>(null);
  const [fout, setFout] = useState<string | null>(null);
  const [bezig, setBezig] = useState<string | null>(null);
  const [reden, setReden] = useState('');
  const [klaar, setKlaar] = useState<string | null>(null);
  const metReden = status === 'GEPUBLICEERD';

  const laad = useCallback(async () => {
    try {
      const res = await fetch(withBasePath(`/api/aios/periode/${periodId}/herverdeling`));
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.success) throw new Error(data?.error?.message || 'Laden van de voorstellen is mislukt');
      setVoorstellen(data.data);
    } catch (err) {
      setFout(foutTekst(err, 'Laden van de voorstellen is mislukt'));
    }
  }, [periodId]);

  useEffect(() => {
    if (!definitief && (status === 'GEGENEREERD' || status === 'GEPUBLICEERD')) void laad();
    else setVoorstellen([]);
  }, [laad, status, definitief, versie]);

  const pas = async (v: AiosVoorstel) => {
    const sleutel = v.diensten.join('|');
    setBezig(sleutel);
    setFout(null);
    setKlaar(null);
    try {
      const res = await fetch(withBasePath(`/api/aios/periode/${periodId}/rooster/wijzigen`), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          wijzigingen: v.diensten.map((d) => ({ dienst_id: d, aios_id: v.naar.person_id, was: v.van.person_id })),
          ...(metReden ? { reden: reden.trim() } : {}),
        }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.success) throw new Error(data?.error?.message || 'Toepassen is mislukt');
      setKlaar(`${wanneer(v)}: nu ${v.naar.codenaam}.`);
      setReden('');
      onHandmatig();
      await laad();
    } catch (err) {
      setFout(foutTekst(err, 'Toepassen is mislukt'));
    } finally {
      setBezig(null);
    }
  };

  if (!voorstellen || voorstellen.length === 0) {
    // Not in the list while there is nothing to propose (the roster shows what was applied).
    return null;
  }

  return (
    <AiosSectie
      sleutel="herverdeling"
      titel="Voorstellen voor herverdeling"
      hint={voorstellen.length === 1 ? '1 voorstel' : `${voorstellen.length} voorstellen`}
      testId="aios-herverdeling"
    >
      <div className="space-y-3">
        <p className="text-sm text-neutral-700">
          Een AIOS met meer van een soort dan eerlijk kan een dienst afgeven aan een AIOS die nog ruimte heeft. Er gaat
          pas iets over als je op Toepassen klikt. Daarna kun je het ongedaan maken bij het dienstrooster.
        </p>
        {metReden && (
          <label className="block text-sm">
            <span className="block text-xs font-medium text-neutral-700 mb-1">Reden (verplicht: het rooster is gepubliceerd)</span>
            <input
              type="text"
              value={reden}
              maxLength={REDEN_MAX}
              disabled={bezig !== null}
              onChange={(e) => setReden(e.target.value)}
              className="w-full px-2 py-1 border rounded text-sm"
            />
          </label>
        )}
        {klaar && (
          <p role="status" className="text-sm text-green-800">
            {klaar}
          </p>
        )}
        {fout && (
          <p role="alert" className="text-sm text-red-700">
            {fout}
          </p>
        )}
        <ul className="space-y-2">
          {voorstellen.map((v) => {
            const sleutel = v.diensten.join('|');
            return (
              <li key={sleutel} className="rounded border border-neutral-300 p-3 text-sm space-y-1" data-testid="aios-voorstel">
                <p className="font-medium">
                  {wanneer(v)}: van {v.van.codenaam} naar {v.naar.codenaam}
                </p>
                <p>{kant(v, v.van)}</p>
                <p>{kant(v, v.naar)}</p>
                {v.waarschuwingen.map((t) => (
                  <p key={t} className="text-amber-900">
                    ⚠ {t}
                  </p>
                ))}
                <button
                  type="button"
                  className="btn-primary disabled:opacity-50 disabled:cursor-not-allowed"
                  disabled={bezig !== null || (metReden && reden.trim() === '')}
                  onClick={() => void pas(v)}
                >
                  {bezig === sleutel ? 'Bezig...' : 'Toepassen'}
                </button>
              </li>
            );
          })}
        </ul>
      </div>
    </AiosSectie>
  );
}
