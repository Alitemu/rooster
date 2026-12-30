'use client';

/**
 * Namen en adressen (2.99.0, lib/namen.ts): everyone of the dienst with their name and e-mail address, for the
 * planner. On top the address of the roosterbureau (components/RoosterbureauAdres.tsx) and, while the dienst still
 * has codenamen, turning those into names (components/NamenOmzetten.tsx); below, for the beheerder, the flow that mails them (components/StroomInstellen.tsx).
 *
 * Reached from Personeel beheren and from Mailinstellingen. A row saves by itself, so a planner can stop halfway.
 */

import { useCallback, useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { DatumTekst } from '@/components/DatumVeld';
import { withBasePath } from '@/lib/basePath';
import { foutTekst } from '@/lib/foutTekst';
import { adresWaarschuwing } from '@/lib/adresControle';
import type { NaamDienst, Persoon } from '@/lib/namen';
import { LEGE_NAAM, type NaamInvoer } from '@/components/NaamVelden';
import { NamenOmzetten } from '@/components/NamenOmzetten';
import { RoosterbureauAdres } from '@/components/RoosterbureauAdres';
import { StroomInstellen } from '@/components/StroomInstellen';

interface Stand {
  dienst: NaamDienst;
  met_namen: boolean;
  beheerder: boolean;
  roosterbureau: string | null;
  mensen: Persoon[];
}

const DIENST_TEKST: Record<NaamDienst, string> = { ACHTERWACHT: 'Achterwacht', AIOS: 'AIOS' };
const VELD = 'w-full min-w-32 px-2 py-1 border rounded text-sm';

const invoerVan = (p: Persoon): NaamInvoer => ({ voornaam: p.voornaam ?? '', achternaam: p.achternaam ?? '', email: p.email ?? '' });
const compleet = (p: Persoon) => Boolean(p.voornaam && p.achternaam && p.email);

function Rij({ dienst, persoon, metNamen, waarschuwing, onOpgeslagen }: { dienst: NaamDienst; persoon: Persoon; metNamen: boolean; waarschuwing: string | null; onOpgeslagen: (p: Persoon) => void }) {
  const [invoer, setInvoer] = useState<NaamInvoer>(() => invoerVan(persoon) ?? LEGE_NAAM);
  const [bezig, setBezig] = useState(false);
  const [fout, setFout] = useState<string | null>(null);
  const [wissen, setWissen] = useState(false);
  const [verstuurd, setVerstuurd] = useState(false);
  const oud = invoerVan(persoon);
  const gewijzigd = invoer.voornaam.trim() !== oud.voornaam || invoer.achternaam.trim() !== oud.achternaam || invoer.email.trim().toLowerCase() !== oud.email;

  // The links went to the address of before (lib/namen.ts bewaarPersoon, 2.104.0).
  const anderAdres = metNamen && persoon.link === 'WERKT' && oud.email !== '' && invoer.email.trim().toLowerCase() !== oud.email;

  const stuur = async (method: 'PUT' | 'DELETE' | 'POST', velden: Partial<NaamInvoer>, mislukt: string) => {
    setBezig(true);
    setFout(null);
    setVerstuurd(false);
    try {
      const res = await fetch(method === 'POST' ? withBasePath('/api/planner/namen/link') : withBasePath('/api/planner/namen'), {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ dienst, person_id: persoon.person_id, ...velden }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.success) throw new Error(data?.error?.message || mislukt);
      setInvoer(invoerVan(data.data));
      setVerstuurd(method === 'POST');
      onOpgeslagen(data.data);
    } catch (err) {
      setFout(foutTekst(err, mislukt));
    } finally {
      setWissen(false);
      setBezig(false);
    }
  };
  const opslaan = () => stuur('PUT', invoer, 'Opslaan is mislukt.');
  const veld = (naam: keyof NaamInvoer, label: string) => (
    <input
      type={naam === 'email' ? 'email' : 'text'}
      autoComplete="off"
      aria-label={`${label} van ${persoon.codenaam}`}
      value={invoer[naam]}
      onChange={(e) => setInvoer({ ...invoer, [naam]: e.target.value })}
      onKeyDown={(e) => {
        if (e.key === 'Enter' && gewijzigd && !bezig) void opslaan();
      }}
      className={VELD}
    />
  );
  return (
    <tr data-testid="naam-rij" className="align-top">
      <td className="px-3 py-2 text-sm">
        <span className="font-medium">{metNamen ? persoon.codenaam : (persoon.schuilnaam ?? persoon.codenaam)}</span>
        {!metNamen && persoon.scherm_naam !== null && persoon.scherm_naam !== `${persoon.voornaam} ${persoon.achternaam}` && (
          <span className="block text-xs text-neutral-500">op de schermen: {persoon.scherm_naam}</span>
        )}
        {!persoon.doet_mee && <span className="block text-xs text-neutral-500">doet niet meer mee</span>}
        {persoon.wissen_op && (
          <span className="block text-xs text-neutral-500">
            wordt gewist op <DatumTekst iso={persoon.wissen_op} />
          </span>
        )}
      </td>
      <td className="px-3 py-2">{veld('voornaam', 'Voornaam')}</td>
      <td className="px-3 py-2">{veld('achternaam', 'Achternaam')}</td>
      <td className="px-3 py-2">
        {veld('email', 'E-mailadres')}
        {fout && (
          <p role="alert" className="mt-1 text-xs text-red-700">
            {fout}
          </p>
        )}
        {anderAdres && (
          <p data-testid="adres-links" className="mt-1 text-xs text-amber-900">
            De links die naar {oud.email} gingen, werken na het opslaan niet meer. Daarna kun je een nieuwe link sturen.
          </p>
        )}
        {metNamen && persoon.doet_mee && persoon.email && persoon.link === 'VERVALLEN' && !gewijzigd && (
          <div data-testid="link-vervallen" className="mt-1 space-y-1">
            <p className="text-xs text-amber-900">De persoonlijke link werkt niet meer. Controleer het adres en stuur een nieuwe.</p>
            <button
              type="button"
              onClick={() => stuur('POST', {}, 'De nieuwe link is niet verstuurd.')}
              disabled={bezig}
              className="px-3 py-1 rounded bg-blue-600 text-white text-xs hover:bg-blue-700 disabled:bg-blue-400"
            >
              {bezig ? 'Bezig…' : 'Nieuwe link sturen'}
            </button>
          </div>
        )}
        {verstuurd && !gewijzigd && (
          <p role="status" className="mt-1 text-xs text-green-800">
            De nieuwe link is verstuurd naar {persoon.email}.
          </p>
        )}
        {waarschuwing && !gewijzigd && (
          <p data-testid="adres-waarschuwing" className="mt-1 text-xs text-amber-900">
            ⚠ {waarschuwing}
          </p>
        )}
      </td>
      <td className="px-3 py-2 text-sm whitespace-nowrap">
        {gewijzigd ? (
          <button type="button" onClick={opslaan} disabled={bezig} className="px-3 py-1 rounded bg-blue-600 text-white hover:bg-blue-700 disabled:bg-blue-400">
            {bezig ? 'Bezig…' : 'Opslaan'}
          </button>
        ) : persoon.wissen_op && wissen ? (
          <div role="group" aria-label={`Naam en adres van ${persoon.codenaam} wissen`} className="max-w-56 whitespace-normal space-y-2">
            <p className="text-xs text-neutral-700">
              De naam en het adres verdwijnen voorgoed. In oude roosters staat dan de codenaam. Het saldo blijft bij die codenaam.
            </p>
            <button type="button" onClick={() => stuur('DELETE', {}, 'Wissen is mislukt.')} disabled={bezig} className="mr-2 px-3 py-1 rounded bg-red-700 text-white hover:bg-red-800 disabled:bg-neutral-500">
              {bezig ? 'Bezig…' : 'Ja, wissen'}
            </button>
            <button type="button" onClick={() => setWissen(false)} disabled={bezig} className="px-3 py-1 rounded border hover:bg-neutral-50">
              Niet wissen
            </button>
          </div>
        ) : persoon.wissen_op ? (
          <button type="button" onClick={() => setWissen(true)} aria-label={`Naam en adres van ${persoon.codenaam} wissen`} className="px-3 py-1 rounded border border-red-300 text-red-700 hover:bg-red-50">
            Wissen
          </button>
        ) : !persoon.doet_mee ? (
          <span className="text-neutral-500">Geen naam en adres</span>
        ) : compleet(persoon) ? (
          <span className="text-green-700">Klaar</span>
        ) : (
          <span className="text-neutral-500">Nog niet ingevuld</span>
        )}
      </td>
    </tr>
  );
}

export default function NamenPage() {
  const router = useRouter();
  const [stand, setStand] = useState<Stand | null>(null);
  const [omgezet, setOmgezet] = useState(false);
  const [fout, setFout] = useState<string | null>(null);

  const laad = useCallback(async (welke: NaamDienst | null) => {
    try {
      const res = await fetch(withBasePath(`/api/planner/namen${welke ? `?dienst=${welke}` : ''}`));
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.success) throw new Error(data?.error?.message || 'De namen konden niet geladen worden.');
      setStand(data.data);
      setFout(null);
    } catch (err) {
      setFout(foutTekst(err, 'De namen konden niet geladen worden.'));
    }
  }, []);

  // Which dienst, from the address: read in the browser, so the page needs no Suspense for it.
  useEffect(() => {
    const gevraagd = new URLSearchParams(window.location.search).get('dienst');
    void laad(gevraagd === 'AIOS' || gevraagd === 'ACHTERWACHT' ? gevraagd : null);
  }, [laad]);

  const mee = stand?.mensen.filter((m) => m.doet_mee) ?? [];
  const klaar = mee.filter(compleet).length;

  return (
    <div className="container-main py-6 space-y-6">
      <div className="card p-6 bg-gradient-to-r from-blue-50 to-neutral-50">
        <button onClick={() => router.back()} className="text-sm text-blue-700 hover:underline">
          ← Vorige
        </button>
        <h1 className="text-2xl font-bold text-neutral-900 mt-2 mb-1">Namen en adressen</h1>
        {stand && <p className="text-neutral-600">{DIENST_TEKST[stand.dienst]}</p>}
        {stand?.beheerder && (
          <div className="mt-3 flex gap-2" role="group" aria-label="Dienst kiezen">
            {(['ACHTERWACHT', 'AIOS'] as const).map((d) => (
              <button
                key={d}
                type="button"
                aria-pressed={stand.dienst === d}
                onClick={() => {
                  setOmgezet(false);
                  void laad(d);
                }}
                className={`px-3 py-1.5 rounded border text-sm font-medium ${stand.dienst === d ? 'bg-blue-600 text-white border-blue-600' : 'bg-white border-neutral-300 hover:bg-neutral-50'}`}
              >
                {DIENST_TEKST[d]}
              </button>
            ))}
          </div>
        )}
      </div>

      {fout && (
        <div role="alert" className="card p-4 bg-red-50 border border-red-200 text-sm text-red-700">
          {fout}
        </div>
      )}

      {stand && (
        <RoosterbureauAdres
          key={`roosterbureau-${stand.dienst}`}
          dienst={stand.dienst}
          adres={stand.roosterbureau}
          onOpgeslagen={(adres) => setStand((s) => s && { ...s, roosterbureau: adres })}
        />
      )}

      {stand && !stand.met_namen && (
        <NamenOmzetten
          key={stand.dienst}
          dienst={stand.dienst}
          mensen={stand.mensen}
          roosterbureau={stand.roosterbureau}
          onGewijzigd={async (gelukt) => {
            setOmgezet(gelukt);
            await laad(stand.dienst);
          }}
        />
      )}
      {omgezet && (
        <div role="status" className="card p-4 bg-green-50 border border-green-200 text-sm text-green-900">
          De codenamen zijn omgezet. De app gebruikt nu overal de namen.
        </div>
      )}

      {stand && (
        <div className="card p-4 sm:p-6 space-y-4">
          <p className="text-sm text-neutral-700" data-testid="namen-uitleg">
            {stand.met_namen
              ? 'De app gebruikt deze namen op alle schermen en in alle mails. De mails gaan naar de adressen hieronder. Een wijziging geldt meteen.'
              : 'Vul van iedereen de naam en het e-mailadres in. Dat kan rustig aan: elke regel sla je apart op. Er verandert nog niets op de schermen. Dat gebeurt pas als je de lijst hebt bevestigd.'}
          </p>
          <p className="text-sm font-medium text-neutral-900" data-testid="namen-klaar">
            {klaar} van de {mee.length} ingevuld
          </p>
          <div className="border rounded overflow-x-auto">
            <table className="w-full">
              <thead className="bg-neutral-100">
                <tr>
                  <th className="px-3 py-2 text-left text-sm font-medium">{stand.met_namen ? 'Op de schermen' : 'Codenaam'}</th>
                  <th className="px-3 py-2 text-left text-sm font-medium">Voornaam</th>
                  <th className="px-3 py-2 text-left text-sm font-medium">Tussenvoegsel en achternaam</th>
                  <th className="px-3 py-2 text-left text-sm font-medium">E-mailadres</th>
                  <th className="relative px-3 py-2 text-left text-sm font-medium">
                    <span className="sr-only">Opslaan</span>
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {stand.mensen.map((m) => (
                  <Rij
                    key={`${stand.dienst}-${m.person_id}`}
                    dienst={stand.dienst}
                    persoon={m}
                    metNamen={stand.met_namen}
                    waarschuwing={m.doet_mee ? adresWaarschuwing(m, stand.mensen) : null}
                    onOpgeslagen={(p) => setStand((s) => s && { ...s, mensen: s.mensen.map((x) => (x.person_id === p.person_id ? p : x)) })}
                  />
                ))}
                {stand.mensen.length === 0 && (
                  <tr>
                    <td colSpan={5} className="px-4 py-6 text-center text-sm text-neutral-500">
                      Er is nog niemand. Voeg mensen toe bij Personeel beheren.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
          <p className="text-xs text-neutral-600">
            Deelnemers zien deze e-mailadressen nergens in de app. Wie niet meer meedoet, houdt nog 24 maanden een naam en adres. Daarna wist de app die vanzelf. Eerder wissen kan ook. Komt een naam ook bij de andere dienst voor, dan zet de app er (staf) of (AIOS) achter.
          </p>
        </div>
      )}

      {stand?.beheerder && <StroomInstellen key={`${stand.dienst}|${stand.roosterbureau}`} dienst={stand.dienst} />}
    </div>
  );
}
