'use client';

/**
 * An AIOS's own diensten of a published quarter (docs/aios-rooster.md,
 * step 4d): voorlopig with a notice to check them, then definitief; their
 * points and dienstpercentage (G12). Per dienst a line, readable at 375
 * pixels and on paper. On a definitief roster "Dienst ruilen" behind every
 * dienst still to come opens the swap request for it (2.11.0,
 * components/AiosRuilVenster.tsx): for a dienst in a block, the whole block.
 */

import { useEffect, useState } from 'react';
import { withBasePath } from '@/lib/basePath';
import type { AiosEigenRooster } from '@/lib/aiosPublicatie';
import { KWARTALEN_WOORD } from '@/lib/aiosFte';
import { foutTekst } from '@/lib/aiosFoutTekst';
import type { EigenEenheid } from '@/lib/aiosRuilen';
import { AIOS_LOPEND_TEKST } from '@/lib/aiosRuilLopend';
import { AiosRuilVenster } from '@/components/AiosRuilVenster';
import type { AiosRuilOverzicht } from '@/components/AiosRuilen';

const datumLang = (d: string) =>
  new Date(`${d}T12:00:00`).toLocaleDateString('nl-NL', { weekday: 'short', day: 'numeric', month: 'short' });
const procent = (x: number) => `${(x * 100).toLocaleString('nl-NL', { maximumFractionDigits: 1 })}%`;

/**
 * `inSectie`: on the page's foldable section, which has the title and the frame (0.110.0).
 * `onRuilverzoek`: a request was made here, so "Ruilverzoeken bekijken" reads its list again.
 * `ruil`: the swap overview, read by "Ruilverzoeken bekijken" and handed on by the page (2.12.0); null until it is in.
 */
export function AiosMijnRooster({
  personId,
  periodId,
  inSectie = false,
  onRuilverzoek,
  ruil = null,
}: {
  personId: string;
  periodId: string;
  inSectie?: boolean;
  onRuilverzoek?: () => void;
  ruil?: Pick<AiosRuilOverzicht, 'eenheden' | 'voorbij' | 'lopend'> | null;
}) {
  const [rooster, setRooster] = useState<AiosEigenRooster | null>(null);
  const [fout, setFout] = useState<string | null>(null);
  const [ruilen, setRuilen] = useState<EigenEenheid | null>(null);
  const [ruilMelding, setRuilMelding] = useState<string | null>(null);
  // The dienst whose "Dienst ruilen" was pressed last (2.12.0): the confirmation shows in its row, where the eye is,
  // not at the top out of sight. Its live region is on the page from the click on, before the words come.
  const [bevestigDienst, setBevestigDienst] = useState<string | null>(null);

  // Their own eenheden still to come: only on a definitief roster, so on a voorlopig one no dienst gets the button
  // (lib/aiosRuilen.ts aiosRuilOverzicht). Without the overview no dienst gets one; Ruilverzoeken bekijken says why.
  const eenheidVan = (dienstId: string) => ruil?.eenheden.find((e) => e.diensten.includes(dienstId));
  // Their own diensten that can no longer be swapped (2.12.0): the button stays, grey, with the reason.
  const voorbijVan = (dienstId: string) => ruil?.voorbij.find((v) => v.dienst_id === dienstId);
  // In an open request (2.12.0): the row says so in words.
  const lopendVan = (dienstId: string) => ruil?.lopend.find((l) => l.dienst_id === dienstId)?.soort;

  useEffect(() => {
    fetch(withBasePath(`/api/aios/deelnemer/${personId}/periode/${periodId}/rooster`))
      .then(async (res) => {
        const data = await res.json().catch(() => null);
        if (!res.ok || !data?.success) throw new Error(data?.error?.message || 'Laden van je rooster is mislukt.');
        setRooster(data.data);
      })
      .catch((err) => setFout(foutTekst(err, 'Laden van je rooster is mislukt.')));
  }, [personId, periodId]);

  if (fout) {
    return (
      <div className="card p-4" role="alert">
        <p className="text-sm text-red-700">{fout}</p>
      </div>
    );
  }
  if (!rooster) return <div className="card p-4 text-sm text-neutral-600">Je rooster laden...</div>;

  return (
    <div className={inSectie ? 'space-y-3' : 'card p-4 space-y-3'} data-testid="aios-mijn-rooster">
      {!inSectie && <h2 className="text-xl font-semibold">Jouw rooster</h2>}
      {rooster.voorlopig ? (
        <div className="rounded border-2 border-dashed border-neutral-800 p-3 text-sm" data-testid="aios-voorlopig">
          <p className="font-semibold">Dit is het voorlopige rooster.</p>
          <p>
            Kijk je diensten goed na. Klopt er iets niet? Laat het de planner zo snel mogelijk weten
            {rooster.contact_planner ? (
              <>
                {': mail naar '}
                <a className="underline font-medium break-all" href={`mailto:${rooster.contact_planner}`}>
                  {rooster.contact_planner}
                </a>
              </>
            ) : null}
            . Daarna wordt het rooster definitief.
          </p>
        </div>
      ) : (
        <p className="text-sm font-medium">Dit rooster is definitief.</p>
      )}
      {rooster.diensten.length === 0 ? (
        <p className="text-sm text-neutral-700">Je hebt in dit kwartaal geen diensten.</p>
      ) : (
        // max-w: on a wide screen "Dienst ruilen" stays near its dienst, not at the far edge of the card (2.12.0).
        <ul className="divide-y text-sm max-w-2xl">
          {rooster.diensten.map((d) => {
            const eenheid = eenheidVan(d.dienst_id);
            const weg = eenheid ? undefined : voorbijVan(d.dienst_id);
            const lopend = lopendVan(d.dienst_id);
            return (
              <li key={d.dienst_id} className="py-1.5" data-datum={d.datum}>
                {/* One line: the dienst with its button beside it (2.12.1); the confirmation under the line, not in it. */}
                <div className="flex items-center justify-between gap-2">
                <span className="min-w-0">
                  <span className="font-medium">{datumLang(d.datum)}</span>
                  {d.feestdag && <span> ★ {d.feestdag}</span>}
                  <span className="block text-neutral-700">
                    {d.naam}, {d.start_tijd} tot {d.eind_tijd}
                    {d.blok ? ` · ${d.blok}` : ''}
                  </span>
                  {lopend && (
                    <span className="block text-xs font-medium text-neutral-900" data-testid="aios-ruil-lopend" data-soort={lopend}>
                      ⇄ {AIOS_LOPEND_TEKST[lopend]}
                    </span>
                  )}
                </span>
                {eenheid && (
                  <button
                    type="button"
                    onClick={() => {
                      setRuilMelding(null);
                      setBevestigDienst(d.dienst_id);
                      setRuilen(eenheid);
                    }}
                    aria-label={`Dienst ruilen: ${d.naam}, ${datumLang(d.datum)}`}
                    className="shrink-0 px-3 py-1.5 rounded text-sm font-medium bg-blue-600 text-white hover:bg-blue-700 print:hidden"
                  >
                    Dienst ruilen
                  </button>
                )}
                {/* Past, or its block already started: the same button, grey and unusable, with the reason in words (2.12.0). */}
                {weg && (
                  <span className="shrink-0 flex flex-col items-end gap-0.5 print:hidden" data-testid="aios-ruilen-voorbij">
                    <button
                      type="button"
                      disabled
                      aria-label={`Dienst ruilen: ${d.naam}, ${datumLang(d.datum)}, kan niet meer: ${weg.blok_begonnen ? 'blok al begonnen' : 'al geweest'}`}
                      className="px-3 py-1.5 rounded text-sm font-medium bg-neutral-200 text-neutral-500 border border-dashed border-neutral-400 cursor-not-allowed"
                    >
                      Dienst ruilen
                    </button>
                    <span className="text-xs text-neutral-600">{weg.blok_begonnen ? 'Blok al begonnen' : 'Al geweest'}</span>
                  </span>
                )}
                </div>
                {/* Not on paper (2.12.1): a confirmation is for the screen, it is no part of the roster. */}
                {bevestigDienst === d.dienst_id && (
                  <div role="status" className="print:hidden" data-testid="aios-ruil-bevestiging">
                    {ruilMelding && <p className="mt-1.5 text-sm text-green-800 bg-green-50 border border-green-200 rounded p-2">{ruilMelding}</p>}
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
      <p className="text-sm text-neutral-800">
        {rooster.diensten.length === 1 ? '1 dienst' : `${rooster.diensten.length} diensten`}, {rooster.punten.toLocaleString('nl-NL')}{' '}
        {rooster.punten === 1 ? 'punt' : 'punten'}.
        {rooster.dienstpercentage !== null &&
          ` Je dienstpercentage dit kwartaal: ${procent(rooster.dienstpercentage)}${rooster.dienstpercentage > 0.25 ? ', boven 25%' : ''}.`}
        {rooster.jaar_kwartalen > 1 &&
          rooster.jaar_percentage !== null &&
          ` Over de laatste ${KWARTALEN_WOORD[rooster.jaar_kwartalen]} kwartalen samen: ${procent(rooster.jaar_percentage)}${rooster.jaar_percentage > 0.25 ? ', boven 25%' : ''}.`}
      </p>
      {/* Where to go with a question (audit per role R-05, 1.7.0): the address was only under Ruilen. */}
      <p className="text-sm text-neutral-700" data-testid="aios-vragen-rooster">
        Vragen over je rooster? Neem contact op met de planner
        {rooster.contact_planner ? (
          <>
            {': '}
            <a className="underline font-medium break-all" href={`mailto:${rooster.contact_planner}`}>
              {rooster.contact_planner}
            </a>
          </>
        ) : null}
        .
      </p>
      {ruilen && (
        <AiosRuilVenster
          personId={personId}
          periodId={periodId}
          eenheid={ruilen}
          onSluit={() => setRuilen(null)}
          onVerstuurd={(melding) => {
            setRuilen(null);
            setRuilMelding(melding);
            onRuilverzoek?.();
          }}
        />
      )}
    </div>
  );
}
