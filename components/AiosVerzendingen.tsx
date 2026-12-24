'use client';

/**
 * What became of each mailing of the AIOS (2.31.0, lib/aiosVerzending.ts; the AIOS's copy of components/Verzendingen.tsx): under Versturen the whole list,
 * and above the sections (`alleenAandacht`) only what needs a look, until the planner says it was looked into.
 */

import { useCallback, useEffect, useState } from 'react';
import { withBasePath } from '@/lib/basePath';
import { DatumTekst } from '@/components/DatumVeld';
import { AIOS_ROOSTERBUREAU_VERSTUURD } from '@/lib/aiosRoosterGewijzigd';
import { localIsoMinute } from '@/lib/localDate';
import { raadTekst, uitslagTekst } from '@/lib/aiosVerzendingTekst';
import type { PostvakFout } from '@/lib/terugmeldPostvak';
import type { AiosVerzending } from '@/lib/aiosVerzending';

const GEWIJZIGD = 'dienstrooster:aios-verzendingen-gewijzigd';

export function AiosVerzendingen({ periodId, refreshKey = '', alleenAandacht = false }: { periodId: string; refreshKey?: string; alleenAandacht?: boolean }) {
  const [lijst, setLijst] = useState<AiosVerzending[]>([]);
  const [postvakFout, setPostvakFout] = useState<PostvakFout | null>(null);
  const [bezig, setBezig] = useState(false);
  const [fout, setFout] = useState<string | null>(null);
  const url = withBasePath(`/api/aios/periode/${periodId}/verzendingen`);

  const laad = useCallback(async () => {
    const res = await fetch(url).catch(() => null);
    const data = await res?.json().catch(() => null);
    if (!res?.ok || !data?.success) return;
    setLijst(data.data.verzendingen);
    setPostvakFout(data.data.postvak_fout);
  }, [url]);

  useEffect(() => {
    void laad();
    const opnieuw = () => void laad();
    // The outcome comes in by itself, half an hour or more after the mailing: a page left open shows it too.
    const alsZichtbaar = () => {
      if (document.visibilityState === 'visible') void laad();
    };
    const klok = setInterval(alsZichtbaar, 60_000);
    document.addEventListener('visibilitychange', alsZichtbaar);
    window.addEventListener(GEWIJZIGD, opnieuw);
    window.addEventListener(AIOS_ROOSTERBUREAU_VERSTUURD, opnieuw);
    return () => {
      clearInterval(klok);
      document.removeEventListener('visibilitychange', alsZichtbaar);
      window.removeEventListener(GEWIJZIGD, opnieuw);
      window.removeEventListener(AIOS_ROOSTERBUREAU_VERSTUURD, opnieuw);
    };
  }, [laad, refreshKey]);

  const gecontroleerd = async (id: string) => {
    setBezig(true);
    setFout(null);
    const res = await fetch(url, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id }) }).catch(() => null);
    if (!res?.ok) setFout('Vastleggen is mislukt. Probeer het opnieuw.');
    setBezig(false);
    window.dispatchEvent(new Event(GEWIJZIGD));
  };

  const tonen = alleenAandacht ? lijst.filter((v) => v.aandacht) : lijst;
  if (tonen.length === 0) return null;
  // 2.32.0: the mails about swaps and changes apart, or they push the mailings away. One that needs a look stays in sight.
  const los = alleenAandacht ? [] : tonen.filter((v) => v.los && !v.aandacht);
  const gewoon = tonen.filter((v) => !los.includes(v));

  const regel = (v: AiosVerzending) => {
    const op = localIsoMinute(new Date(v.verstuurd_op));
    return (
      <li key={v.id} className={`rounded border p-3 text-sm ${v.aandacht ? 'border-amber-300 bg-amber-50 text-amber-900' : 'border-neutral-200 text-neutral-700'}`}>
        <p className="font-medium">
          {v.soort}
          {v.automatisch ? ' (automatisch)' : ''}, <DatumTekst iso={op.slice(0, 10)} /> om {op.slice(11)}
        </p>
        <p>{uitslagTekst(v)}</p>
        {v.aandacht && (
          <>
            <p className="mt-1">{raadTekst(v)}</p>
            <button
              type="button"
              onClick={() => gecontroleerd(v.id)}
              disabled={bezig}
              className="mt-2 px-3 py-1.5 rounded font-medium bg-amber-700 text-white hover:bg-amber-800 disabled:bg-neutral-500"
            >
              Ik heb het gecontroleerd
            </button>
          </>
        )}
      </li>
    );
  };

  return (
    <div className="space-y-2" data-testid={alleenAandacht ? 'verzendingen-aandacht' : 'verzendingen'}>
      {!alleenAandacht && <p className="text-sm font-medium text-neutral-900">Verstuurde mails</p>}
      {!alleenAandacht && postvakFout && (
        <p className="text-sm text-amber-900" data-testid="postvak-fout">
          Op <DatumTekst iso={localIsoMinute(new Date(postvakFout.op)).slice(0, 10)} /> om {localIsoMinute(new Date(postvakFout.op)).slice(11)} kon de app
          niet nakijken of de stroom de mails heeft verstuurd. {postvakFout.melding}
        </p>
      )}
      <ul className="space-y-2">{gewoon.slice(0, alleenAandacht ? undefined : 5).map(regel)}</ul>
      {!alleenAandacht && gewoon.length > 5 && (
        <details>
          <summary className="cursor-pointer text-sm text-blue-700">Eerdere mails tonen</summary>
          <ul className="mt-2 space-y-2">{gewoon.slice(5).map(regel)}</ul>
        </details>
      )}
      {los.length > 0 && (
        <details data-testid="verzendingen-los">
          <summary className="cursor-pointer text-sm text-blue-700">Losse mails over ruilen en wijzigingen ({los.length})</summary>
          <ul className="mt-2 space-y-2">{los.map(regel)}</ul>
        </details>
      )}
      {fout && (
        <p role="alert" className="text-sm text-red-700">
          {fout}
        </p>
      )}
    </div>
  );
}
