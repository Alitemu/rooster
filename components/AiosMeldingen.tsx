'use client';

/**
 * The AIOS's Meldingen on their own page (2.18.0): a copy of the
 * achterwacht's components/NotificationCenter.tsx, not a change to it
 * (docs/development/diensten.md). What the AIOS's flow mails them about a
 * swap or their roster is here too (lib/aiosMeldingen.ts). No filter by
 * type: the list is short.
 */

import { useEffect, useRef, useState } from 'react';
import { withBasePath } from '@/lib/basePath';
import { foutTekst } from '@/lib/aiosFoutTekst';

interface Melding {
  id: string;
  type: string;
  onderwerp: string;
  inhoud: string;
  gelezen: boolean;
  aangemaakt_op: string;
}

export const AIOS_MELDING_LABELS: Record<string, string> = {
  RUILVERZOEK: '🔄 Ruilverzoek',
  RUIL_GOEDGEKEURD: '✓ Ruil gaat door',
  RUIL_AFGEWEZEN: '✗ Ruil gaat niet door',
  TOEWIJZING: '📅 Rooster gewijzigd',
  PUBLICATIE_BERICHT: '📢 Rooster',
};

const KLEUR: Record<string, string> = {
  RUILVERZOEK: 'text-amber-800 bg-amber-50',
  RUIL_GOEDGEKEURD: 'text-green-800 bg-green-50',
  RUIL_AFGEWEZEN: 'text-red-800 bg-red-50',
  TOEWIJZING: 'text-blue-800 bg-blue-50',
  PUBLICATIE_BERICHT: 'text-purple-800 bg-purple-50',
};

export function AiosMeldingen({ personId, verversen = 0 }: { personId: string; verversen?: number }) {
  const [meldingen, setMeldingen] = useState<Melding[]>([]);
  const [ongelezen, setOngelezen] = useState(0);
  const [laden, setLaden] = useState(true);
  const [fout, setFout] = useState<string | null>(null);
  const [alleenOngelezen, setAlleenOngelezen] = useState(false);
  const onderweg = useRef(new Set<string>());

  useEffect(() => {
    let actueel = true;
    setLaden(true);
    fetch(withBasePath(`/api/aios/deelnemer/${personId}/meldingen`))
      .then(async (res) => {
        const data = await res.json().catch(() => null);
        if (!res.ok || !data?.success) throw new Error(data?.error?.message || 'Laden van meldingen mislukt');
        if (!actueel) return;
        setMeldingen(data.data.meldingen);
        setOngelezen(data.data.ongelezen);
        setFout(null);
      })
      .catch((err) => actueel && setFout(foutTekst(err, 'Laden van meldingen mislukt')))
      .finally(() => actueel && setLaden(false));
    return () => {
      actueel = false;
    };
  }, [personId, verversen]);

  const doe = async (id: string, actie: 'gelezen' | 'verbergen') => {
    if (onderweg.current.has(id)) return;
    onderweg.current.add(id);
    const wasOngelezen = meldingen.some((m) => m.id === id && !m.gelezen);
    try {
      const res = await fetch(withBasePath(`/api/aios/deelnemer/${personId}/meldingen/${id}/${actie}`), { method: 'POST' });
      if (!res.ok) {
        const data = await res.json().catch(() => null);
        throw new Error(data?.error?.message || (actie === 'gelezen' ? 'Markeren als gelezen mislukt' : 'Verbergen van melding mislukt'));
      }
      setMeldingen((vorige) => (actie === 'verbergen' ? vorige.filter((m) => m.id !== id) : vorige.map((m) => (m.id === id ? { ...m, gelezen: true } : m))));
      if (wasOngelezen) setOngelezen((n) => Math.max(0, n - 1));
      setFout(null);
    } catch (err) {
      setFout(foutTekst(err, 'Er ging iets mis'));
    } finally {
      onderweg.current.delete(id);
    }
  };

  if (laden && meldingen.length === 0) return <p className="text-sm text-neutral-600">Meldingen laden...</p>;
  const zichtbaar = alleenOngelezen ? meldingen.filter((m) => !m.gelezen) : meldingen;

  return (
    <div className="space-y-3" data-testid="aios-meldingen">
      {fout && (
        <p role="alert" className="text-sm text-red-700">
          {fout}
        </p>
      )}
      <div className="flex flex-wrap items-center gap-4 text-sm">
        <span className="font-medium text-neutral-700">
          Ongelezen: <span data-testid="aios-ongelezen">{ongelezen}</span>
        </span>
        <label className="flex items-center gap-2">
          <input type="checkbox" checked={alleenOngelezen} onChange={(e) => setAlleenOngelezen(e.target.checked)} className="w-4 h-4" />
          Alleen ongelezen
        </label>
      </div>
      {zichtbaar.length === 0 && <p className="text-sm text-neutral-600">Geen meldingen</p>}
      {zichtbaar.map((m) => (
        <div
          key={m.id}
          data-testid="aios-melding"
          data-type={m.type}
          className={`card p-4 border-l-4 ${m.gelezen ? 'border-neutral-200 bg-neutral-50' : 'border-blue-600 bg-blue-50'}`}
        >
          <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
            <div className="min-w-0">
              <span className={`inline-block px-2 py-1 rounded text-xs font-medium ${KLEUR[m.type] ?? 'text-neutral-700 bg-neutral-100'}`}>
                {AIOS_MELDING_LABELS[m.type] ?? 'Melding'}
                {!m.gelezen && <span className="sr-only"> (ongelezen)</span>}
              </span>
              <h3 className="font-semibold text-neutral-900 mt-2">{m.onderwerp}</h3>
              <p className="text-sm text-neutral-700 mt-1 whitespace-pre-line break-words">{m.inhoud}</p>
              <p className="text-xs text-neutral-500 mt-2">
                {new Date(m.aangemaakt_op).toLocaleString('nl-NL', { day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit' })}
              </p>
            </div>
            <div className="flex shrink-0 gap-2 sm:flex-col sm:items-end">
              {!m.gelezen && (
                <button type="button" onClick={() => doe(m.id, 'gelezen')} className="px-3 py-1 rounded text-sm font-medium bg-blue-700 text-white hover:bg-blue-800">
                  Markeer als gelezen
                </button>
              )}
              <button type="button" onClick={() => doe(m.id, 'verbergen')} className="px-3 py-1 rounded text-sm font-medium bg-neutral-200 text-neutral-800 hover:bg-neutral-300">
                Verbergen
              </button>
            </div>
          </div>
        </div>
      ))}
    </div>
  );
}
