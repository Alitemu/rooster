'use client';

/**
 * "Ruilverzoeken bekijken" on an AIOS's own page (docs/aios-rooster.md,
 * "Ruilen"; lib/aiosRuilen.ts): their requests in two categories, "Jouw
 * ruilverzoeken" (to take back or remind the colleague of) and "Ontvangen
 * ruilverzoeken" (to approve or reject), each with a filter on status and
 * the number behind every option. Without the planner, and only on a
 * definitief roster: on a voorlopig one the page says why not. A new
 * request starts at "Dienst ruilen" behind a dienst in Jouw rooster
 * (components/AiosRuilVenster.tsx, 2.11.0); until then it was made here.
 */

import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { withBasePath } from '@/lib/basePath';
import { AiosRuilHerinnering } from '@/components/AiosRuilHerinnering';
import type { EenheidUit, EigenEenheid, RuilStatus, RuilUit, VoorbijeDienst } from '@/lib/aiosRuilen';
import type { AiosLopendeDienst } from '@/lib/aiosRuilLopend';
import { foutTekst } from '@/lib/aiosFoutTekst';

const kort = (d: string) => new Date(`${d}T12:00:00`).toLocaleDateString('nl-NL', { weekday: 'short', day: 'numeric', month: 'short' });
const wat = (e: EenheidUit) => (e.van === e.tot ? `${e.naam}, ${kort(e.van)}` : `${e.naam}, ${kort(e.van)} t/m ${kort(e.tot)}`);
const STATUSSEN: Array<[RuilStatus, string]> = [
  ['IN_BEHANDELING', 'In afwachting'],
  ['GOEDGEKEURD', 'Goedgekeurd'],
  ['AFGEWEZEN', 'Afgewezen'],
  ['INGETROKKEN', 'Ingetrokken'],
];
const STATUS_LABEL = Object.fromEntries(STATUSSEN) as Record<RuilStatus, string>;
const STATUS_STIJL: Record<RuilStatus, string> = {
  IN_BEHANDELING: 'bg-amber-100 text-amber-800',
  GOEDGEKEURD: 'bg-green-100 text-green-800',
  AFGEWEZEN: 'bg-red-100 text-red-800',
  INGETROKKEN: 'bg-neutral-100 text-neutral-700',
};

/** What the swap route gives (lib/aiosRuilen.ts aiosRuilOverzicht); Jouw rooster reads its part through the page. */
export interface AiosRuilOverzicht {
  ruilen_kan: boolean;
  /** The planner's address for what is wrong in a voorlopig roster; null when the beheerder has not set one. */
  contact_planner: string | null;
  eenheden: EigenEenheid[];
  voorbij: VoorbijeDienst[];
  lopend: AiosLopendeDienst[];
  uit: RuilUit[];
  in: RuilUit[];
}

async function json(res: Response, fallback: string) {
  const data = await res.json().catch(() => null);
  if (!res.ok || !data?.success) throw new Error(data?.error?.message || fallback);
  return data.data;
}

/** One category with its own filter on status. */
function Categorie({
  titel,
  testid,
  alle,
  filter,
  setFilter,
  kaart,
  leeg,
}: {
  titel: string;
  testid: string;
  alle: RuilUit[];
  filter: string;
  setFilter: (waarde: string) => void;
  kaart: (r: RuilUit) => ReactNode;
  leeg: string;
}) {
  const zichtbaar = filter ? alle.filter((r) => r.status === filter) : alle;
  return (
    <div className="space-y-2" data-testid={testid}>
      <h3 className="font-semibold">{titel}</h3>
      <select value={filter} onChange={(e) => setFilter(e.target.value)} aria-label={`Filter op status: ${titel}`} className="px-3 py-2 border rounded text-sm">
        <option value="">Alle statussen ({alle.length})</option>
        {STATUSSEN.map(([waarde, label]) => (
          <option key={waarde} value={waarde}>
            {label} ({alle.filter((r) => r.status === waarde).length})
          </option>
        ))}
      </select>
      {zichtbaar.length === 0 ? (
        <p className="text-sm text-neutral-700">{alle.length === 0 ? leeg : 'Geen ruilverzoeken met deze status.'}</p>
      ) : (
        <div className="space-y-2">{zichtbaar.map((r) => kaart(r))}</div>
      )}
    </div>
  );
}

/** `inSectie`: on the page's foldable section, which has the title and the frame (0.110.0). */
export function AiosRuilen({
  personId,
  periodId,
  onGeruild,
  inSectie = false,
  verversen = 0,
  onOverzicht,
}: {
  personId: string;
  periodId: string;
  onGeruild: () => void;
  inSectie?: boolean;
  /** Raised when a request was made elsewhere on the page (Jouw rooster): read the requests again. */
  verversen?: number;
  /**
   * Each load (2.12.0): the page hands it to Jouw rooster and says in the header what waits. Read once, here: Jouw
   * rooster read the same route itself, a second time at every page load.
   */
  onOverzicht?: (overzicht: AiosRuilOverzicht) => void;
}) {
  const [overzicht, setOverzicht] = useState<AiosRuilOverzicht | null>(null);
  const [reden, setReden] = useState<Record<string, string>>({});
  const [bezig, setBezig] = useState(false);
  const [melding, setMelding] = useState<{ fout: boolean; tekst: string } | null>(null);
  const [filterUit, setFilterUit] = useState('IN_BEHANDELING');
  const [filterIn, setFilterIn] = useState('IN_BEHANDELING');

  const laad = useCallback(() => {
    fetch(withBasePath(`/api/aios/deelnemer/${personId}/periode/${periodId}/ruilen`))
      .then((res) => json(res, 'Laden van het ruilen is mislukt.'))
      .then((data: AiosRuilOverzicht) => {
        setOverzicht(data);
        onOverzicht?.(data);
      })
      .catch((err) => setMelding({ fout: true, tekst: foutTekst(err, 'Laden is mislukt.') }));
  }, [personId, periodId, onOverzicht]);
  useEffect(() => laad(), [laad, verversen]);

  const doe = async (rest: string, body: unknown, gelukt: string, geruild = false) => {
    setBezig(true);
    setMelding(null);
    try {
      const data = await json(
        await fetch(withBasePath(`/api/aios/deelnemer/${personId}/periode/${periodId}/ruilen${rest}`), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        }),
        'Dat is mislukt.'
      );
      setMelding({ fout: false, tekst: data.mail ? gelukt : `${gelukt} Er ging geen mail: de mail voor de AIOS is nog niet ingesteld.` });
      laad();
      if (geruild) onGeruild();
    } catch (err) {
      setMelding({ fout: true, tekst: foutTekst(err, 'Dat is mislukt.') });
    } finally {
      setBezig(false);
    }
  };

  if (!overzicht) {
    // Still loading: nothing to say yet. Failed: say so, with a way to try again (the message was set but never shown).
    if (!melding) return null;
    return (
      <div role="alert" className="text-sm text-red-700 space-y-2">
        <p>{melding.tekst}</p>
        <button type="button" onClick={() => { setMelding(null); laad(); }} className="px-3 py-1 rounded border border-red-300 bg-white text-red-700 font-medium hover:bg-red-100">
          Opnieuw proberen
        </button>
      </div>
    );
  }
  const knop = 'px-3 py-1 rounded text-sm font-medium bg-neutral-200 text-neutral-900 hover:bg-neutral-300 disabled:opacity-50';

  const stempel = (r: RuilUit) => (
    <span className={`inline-block px-2 py-1 rounded-full text-xs font-medium ${STATUS_STIJL[r.status]}`}>{STATUS_LABEL[r.status]}</span>
  );

  const verzonden = (r: RuilUit) => (
    <div key={r.id} className="rounded border p-3 text-sm space-y-1" data-testid="aios-ruil-verzonden" data-status={r.status}>
      <p className="flex items-center gap-2 flex-wrap">
        {stempel(r)}
        <span>
          Aan <span className="font-medium">{r.respondent}</span>
        </span>
        <span className="text-xs text-neutral-500">{new Date(r.aangemaakt_op).toLocaleDateString('nl-NL', { day: '2-digit', month: '2-digit', year: 'numeric' })}</span>
      </p>
      <p>
        Jij geeft: {wat(r.aangeboden)}. Jij krijgt: {wat(r.gevraagd)}.
      </p>
      {r.toelichting && <p className="text-neutral-700 italic">&ldquo;{r.toelichting}&rdquo;</p>}
      {r.reden_afwijzing && <p className="text-red-700">{r.status === 'AFGEWEZEN' ? 'Reden van afwijzen' : 'Reden'}: {r.reden_afwijzing}</p>}
      {r.status === 'IN_BEHANDELING' && (
        <>
          <button type="button" className={knop} disabled={bezig} onClick={() => doe(`/${r.id}/intrekken`, {}, 'Ingetrokken.')}>
            Intrekken
          </button>
          <AiosRuilHerinnering
            stuur={() => fetch(withBasePath(`/api/aios/deelnemer/${personId}/periode/${periodId}/ruilen/${r.id}/herinneren`), { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ bevestigd: true }) })}
            laatste={r.laatste_herinnering_op}
            door={r.laatste_herinnering_door}
            eigen
            onKlaar={laad}
          />
        </>
      )}
    </div>
  );

  const ontvangen = (r: RuilUit) => (
    <div
      key={r.id}
      className={`rounded p-3 text-sm space-y-2 ${r.status === 'IN_BEHANDELING' ? 'border-2 border-neutral-800' : 'border'}`}
      data-testid={r.status === 'IN_BEHANDELING' ? 'aios-ruil-aan-mij' : 'aios-ruil-ontvangen'}
      data-status={r.status}
    >
      <p className="flex items-center gap-2 flex-wrap">
        {stempel(r)}
        <span>
          Van <span className="font-medium">{r.aanvrager}</span>
        </span>
        <span className="text-xs text-neutral-500">{new Date(r.aangemaakt_op).toLocaleDateString('nl-NL', { day: '2-digit', month: '2-digit', year: 'numeric' })}</span>
      </p>
      <p>Jij geeft: {wat(r.gevraagd)}</p>
      <p>Jij krijgt: {wat(r.aangeboden)}</p>
      {r.toelichting && <p className="text-neutral-700">Toelichting: {r.toelichting}</p>}
      {r.status === 'IN_BEHANDELING' && (
        <>
          <label className="block">
            <span className="block text-xs text-neutral-600">Reden als je afwijst (mag leeg)</span>
            <input
              type="text"
              maxLength={200}
              value={reden[r.id] ?? ''}
              onChange={(e) => setReden({ ...reden, [r.id]: e.target.value })}
              className="w-full px-2 py-1 border rounded text-sm"
            />
          </label>
          <div className="flex flex-wrap gap-2">
            <button type="button" className="btn-primary disabled:opacity-50 disabled:cursor-not-allowed" disabled={bezig} onClick={() => doe(`/${r.id}/goedkeuren`, {}, 'Goedgekeurd. Je rooster is aangepast.', true)}>
              Goedkeuren
            </button>
            <button type="button" className={knop} disabled={bezig} onClick={() => doe(`/${r.id}/afwijzen`, { reden: reden[r.id] ?? '' }, 'Afgewezen.')}>
              Afwijzen
            </button>
          </div>
        </>
      )}
      {r.reden_afwijzing && <p className="text-red-700">{r.status === 'AFGEWEZEN' ? 'Reden van afwijzen' : 'Reden'}: {r.reden_afwijzing}</p>}
    </div>
  );

  return (
    <div className={inSectie ? 'space-y-4' : 'card p-4 space-y-4'} data-testid="aios-ruilen">
      {!inSectie && <h2 className="text-xl font-semibold">Ruilverzoeken bekijken</h2>}
      {!overzicht.ruilen_kan ? (
        <p className="text-sm text-neutral-800" data-testid="aios-ruilen-voorlopig">
          Ruilen kan pas als het rooster definitief is. Klopt er iets niet in je voorlopige rooster? Meld dat bij de planner
          {overzicht.contact_planner ? (
            <>
              : mail naar <span className="font-medium">{overzicht.contact_planner}</span>.
            </>
          ) : (
            '.'
          )}
        </p>
      ) : (
        <p className="text-sm text-neutral-600">Een dienst ruilen? Klik bij Jouw rooster op Dienst ruilen achter die dienst.</p>
      )}

      <Categorie
        titel="Jouw ruilverzoeken"
        testid="aios-ruilen-verzonden"
        alle={overzicht.uit}
        filter={filterUit}
        setFilter={setFilterUit}
        kaart={verzonden}
        leeg="Je hebt geen ruilverzoeken gedaan."
      />
      <Categorie
        titel="Ontvangen ruilverzoeken"
        testid="aios-ruilen-ontvangen"
        alle={overzicht.in}
        filter={filterIn}
        setFilter={setFilterIn}
        kaart={ontvangen}
        leeg="Je hebt geen ruilverzoeken ontvangen."
      />

      {/* The live region is there before its words (2.12.0): one put on the page together with them is often not read out. */}
      <p role="status" className="text-sm text-neutral-800">
        {melding && !melding.fout ? melding.tekst : ''}
      </p>
      {melding?.fout && (
        <p role="alert" className="text-sm text-red-700">
          {melding.tekst}
        </p>
      )}
    </div>
  );
}
