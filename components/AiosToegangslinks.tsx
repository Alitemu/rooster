'use client';

/**
 * "Persoonlijke links" on the AIOS period page, for the beheerder
 * only: which personal links were issued for the period, when each was made
 * and last used, a button to revoke one, all links of one person at once
 * (1.3.0) or every link of the period (lib/aiosToegangslinks.ts). The
 * link itself is never shown: only its hash is stored. One line per person
 * with how many links still work (1.13.0, the beheerder's wish): the links
 * themselves show when asked for.
 *
 * A copy of components/ToegangslinksBeheer.tsx on the AIOS's own routes,
 * not shared with it (docs/development/diensten.md "Copied, not changed").
 */

import { useCallback, useEffect, useState } from 'react';
import { aantalLinksTekst, linksPerPersoon } from '@/lib/aiosLinksPerPersoon';
import { withBasePath } from '@/lib/basePath';
import { telwoord } from '@/lib/aiosTelwoord';
import { foutTekst } from '@/lib/aiosFoutTekst';
import { AiosSectie } from '@/components/AiosSectie';

interface Link {
  id: string;
  person_id: string;
  codenaam: string;
  aangemaakt_op: string;
  laatst_gebruikt_op: string | null;
  ingetrokken_op: string | null;
  soort: 'ROOSTER' | 'RUIL';
  vervangen_op: string | null;
  werkende_links: number;
}

function moment(iso: string): string {
  return new Date(iso).toLocaleString('nl-NL', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
}

export function AiosToegangslinks({ periodId }: { periodId: string }) {
  const [links, setLinks] = useState<Link[] | null>(null);
  const [fout, setFout] = useState<string | null>(null);
  const [melding, setMelding] = useState<string | null>(null);
  // The link that asks "weet je het zeker?", and the one being revoked.
  const [vraagOp, setVraagOp] = useState<string | null>(null);
  const [bezig, setBezig] = useState<string | null>(null);
  // "Alles intrekken" asks first as well.
  const [vraagAlles, setVraagAlles] = useState(false);
  // All links of one person at once (audit 1.2.2: 14 links of one person took 14 times "Intrekken"):
  // the button on the person's line since 1.13.0.
  const [gekozen, setGekozen] = useState('');
  const [vraagPersoon, setVraagPersoon] = useState(false);
  // Whose links are shown one by one.
  const [getoond, setGetoond] = useState<Set<string>>(() => new Set());

  const laad = useCallback(async () => {
    try {
      const res = await fetch(withBasePath(`/api/aios/periode/${periodId}/toegangslinks`));
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.success) throw new Error(data?.error?.message ?? 'Laden van de links is mislukt');
      setLinks(data.data);
      setFout(null);
    } catch (err) {
      setFout(foutTekst(err, 'Laden van de links is mislukt'));
    }
  }, [periodId]);

  useEffect(() => {
    laad();
  }, [laad]);

  const trekIn = async (link: Link) => {
    setBezig(link.id);
    setMelding(null);
    try {
      const res = await fetch(withBasePath(`/api/aios/periode/${periodId}/toegangslinks/${link.id}/intrekken`), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: '{}',
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.success) throw new Error(data?.error?.message ?? 'Intrekken is mislukt');
      setMelding(`De link van ${link.codenaam} is ingetrokken. ${link.codenaam} is overal uitgelogd.`);
      setVraagOp(null);
      await laad();
    } catch (err) {
      setFout(foutTekst(err, 'Intrekken is mislukt'));
    } finally {
      setBezig(null);
    }
  };

  const werkend = (links ?? []).filter((l) => l.ingetrokken_op === null);
  const werkendePersonen = new Set(werkend.map((l) => l.person_id)).size;
  const personen = linksPerPersoon(links ?? []);
  const perPersoon = personen.filter((p) => p.werkend > 0).map((p) => ({ person_id: p.person_id, codenaam: p.codenaam, aantal: p.werkend }));
  const keuze = perPersoon.find((p) => p.person_id === gekozen) ?? null;

  const trekPersoonIn = async () => {
    if (!keuze) return;
    setBezig('persoon');
    setMelding(null);
    try {
      const res = await fetch(withBasePath(`/api/aios/periode/${periodId}/toegangslinks/persoon/${keuze.person_id}/intrekken`), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: '{}',
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.success) throw new Error(data?.error?.message ?? 'Intrekken is mislukt');
      const { aantal } = data.data as { aantal: number };
      setMelding(`${aantal === 1 ? `1 link van ${keuze.codenaam} is` : `${aantal} links van ${keuze.codenaam} zijn`} ingetrokken. ${keuze.codenaam} is overal uitgelogd.`);
      setVraagPersoon(false);
      setGekozen('');
      await laad();
    } catch (err) {
      setFout(foutTekst(err, 'Intrekken is mislukt'));
    } finally {
      setBezig(null);
    }
  };

  const trekAllesIn = async () => {
    setBezig('alles');
    setMelding(null);
    try {
      const res = await fetch(withBasePath(`/api/aios/periode/${periodId}/toegangslinks/alles-intrekken`), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: '{}',
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.success) throw new Error(data?.error?.message ?? 'Intrekken is mislukt');
      const { aantal, personen } = data.data as { aantal: number; personen: number };
      setMelding(`${aantal === 1 ? '1 link is' : `${aantal} links zijn`} ingetrokken. ${telwoord(personen, 'medewerker is', 'medewerkers zijn')} overal uitgelogd.`);
      setVraagAlles(false);
      await laad();
    } catch (err) {
      setFout(foutTekst(err, 'Intrekken is mislukt'));
    } finally {
      setBezig(null);
    }
  };

  return (
    <div data-testid="toegangslinks">
      {werkend.length > 0 && !vraagAlles && !vraagPersoon && (
        <div className="mb-3 flex flex-wrap items-end justify-end gap-3">
          <button
            type="button"
            onClick={() => setVraagAlles(true)}
            className="px-4 py-2 rounded font-medium bg-red-600 text-white hover:bg-red-700 transition-colors"
          >
            Alles intrekken
          </button>
        </div>
      )}
      {vraagPersoon && keuze && (
        <div role="alertdialog" aria-label={`Alle links van ${keuze.codenaam} intrekken`} className="mb-3 p-3 rounded border border-amber-300 bg-amber-50 text-sm">
          <p className="mb-2 text-amber-900">
            Weet je zeker dat je {keuze.aantal === 1 ? 'de werkende link' : `alle ${keuze.aantal} werkende links`} van {keuze.codenaam} voor deze periode wilt
            intrekken? {keuze.codenaam} wordt overal uitgelogd. Links voor andere periodes blijven werken.
          </p>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={trekPersoonIn}
              disabled={bezig === 'persoon'}
              className="px-3 py-2 rounded font-medium bg-red-600 text-white hover:bg-red-700 disabled:opacity-50 transition-colors"
            >
              Ja, alles van {keuze.codenaam} intrekken
            </button>
            <button
              type="button"
              onClick={() => setVraagPersoon(false)}
              disabled={bezig === 'persoon'}
              className="px-3 py-2 rounded font-medium bg-neutral-200 text-neutral-900 hover:bg-neutral-300 disabled:opacity-50 transition-colors"
            >
              Annuleren
            </button>
          </div>
        </div>
      )}
      {vraagAlles && (
        <div role="alertdialog" aria-label="Alle links intrekken" className="mb-3 p-3 rounded border border-amber-300 bg-amber-50 text-sm">
          <p className="mb-2 text-amber-900">
            Weet je zeker dat je alle {werkend.length} werkende links van deze periode wilt intrekken? {telwoord(werkendePersonen, 'medewerker wordt', 'medewerkers worden')} overal uitgelogd.
            Wie geen andere werkende link heeft, komt er pas weer in met een nieuwe link.
          </p>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={trekAllesIn}
              disabled={bezig === 'alles'}
              className="px-3 py-2 rounded font-medium bg-red-600 text-white hover:bg-red-700 disabled:opacity-50 transition-colors"
            >
              Ja, alles intrekken
            </button>
            <button
              type="button"
              onClick={() => setVraagAlles(false)}
              disabled={bezig === 'alles'}
              className="px-3 py-2 rounded font-medium bg-neutral-200 text-neutral-900 hover:bg-neutral-300 disabled:opacity-50 transition-colors"
            >
              Annuleren
            </button>
          </div>
        </div>
      )}
      <p className="text-sm text-neutral-600 mb-3">
        Dit zijn de persoonlijke links die voor deze periode zijn uitgegeven. De link zelf is hier niet te zien. Een
        ingetrokken link werkt niet meer en wie er via binnenkwam, is meteen uitgelogd. Alleen de beheerder ziet dit.
        Een medewerker met een andere werkende link komt daar weer mee binnen.
      </p>
      <p className="text-sm text-neutral-600 mb-3">
        Elke mail met een link maakt een nieuwe link. Een oudere vervalt zodra de stroom bevestigt dat iemand de mail met de nieuwe
        kreeg. Dan werken er meestal nog twee: de nieuwste link voor het rooster en de nieuwste uit een mail over ruilen of een
        wijziging. Zonder bevestiging blijven oudere links werken. &quot;Link kwijt?&quot; en het downloaden van het bestand met
        uitnodigingen voegen een link toe zonder dat een oudere vervalt.
      </p>
      {fout && (
        <p role="alert" className="mb-3 text-sm text-red-700">
          {fout}
        </p>
      )}
      {melding && (
        <p role="status" className="mb-3 text-sm text-green-800">
          {melding}
        </p>
      )}
      {!links && !fout && <p className="text-sm text-neutral-600">Links laden...</p>}
      {links && links.length === 0 && <p className="text-sm text-neutral-600">Voor deze periode zijn nog geen persoonlijke links uitgegeven.</p>}
      {links && links.length > 0 && (
        <ul className="divide-y divide-neutral-100">
          {personen.map((p) => {
            const open = getoond.has(p.person_id);
            return (
              <li key={p.person_id} data-testid="toegangslinks-persoon" className="py-3">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className={`font-medium ${p.werkend > 0 ? 'text-neutral-900' : 'text-neutral-500'}`}>{p.codenaam}</p>
                    <p className="text-sm font-medium text-neutral-800">{aantalLinksTekst(p)}</p>
                    <p className="text-sm text-neutral-600">
                      Laatste link gemaakt op {moment(p.laatst_gemaakt)}.{' '}
                      {p.laatst_gebruikt ? `Voor het laatst gebruikt op ${moment(p.laatst_gebruikt)}.` : 'Nog niet gebruikt.'}
                    </p>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      aria-expanded={open}
                      onClick={() =>
                        setGetoond((was) => {
                          const nu = new Set(was);
                          if (!nu.delete(p.person_id)) nu.add(p.person_id);
                          return nu;
                        })
                      }
                      className="px-3 py-2 rounded font-medium bg-white border border-neutral-300 text-neutral-900 hover:bg-neutral-50 transition-colors"
                      aria-label={`${open ? 'Verberg' : 'Toon'} de links van ${p.codenaam}`}
                    >
                      {open ? 'Verberg links' : 'Toon links'}
                    </button>
                    {p.werkend > 0 && (
                      <button
                        type="button"
                        onClick={() => {
                          setGekozen(p.person_id);
                          setVraagPersoon(true);
                        }}
                        className="px-3 py-2 rounded font-medium bg-neutral-200 text-neutral-900 hover:bg-neutral-300 transition-colors"
                        aria-label={`Alle links van ${p.codenaam} intrekken`}
                      >
                        Intrekken
                      </button>
                    )}
                  </div>
                </div>
                {open && (
                  <ul className="mt-2 ml-4 pl-3 border-l-2 border-neutral-200 divide-y divide-neutral-100">
                    {p.links.map((link) => {
                  const werkt = link.ingetrokken_op === null;
                  return (
                    <li key={link.id} data-testid="toegangslink" className="py-3 flex flex-wrap items-start justify-between gap-3">
                      <div className="min-w-0">
                        <p className={`font-medium ${werkt ? 'text-neutral-900' : 'text-neutral-500 line-through'}`}>{link.codenaam}</p>
                        <p className="text-sm text-neutral-600">
                          Gemaakt op {moment(link.aangemaakt_op)}.{' '}
                          {link.laatst_gebruikt_op ? `Voor het laatst gebruikt op ${moment(link.laatst_gebruikt_op)}.` : 'Nog niet gebruikt.'}
                        </p>
                        {/* 2.33.0: which kind it is, and that a newer one of its kind replaced it. */}
                        <p className="text-sm text-neutral-600" data-testid="toegangslink-soort">
                          {link.soort === 'RUIL' ? 'Link uit een mail over ruilen' : 'Link voor het rooster'}
                        </p>
                        <p className="text-sm font-medium text-neutral-800">
                          {werkt
                            ? 'Werkt'
                            : link.vervangen_op
                              ? `Vervangen door een nieuwere link op ${moment(link.vervangen_op)}`
                              : `Ingetrokken op ${moment(link.ingetrokken_op!)}`}
                        </p>
                      </div>
                      {werkt && vraagOp !== link.id && (
                        <button
                          type="button"
                          onClick={() => setVraagOp(link.id)}
                          className="px-3 py-2 rounded font-medium bg-neutral-200 text-neutral-900 hover:bg-neutral-300 transition-colors"
                          aria-label={`Link van ${link.codenaam} intrekken`}
                        >
                          Intrekken
                        </button>
                      )}
                      {werkt && vraagOp === link.id && (
                        <div role="alertdialog" aria-label={`Link van ${link.codenaam} intrekken`} className="w-full sm:w-auto sm:max-w-sm p-3 rounded border border-amber-300 bg-amber-50 text-sm">
                          <p className="mb-2 text-amber-900">
                            Weet je zeker dat je deze link van {link.codenaam} wilt intrekken? {link.codenaam} wordt overal uitgelogd.
                            {link.werkende_links <= 1 && ` Dit is de enige werkende link van ${link.codenaam}. Daarna komt ${link.codenaam} er pas weer in met een nieuwe link.`}
                          </p>
                          <div className="flex gap-2">
                            <button
                              type="button"
                              onClick={() => trekIn(link)}
                              disabled={bezig === link.id}
                              className="px-3 py-2 rounded font-medium bg-red-600 text-white hover:bg-red-700 disabled:opacity-50 transition-colors"
                            >
                              Ja, intrekken
                            </button>
                            <button
                              type="button"
                              onClick={() => setVraagOp(null)}
                              disabled={bezig === link.id}
                              className="px-3 py-2 rounded font-medium bg-neutral-200 text-neutral-900 hover:bg-neutral-300 disabled:opacity-50 transition-colors"
                            >
                              Annuleren
                            </button>
                          </div>
                        </div>
                      )}
                    </li>
                  );
                    })}
                  </ul>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

/** The foldable section, only there for the beheerder (read from /api/auth/me, as Exporteren & communicatie does). */
export function AiosToegangslinksSectie({ periodId }: { periodId: string }) {
  const [beheerder, setBeheerder] = useState(false);
  useEffect(() => {
    fetch(withBasePath('/api/auth/me'))
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => setBeheerder(data?.data?.role === 'ADMIN'))
      .catch(() => setBeheerder(false));
  }, []);
  if (!beheerder) return null;
  return (
    <AiosSectie sleutel="links" titel="Persoonlijke links" hint="uitgegeven links en intrekken">
      <AiosToegangslinks periodId={periodId} />
    </AiosSectie>
  );
}
