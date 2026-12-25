'use client';

/**
 * The beheerder's steps to let a dienst work with names (2.99.0, app/api/admin/stroom): the key for the flow, the
 * roosterbureau's address, the test mail and the switch itself, which first shows who becomes who. And back.
 */

import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { withBasePath } from '@/lib/basePath';
import { foutTekst } from '@/lib/foutTekst';
import { localIsoMinute } from '@/lib/localDate';
import { DatumTekst } from '@/components/DatumVeld';
import type { NaamDienst, Persoon } from '@/lib/namen';
import type { OverstapStand, StroomActie } from '@/lib/stroomOverstap';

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

export function NamenOverstap({ dienst, mensen, onGewijzigd }: { dienst: NaamDienst; mensen: Persoon[]; onGewijzigd: () => void }) {
  const [stand, setStand] = useState<OverstapStand | null>(null);
  const [sleutel, setSleutel] = useState<string | null>(null);
  const [roosterbureau, setRoosterbureau] = useState('');
  const [ontvangen, setOntvangen] = useState(false);
  const [vraag, setVraag] = useState<'sleutel_maken' | 'overstappen' | 'terug' | null>(null);
  const [bezig, setBezig] = useState<StroomActie | null>(null);
  const [fout, setFout] = useState<string | null>(null);
  const [melding, setMelding] = useState<string | null>(null);

  const zet = (s: OverstapStand) => {
    setStand(s);
    setRoosterbureau(s.roosterbureau ?? '');
  };
  const laad = useCallback(async () => {
    const res = await fetch(withBasePath(`/api/admin/stroom?dienst=${dienst}`)).catch(() => null);
    const data = await res?.json().catch(() => null);
    if (res?.ok && data?.success) zet(data.data);
    else setFout('De stand van de overstap kon niet geladen worden.');
  }, [dienst]);
  // Also when a name above was saved: what is missing changes with it.
  useEffect(() => {
    void laad();
  }, [laad, mensen]);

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
      setVraag(null);
      if (klaar) setMelding(klaar);
      if (actie === 'overstappen' || actie === 'terug') onGewijzigd();
    } catch (err) {
      setFout(foutTekst(err, 'Dat is niet gelukt.'));
    } finally {
      setBezig(null);
    }
  };

  if (!stand) return fout ? <div role="alert" className="card p-4 bg-red-50 border border-red-200 text-sm text-red-700">{fout}</div> : null;
  const proefOp = stand.proef && localIsoMinute(new Date(stand.proef.verstuurd_op));
  const kanOver = stand.ontbreekt.length === 0 && (stand.proef?.uitslag === 'GELUKT' || ontvangen);

  return (
    <div className="card p-4 sm:p-6 space-y-4" data-testid="namen-overstap">
      <div>
        <h2 className="text-lg font-bold text-neutral-900">{stand.met_namen ? 'Werken met namen' : 'Overstappen op namen'}</h2>
        <p className="text-sm text-neutral-700 mt-1">
          {stand.met_namen
            ? 'Deze dienst werkt met namen. Alles wat naar de stroom gaat, is versleuteld. Gmail ziet geen namen, adressen of links.'
            : 'Na de overstap staan overal echte namen. De app stuurt de mails dan versleuteld naar de nieuwe stroom. Die heeft geen Excelbestand met adressen nodig. Zet eerst de nieuwe stroom klaar, zoals in de handleiding staat.'}
        </p>
      </div>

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
          <button type="button" onClick={() => (stand.sleutel ? setVraag('sleutel_maken') : doe('sleutel_maken'))} disabled={bezig !== null} className={stand.sleutel ? LICHT : KNOP}>
            {stand.sleutel ? 'Nieuwe sleutel maken' : 'Sleutel maken'}
          </button>
        </div>
        {vraag === 'sleutel_maken' && (
          <div role="alert" className="rounded border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900 space-y-2">
            <p>De oude sleutel werkt dan niet meer, ook niet voor de andere dienst. Zet de nieuwe sleutel meteen in de stroom, anders komen er geen mails aan.</p>
            <div className="flex gap-2">
              <button type="button" onClick={() => doe('sleutel_maken')} disabled={bezig !== null} className="px-3 py-1 rounded bg-amber-700 text-white hover:bg-amber-800">
                Ja, nieuwe sleutel
              </button>
              <button type="button" onClick={() => setVraag(null)} className="px-3 py-1 rounded border border-neutral-300 bg-white">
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
          Een versleuteld bericht naar het contactadres van de planner, via de nieuwe stroom. Zo weet je dat het ontsleutelen, versturen en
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

      <Stap titel={stand.met_namen ? '4. Terug naar codenamen' : '4. Overstappen'}>
        {stand.met_namen ? (
          <>
            <p className="text-sm text-neutral-700">
              Werkt het toch niet goed? Dan krijgt iedereen zijn codenaam terug en gaan de mails weer leesbaar naar de oude stroom met het
              Excelbestand. De namen en adressen blijven bewaard. Wie je intussen hebt toegevoegd, staat nog niet in dat Excelbestand.
            </p>
            {vraag === 'terug' ? (
              <div className="flex gap-2">
                <button type="button" onClick={() => doe('terug', {}, 'Deze dienst werkt weer met codenamen.')} disabled={bezig !== null} className="px-3 py-2 rounded text-sm font-medium bg-amber-700 text-white hover:bg-amber-800">
                  {bezig === 'terug' ? 'Bezig…' : 'Ja, terug naar codenamen'}
                </button>
                <button type="button" onClick={() => setVraag(null)} className={LICHT}>
                  Annuleren
                </button>
              </div>
            ) : (
              <button type="button" onClick={() => setVraag('terug')} disabled={bezig !== null} className={LICHT}>
                Terug naar codenamen
              </button>
            )}
          </>
        ) : (
          <>
            {stand.ontbreekt.length > 0 && (
              <div className="text-sm text-neutral-700" data-testid="overstap-ontbreekt">
                <p>Dit moet nog gebeuren:</p>
                <ul className="list-disc pl-5">
                  {stand.ontbreekt.map((r) => (
                    <li key={r}>{r}</li>
                  ))}
                </ul>
              </div>
            )}
            {stand.ontbreekt.length === 0 && stand.proef?.uitslag !== 'GELUKT' && (
              <label className="flex items-start gap-2 text-sm text-neutral-700">
                <input type="checkbox" checked={ontvangen} onChange={(e) => setOntvangen(e.target.checked)} className="mt-0.5 h-4 w-4" />
                Ik heb het proefbericht ontvangen. De app heeft de bevestiging van de stroom nog niet gezien.
              </label>
            )}
            {vraag === 'overstappen' ? (
              <div className="space-y-3" data-testid="overstap-lijst">
                <p className="text-sm font-medium text-neutral-900">Klopt deze lijst? Leg hem naast het Excelbestand van de oude stroom.</p>
                <ul className="max-h-80 overflow-y-auto border rounded divide-y text-sm">
                  {mensen.map((m) => (
                    <li key={m.person_id} className="px-3 py-1.5 break-words">
                      {m.codenaam} wordt{' '}
                      <span className="font-medium">
                        {m.voornaam} {m.achternaam}
                      </span>
                      , {m.email}
                    </li>
                  ))}
                </ul>
                <div className="flex gap-2">
                  <button type="button" onClick={() => doe('overstappen', { proef_ontvangen: ontvangen }, 'Deze dienst werkt nu met namen.')} disabled={bezig !== null} className={KNOP}>
                    {bezig === 'overstappen' ? 'Bezig…' : 'De lijst klopt, stap over'}
                  </button>
                  <button type="button" onClick={() => setVraag(null)} className={LICHT}>
                    Annuleren
                  </button>
                </div>
              </div>
            ) : (
              <button type="button" onClick={() => setVraag('overstappen')} disabled={!kanOver || bezig !== null} className={KNOP}>
                Overstappen op namen
              </button>
            )}
          </>
        )}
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
