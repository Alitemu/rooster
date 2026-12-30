'use client';

/**
 * The beheerder's steps to let a dienst mail through the Power Automate flow (2.99.0, app/api/admin/stroom): the key
 * for the flow, the roosterbureau's address and the test mail.
 */

import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { withBasePath } from '@/lib/basePath';
import { foutTekst } from '@/lib/foutTekst';
import { localIsoMinute } from '@/lib/localDate';
import { DatumTekst } from '@/components/DatumVeld';
import type { NaamDienst } from '@/lib/namen';
import type { StroomActie, StroomStand } from '@/lib/stroomInstellen';

const KNOP = 'px-3 py-2 rounded text-sm font-medium bg-blue-600 text-white hover:bg-blue-700 disabled:bg-neutral-500';
const LICHT = 'px-3 py-2 rounded text-sm font-medium border border-neutral-300 bg-white hover:bg-neutral-50 disabled:opacity-50';

function Stap({ titel, children }: { titel: string; children: ReactNode }) {
  return (
    <section className="border-t border-neutral-200 pt-4 space-y-2">
      <h3 className="text-sm font-bold text-neutral-900">{titel}</h3>
      {children}
    </section>
  );
}

export function StroomInstellen({ dienst }: { dienst: NaamDienst }) {
  const [stand, setStand] = useState<StroomStand | null>(null);
  const [sleutel, setSleutel] = useState<string | null>(null);
  const [roosterbureau, setRoosterbureau] = useState('');
  const [vraag, setVraag] = useState(false);
  const [bezig, setBezig] = useState<StroomActie | null>(null);
  const [fout, setFout] = useState<string | null>(null);
  const [melding, setMelding] = useState<string | null>(null);

  const zet = (s: StroomStand) => {
    setStand(s);
    setRoosterbureau(s.roosterbureau ?? '');
  };
  const laad = useCallback(async () => {
    const res = await fetch(withBasePath(`/api/admin/stroom?dienst=${dienst}`)).catch(() => null);
    const data = await res?.json().catch(() => null);
    if (res?.ok && data?.success) zet(data.data);
    else setFout('De stand van de stroom kon niet geladen worden.');
  }, [dienst]);
  useEffect(() => {
    void laad();
  }, [laad]);

  const doe = async (actie: StroomActie, extra: Record<string, unknown> = {}, klaar?: string) => {
    setBezig(actie);
    setFout(null);
    setMelding(null);
    try {
      const res = await fetch(withBasePath('/api/admin/stroom'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ dienst, actie, ...extra }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.success) throw new Error(data?.error?.message || 'Dat is niet gelukt.');
      zet(data.data);
      setSleutel(data.data.sleutel);
      setVraag(false);
      if (klaar) setMelding(klaar);
    } catch (err) {
      setFout(foutTekst(err, 'Dat is niet gelukt.'));
    } finally {
      setBezig(null);
    }
  };

  if (!stand) return fout ? <div role="alert" className="card p-4 bg-red-50 border border-red-200 text-sm text-red-700">{fout}</div> : null;
  const proefOp = stand.proef && localIsoMinute(new Date(stand.proef.verstuurd_op));

  return (
    <div className="card p-4 sm:p-6 space-y-4" data-testid="stroom-instellen">
      <div>
        <h2 className="text-lg font-bold text-neutral-900">De mail via Power Automate</h2>
        <p className="text-sm text-neutral-700 mt-1">
          Alles wat naar de stroom gaat, is versleuteld. Gmail ziet geen namen, adressen of links. Zet eerst de stroom klaar, zoals in
          de handleiding staat.
        </p>
      </div>
      {stand.ontbreekt.length > 0 && (
        <div className="text-sm text-neutral-700" data-testid="stroom-ontbreekt">
          <p>Dit moet nog gebeuren:</p>
          <ul className="list-disc pl-5">
            {stand.ontbreekt.map((r) => (
              <li key={r}>{r}</li>
            ))}
          </ul>
        </div>
      )}

      <Stap titel="1. De sleutel van de stroom">
        <p className="text-sm text-neutral-700">
          Hiermee opent de stroom de versleutelde bijlage. De achterwacht en de AIOS gebruiken dezelfde sleutel. Zet hem in de stap Script
          uitvoeren en deel hem met niemand.
        </p>
        {sleutel && (
          <div className="rounded border border-amber-300 bg-amber-50 p-3 space-y-2">
            <code className="block break-all text-sm text-neutral-900" data-testid="stroom-sleutel">
              {sleutel}
            </code>
            <button type="button" onClick={() => setSleutel(null)} className={LICHT}>
              Verbergen
            </button>
          </div>
        )}
        <div className="flex flex-wrap gap-2">
          {stand.sleutel && !sleutel && (
            <button type="button" onClick={() => doe('sleutel_tonen')} disabled={bezig !== null} className={LICHT}>
              Sleutel tonen
            </button>
          )}
          <button type="button" onClick={() => (stand.sleutel ? setVraag(true) : doe('sleutel_maken'))} disabled={bezig !== null} className={stand.sleutel ? LICHT : KNOP}>
            {stand.sleutel ? 'Nieuwe sleutel maken' : 'Sleutel maken'}
          </button>
        </div>
        {vraag && (
          <div role="alert" className="rounded border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900 space-y-2">
            <p>De oude sleutel werkt dan niet meer, ook niet voor de andere dienst. Zet de nieuwe sleutel meteen in de stroom, anders komen er geen mails aan.</p>
            <div className="flex gap-2">
              <button type="button" onClick={() => doe('sleutel_maken')} disabled={bezig !== null} className="px-3 py-1 rounded bg-amber-700 text-white hover:bg-amber-800">
                Ja, nieuwe sleutel
              </button>
              <button type="button" onClick={() => setVraag(false)} className="px-3 py-1 rounded border border-neutral-300 bg-white">
                Annuleren
              </button>
            </div>
          </div>
        )}
      </Stap>

      <Stap titel="2. Adressen van de planner en het roosterbureau">
        <p className="text-sm text-neutral-700">
          {stand.contact_planner ? `Mails aan de planner gaan naar ${stand.contact_planner}.` : 'Het contactadres van de planner ontbreekt nog.'} Dat adres wijzig je bij
          Mailinstellingen.
        </p>
        <label htmlFor="roosterbureau-adres" className="block text-xs font-medium text-neutral-600">
          E-mailadres van het roosterbureau
        </label>
        <div className="flex flex-wrap gap-2">
          <input
            id="roosterbureau-adres"
            type="email"
            autoComplete="off"
            value={roosterbureau}
            onChange={(e) => setRoosterbureau(e.target.value)}
            className="px-2 py-2 border rounded text-sm w-full sm:w-80"
          />
          <button
            type="button"
            onClick={() => doe('roosterbureau', { adres: roosterbureau }, 'Het adres is opgeslagen.')}
            disabled={bezig !== null || roosterbureau.trim() === (stand.roosterbureau ?? '')}
            className={LICHT}
          >
            Adres opslaan
          </button>
        </div>
      </Stap>

      <Stap titel="3. Het proefbericht">
        <p className="text-sm text-neutral-700">
          Een versleuteld bericht naar het contactadres van de planner, via de stroom. Zo weet je dat het ontsleutelen, versturen en
          terugmelden werken.
        </p>
        {stand.proef && proefOp && (
          <p
            data-testid="proef-uitslag"
            className={`text-sm ${stand.proef.uitslag === 'GELUKT' ? 'text-green-700' : stand.proef.uitslag === 'MISLUKT' ? 'text-red-700' : 'text-neutral-700'}`}
          >
            Verstuurd op <DatumTekst iso={proefOp.slice(0, 10)} /> om {proefOp.slice(11)}.{' '}
            {stand.proef.uitslag === 'GELUKT'
              ? 'De stroom heeft bevestigd dat het is aangekomen bij de mailserver.'
              : stand.proef.uitslag === 'MISLUKT'
                ? `Het is mislukt. ${stand.proef.fout ?? ''}`
                : 'Er is nog geen bevestiging. De stroom kijkt elk kwartier.'}
          </p>
        )}
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => doe('proef', {}, 'Het proefbericht is naar de stroom gestuurd.')}
            disabled={bezig !== null || !stand.sleutel || !stand.contact_planner}
            className={stand.proef ? LICHT : KNOP}
          >
            {bezig === 'proef' ? 'Bezig…' : stand.proef ? 'Nog een proefbericht sturen' : 'Proefbericht sturen'}
          </button>
          {stand.proef && stand.proef.uitslag !== 'GELUKT' && (
            <button type="button" onClick={() => doe('proef_bekijken')} disabled={bezig !== null} className={KNOP}>
              {bezig === 'proef_bekijken' ? 'Bezig…' : 'Kijk of er een bevestiging is'}
            </button>
          )}
        </div>
      </Stap>

      {fout && (
        <div role="alert" className="rounded border border-red-200 bg-red-50 p-3 text-sm text-red-700">
          {fout}
        </div>
      )}
      {melding && (
        <div role="status" className="rounded border border-green-200 bg-green-50 p-3 text-sm text-green-900">
          {melding}
        </div>
      )}
    </div>
  );
}
