/**
 * The check of the AIOS's end dates (2.23.0, lib/aiosEinddatums.ts), above "Periode openen" and "Rooster
 * maken": who stops soon according to the app, with the saldo they still have, and a tick the button waits
 * for; who has no end date, as a warning. Nothing at all when everyone's end date is real and far.
 */

'use client';

import { useEffect, useState } from 'react';
import { withBasePath } from '@/lib/basePath';
import { DatumTekst } from '@/components/DatumVeld';
import type { AiosEinddatumControle } from '@/lib/aiosEinddatums';

/** "a", "a en b", "a, b en c". */
function opsomming(namen: string[]): string {
  return namen.length <= 1 ? (namen[0] ?? '') : `${namen.slice(0, -1).join(', ')} en ${namen[namen.length - 1]}`;
}

/**
 * `onNodig`: whether a tick is needed now and whether it is set, so the button of the caller waits for it.
 * `versie`: raised when the period changes, to read again.
 */
export function AiosEinddatums({
  periodId,
  versie,
  onStaat,
}: {
  periodId: string;
  versie?: unknown;
  onStaat: (staat: { nodig: boolean; gecontroleerd: boolean }) => void;
}) {
  const [controle, setControle] = useState<AiosEinddatumControle | null>(null);
  const [gecontroleerd, setGecontroleerd] = useState(false);

  useEffect(() => {
    let actief = true;
    fetch(withBasePath(`/api/aios/periode/${periodId}/einddatums`))
      .then((res) => res.json())
      .then((data) => actief && data?.success && setControle(data.data))
      .catch(() => {});
    return () => {
      actief = false;
    };
  }, [periodId, versie]);

  const nodig = (controle?.vertrek.length ?? 0) > 0;
  useEffect(() => {
    onStaat({ nodig, gecontroleerd });
  }, [nodig, gecontroleerd, onStaat]);

  if (!controle || (controle.vertrek.length === 0 && controle.zonder.length === 0)) return null;
  return (
    <div className="rounded border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950 space-y-2" data-testid="aios-einddatums">
      {nodig && (
        <>
          <p className="font-medium">Controleer eerst de einddatums.</p>
          <ul className="list-disc pl-5 space-y-1">
            {controle.vertrek.map((v) => (
              <li key={v.person_id}>
                {v.codenaam} stopt volgens de app op <DatumTekst iso={v.geldig_tot} />. Saldo: {v.saldo}.
              </li>
            ))}
          </ul>
          <p>Klopt een datum niet, pas dan Geldig tot aan bij Personeel beheren. Wat iemand niet inhaalt voor die datum, vervalt.</p>
          <label className="flex items-start gap-2">
            <input
              type="checkbox"
              className="mt-1"
              checked={gecontroleerd}
              onChange={(e) => setGecontroleerd(e.target.checked)}
              data-testid="aios-einddatums-vinkje"
            />
            <span>Ik heb deze einddatums gecontroleerd.</span>
          </label>
        </>
      )}
      {controle.zonder.length > 0 && (
        <p data-testid="aios-zonder-einddatum">
          Van {opsomming(controle.zonder.map((z) => z.codenaam))} staat geen einddatum in de app. Vul die in bij Personeel beheren als je hem
          weet.
        </p>
      )}
    </div>
  );
}
