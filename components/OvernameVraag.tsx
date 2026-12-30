'use client';

/**
 * What a change by hand in a definitief roster means for the saldo of the two (docs/overname-plan.md), asked
 * before it is made: in the list, the calendar and when an empty dienst is filled in. The server says whether
 * there is anything to ask (GET .../overnames?slot_id=&naar=): not in a voorlopig roster, not when nobody had
 * the dienst, and not when it goes back to who had it.
 *
 * Give it a `key` of the dienst and the person: another pick starts the question again.
 */

import { useEffect, useRef, useState } from 'react';
import { withBasePath } from '@/lib/basePath';
import { foutTekst } from '@/lib/foutTekst';
import type { Teller } from '@/lib/rosterBands';
import { KEUZE_LABEL, OVERNAME_KEUZES, isAfspraak, saldoZin, vertrokkenZin, vervaltSlot, type OvernameKeuze } from '@/lib/overnameKeuze';

export interface OvernameAntwoord {
  /** False while it loads and while a choice is asked and not made. */
  klaar: boolean;
  keuze: OvernameKeuze | null;
  /** An agreement is the reason itself, and so is that somebody does not take part: nothing has to be typed then. */
  redenNodig: boolean;
}

export const NOG_GEEN_ANTWOORD: OvernameAntwoord = { klaar: false, keuze: null, redenNodig: true };

interface Stand {
  definitief: boolean;
  teller: Teller;
  van: string | null;
  naar: string;
  terug: boolean;
  /** An earlier agreement lapses when it goes back, or with an ordinary change. */
  vervalt: boolean;
  /** A later roster was made with the saldo of that agreement: this one. */
  verwerkt_in: string | null;
  volgende_gemaakt: boolean;
  /** Who had it does not take part that day (2.104.0): nothing is asked, an ordinary change. */
  vertrokken: boolean;
  /** Who takes it gets above their own range with it. */
  minder: boolean;
}

export function OvernameVraag({
  periodId,
  slotId,
  naarId,
  onAntwoord,
}: {
  periodId: string;
  slotId: string;
  naarId: string;
  onAntwoord: (a: OvernameAntwoord) => void;
}) {
  const [stand, setStand] = useState<Stand | null>(null);
  const [keuze, setKeuze] = useState<OvernameKeuze | null>(null);
  const [fout, setFout] = useState<string | null>(null);
  const meld = useRef(onAntwoord);
  useEffect(() => {
    meld.current = onAntwoord;
  });

  useEffect(() => {
    let actueel = true;
    fetch(withBasePath(`/api/planner/period/${periodId}/overnames?slot_id=${encodeURIComponent(slotId)}&naar=${encodeURIComponent(naarId)}`))
      .then(async (res) => {
        const data = await res.json();
        if (!res.ok) throw new Error(typeof data.error === 'string' ? data.error : data.error?.message);
        if (actueel) setStand(data.data);
      })
      .catch((err) => actueel && setFout(foutTekst(err, 'Laden mislukt. Kies de persoon opnieuw.')));
    return () => {
      actueel = false;
    };
  }, [periodId, slotId, naarId]);

  const vraagt = stand !== null && stand.definitief && stand.van !== null && !stand.terug && !stand.vertrokken;
  const vertrokken = stand !== null && stand.definitief && stand.vertrokken && !stand.terug;
  useEffect(() => {
    meld.current({ klaar: stand !== null && (!vraagt || keuze !== null), keuze: vraagt ? keuze : null, redenNodig: !vertrokken && !isAfspraak(keuze) });
  }, [stand, vraagt, vertrokken, keuze]);

  if (fout) return <p className="text-xs text-red-700">{fout}</p>;
  if (!stand) return <p className="text-xs text-neutral-500">Laden…</p>;
  const vervalt = stand.vervalt ? ` De eerdere afspraak over deze dienst vervalt${vervaltSlot(stand.verwerkt_in)}` : '';
  if (stand.definitief && stand.terug) {
    return (
      <p className="text-xs text-neutral-700" data-testid="overname-terug">
        {stand.naar} krijgt de dienst terug.
        {vervalt}
      </p>
    );
  }
  if (vertrokken) {
    return (
      <p className="text-xs text-neutral-700 text-left" data-testid="overname-vertrokken">
        {vertrokkenZin(stand.teller, stand.naar, stand.van!, stand.minder, stand.volgende_gemaakt)}
        {vervalt}
      </p>
    );
  }
  if (!vraagt) return null;
  return (
    <fieldset className="space-y-1.5 text-left" data-testid="overname-vraag">
      <legend className="text-xs font-semibold text-neutral-800 mb-1">
        Wat betekent dit voor het saldo van {stand.naar} en {stand.van}?
      </legend>
      {OVERNAME_KEUZES.map((k) => (
        <label key={k} className="flex items-start gap-2 text-xs text-neutral-800 cursor-pointer">
          <input type="radio" name={`overname-${slotId}`} value={k} checked={keuze === k} onChange={() => setKeuze(k)} className="mt-0.5" />
          <span>
            <span className="font-medium">{KEUZE_LABEL[k]}</span>
            <span className="block text-neutral-600">
              {saldoZin(k, stand.teller, stand.naar, stand.van!, stand.volgende_gemaakt)}
              {k === 'GEWOON' && vervalt}
            </span>
          </span>
        </label>
      ))}
    </fieldset>
  );
}

/** Next to the reason field in a definitief roster: a reason is kept, so nothing about someone's health in it. */
export const REDEN_UITLEG = 'Schrijf hier geen medische reden op.';
