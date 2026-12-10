'use client';

/**
 * What the roosterbureau does not have yet of the AIOS's definitief roster (2.12.0, the planner's wish;
 * lib/aiosRoosterbureauStand.ts). The AIOS's own copy of components/RoosterbureauWijzigingen.tsx
 * (docs/development/diensten.md, "Copied, not changed"). After a change by hand (`versie` rises) a pop-up lists the
 * changes with Versturen and Later: Versturen mails only those lines, not the whole roster. Later closes it,
 * and the notice above the sections keeps naming them until they went out, so a change never gets lost
 * unseen. A change undone is gone from the list by itself. When the app does not know which version the
 * roosterbureau has (made definitief before 2.12.0, or the mail then failed), only the whole roster helps.
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import { withBasePath } from '@/lib/basePath';
import { DatumTekst } from '@/components/DatumVeld';
import { telwoord } from '@/lib/aiosTelwoord';
import { useAiosDialoogSluiten, useAiosScrollSlot } from '@/lib/aiosDialoog';
import { AIOS_ROOSTERBUREAU_VERSTUURD, meldAiosRoosterbureauVerstuurd } from '@/lib/aiosRoosterGewijzigd';

interface Wijziging {
  slot_id: string;
  datum: string;
  dienst: string;
  feestdag_naam: string | null;
  was: string | null;
  nu: string | null;
}

interface Stand {
  definitief: boolean;
  bekend: boolean;
  mail_ingesteld: boolean;
  wijzigingen: Wijziging[];
}

const NIEMAND = 'nog niemand';

export function AiosRoosterbureauWijzigingen({ periodId, versie }: { periodId: string; versie: number }) {
  const [stand, setStand] = useState<Stand | null>(null);
  // The list the pop-up shows: what Versturen sends, even when the page changes meanwhile.
  const [venster, setVenster] = useState<Wijziging[] | 'onbekend' | null>(null);
  const [bezig, setBezig] = useState(false);
  const [uitslag, setUitslag] = useState<{ fout: boolean; tekst: string } | null>(null);
  const actueel = useRef(0);

  const open = useCallback((lijst: Wijziging[] | 'onbekend') => {
    setUitslag(null);
    setVenster(lijst);
  }, []);

  const laad = useCallback(
    async (naWijziging: boolean) => {
      const beurt = ++actueel.current;
      try {
        const res = await fetch(withBasePath(`/api/aios/periode/${periodId}/roosterbureau-wijzigingen`));
        const data = await res.json().catch(() => null);
        if (beurt !== actueel.current || !res.ok || !data?.success) return;
        const nieuw = data.data as Stand;
        setStand(nieuw);
        if (naWijziging && nieuw.definitief) {
          if (!nieuw.bekend) open('onbekend');
          else if (nieuw.wijzigingen.length > 0) open(nieuw.wijzigingen);
        }
      } catch {
        // Not a reason to stop the page: the notice shows again at the next look.
      }
    },
    [periodId, open]
  );

  useEffect(() => {
    void laad(false);
    const bijVerstuurd = (e: Event) => {
      if ((e as CustomEvent<{ periodId: string }>).detail?.periodId === periodId) void laad(false);
    };
    window.addEventListener(AIOS_ROOSTERBUREAU_VERSTUURD, bijVerstuurd);
    return () => window.removeEventListener(AIOS_ROOSTERBUREAU_VERSTUURD, bijVerstuurd);
  }, [periodId, laad]);

  // A change by hand: the page raises `versie` after it succeeded (onHandmatig).
  const vorigeVersie = useRef(versie);
  useEffect(() => {
    if (versie === vorigeVersie.current) return;
    vorigeVersie.current = versie;
    void laad(true);
  }, [versie, laad]);

  const sluit = useCallback(() => setVenster(null), []);

  const versturen = async () => {
    if (!venster) return;
    setBezig(true);
    setUitslag(null);
    try {
      const res =
        venster === 'onbekend'
          ? await fetch(withBasePath(`/api/aios/periode/${periodId}/roosterbureau-mail`), { method: 'POST' })
          : await fetch(withBasePath(`/api/aios/periode/${periodId}/roosterbureau-wijzigingen`), {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ slot_ids: venster.map((w) => w.slot_id) }),
            });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.success) {
        setUitslag({ fout: true, tekst: data?.error?.message ?? 'Versturen naar het roosterbureau is mislukt.' });
      } else if (data.data.roosterbureau.verstuurd) {
        setUitslag({
          fout: false,
          tekst:
            venster === 'onbekend'
              ? 'Het hele rooster is naar het roosterbureau gestuurd.'
              : data.data.roosterbureau.aantal === 1
                ? 'De wijziging is naar het roosterbureau gestuurd.'
                : 'De wijzigingen zijn naar het roosterbureau gestuurd.',
        });
        meldAiosRoosterbureauVerstuurd(periodId);
      } else {
        setUitslag({ fout: true, tekst: data.data.roosterbureau.melding });
      }
      await laad(false);
    } catch {
      setUitslag({ fout: true, tekst: 'Geen verbinding met de server. Controleer je netwerk.' });
    } finally {
      setBezig(false);
    }
  };

  useAiosScrollSlot(venster !== null);
  const sluitAchtergrond = useAiosDialoogSluiten(venster !== null, sluit, !bezig);

  if (!stand?.definitief) return null;
  const aantal = stand.wijzigingen.length;
  const klaar = uitslag !== null && !uitslag.fout;

  return (
    <>
      {aantal > 0 && (
        <div className="p-4 rounded-lg bg-amber-50 border border-amber-300 space-y-2" data-testid="aios-roosterbureau-open">
          <p className="text-sm text-amber-900">
            {aantal === 1
              ? 'Een wijziging in het definitieve rooster is nog niet naar het roosterbureau gestuurd.'
              : `${telwoord(aantal, 'wijziging', 'wijzigingen')} in het definitieve rooster zijn nog niet naar het roosterbureau gestuurd.`}
          </p>
          <button type="button" onClick={() => open(stand.wijzigingen)} className="px-4 py-2 rounded font-medium bg-amber-700 text-white hover:bg-amber-800">
            {aantal === 1 ? 'Wijziging bekijken en versturen' : 'Wijzigingen bekijken en versturen'}
          </button>
        </div>
      )}
      {!stand.bekend && (
        <div className="p-4 rounded-lg bg-amber-50 border border-amber-300 space-y-2" data-testid="aios-roosterbureau-onbekend">
          <p className="text-sm text-amber-900">
            Het is niet bekend of het roosterbureau dit definitieve rooster heeft. Het is niet vanuit de app verstuurd of het versturen lukte toen niet.
          </p>
          <button type="button" onClick={() => open('onbekend')} className="px-4 py-2 rounded font-medium bg-amber-700 text-white hover:bg-amber-800">
            Hele rooster versturen
          </button>
        </div>
      )}

      {venster && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="aios-roosterbureau-venster-titel"
          onClick={sluitAchtergrond}
          className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-50 p-4"
        >
          <div className="bg-white rounded-lg shadow-xl max-w-lg w-full max-h-full overflow-y-auto p-4 sm:p-6 space-y-3 text-sm" data-testid="aios-roosterbureau-venster">
            <h2 id="aios-roosterbureau-venster-titel" className="text-xl font-bold text-neutral-900">
              {venster === 'onbekend' ? 'Rooster naar het roosterbureau' : venster.length === 1 ? 'Wijziging naar het roosterbureau' : 'Wijzigingen naar het roosterbureau'}
            </h2>
            {venster === 'onbekend' ? (
              <p className="text-neutral-800">
                Het is niet bekend welke versie van het rooster het roosterbureau heeft. Daarom kan de app geen losse wijziging sturen. Stuur het hele
                definitieve rooster, met elke dienst op een eigen regel. De AIOS krijgen niets.
              </p>
            ) : (
              <>
                <p className="text-neutral-800">{venster.length === 1 ? 'Het roosterbureau heeft deze wijziging nog niet:' : 'Het roosterbureau heeft deze wijzigingen nog niet:'}</p>
                <ul className="space-y-1" data-testid="aios-roosterbureau-regels">
                  {venster.map((w) => (
                    <li key={w.slot_id} className="rounded border border-neutral-300 px-3 py-2">
                      <span className="font-medium">
                        <DatumTekst iso={w.datum} />, {w.dienst}
                        {w.feestdag_naam ? ` (${w.feestdag_naam})` : ''}
                      </span>
                      <span className="block text-neutral-700">
                        Was {w.was ?? NIEMAND}, nu {w.nu ?? NIEMAND}
                      </span>
                    </li>
                  ))}
                </ul>
                <p className="text-neutral-700">
                  {venster.length === 1
                    ? 'Het roosterbureau krijgt per e-mail alleen deze wijziging, niet het hele rooster.'
                    : 'Het roosterbureau krijgt per e-mail alleen deze wijzigingen, niet het hele rooster.'}{' '}
                  Kies je Later, dan blijft het bovenaan de pagina staan tot je het verstuurt.
                </p>
              </>
            )}
            {!stand.mail_ingesteld && !klaar && (
              <p className="text-amber-900" data-testid="aios-roosterbureau-geen-mail">
                Er kan geen e-mail naar het roosterbureau, omdat de mail voor de AIOS nog niet is ingesteld. Dat doe je bij de mailinstellingen van de AIOS.
              </p>
            )}
            {uitslag && (
              <p role={uitslag.fout ? 'alert' : 'status'} className={uitslag.fout ? 'text-red-700' : 'text-green-800'}>
                {uitslag.tekst}
              </p>
            )}
            <div className="flex flex-wrap gap-2 pt-1">
              {klaar ? (
                <button type="button" onClick={sluit} className="px-4 py-2 rounded font-medium bg-neutral-200 text-neutral-900 hover:bg-neutral-300">
                  Sluiten
                </button>
              ) : (
                <>
                  {stand.mail_ingesteld && (
                    <button
                      type="button"
                      onClick={versturen}
                      disabled={bezig}
                      className="px-4 py-2 rounded font-medium bg-blue-600 text-white hover:bg-blue-700 disabled:bg-neutral-400"
                    >
                      {bezig ? 'Bezig met versturen...' : 'Versturen'}
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={sluit}
                    disabled={bezig}
                    className="px-4 py-2 rounded font-medium bg-neutral-200 text-neutral-900 hover:bg-neutral-300"
                  >
                    Later
                  </button>
                </>
              )}
            </div>
          </div>
        </div>
      )}
    </>
  );
}
