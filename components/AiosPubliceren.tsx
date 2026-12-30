'use client';

/**
 * Publishing the AIOS's roster on the planner's page (docs/aios-rooster.md,
 * step 4d; lib/aiosPublicatie.ts): the check (an empty dienst stops it,
 * warnings need a yes), "Voorlopig publiceren", then "Definitief maken"
 * and "Publicatie intrekken", what the mail did, and the roster as Excel
 * for the roosterbureau, the opleider and the ward.
 */

import { useCallback, useEffect, useState } from 'react';
import { meldAiosRoosterbureauVerstuurd } from '@/lib/aiosRoosterGewijzigd';
import { withBasePath } from '@/lib/basePath';
import type { AiosPublicatieControle, AiosPublicatieStand } from '@/lib/aiosPublicatie';
import { foutTekst } from '@/lib/aiosFoutTekst';

const moment = (iso: string) => new Date(iso).toLocaleString('nl-NL', { dateStyle: 'long', timeStyle: 'short' });

export type Actie = 'publiceren' | 'definitief' | 'intrekken' | 'opnieuw';
const ROUTE: Record<Actie, string> = { publiceren: 'publiceren', definitief: 'definitief-maken', intrekken: 'publicatie-intrekken', opnieuw: 'rooster-mail' };

/**
 * What the planner does after a roster mail went out (1.6.0, the user's
 * wording; the AIOS's copy of the achterwacht's mailControleZin in
 * components/RosterPublicationDialog.tsx). The app knows the verzendlijst
 * reached the mailbox of the AIOS's flow, not that the flow mailed everyone.
 * Once the flow reports back (`meldtTerug`, 2.32.0) the app looks itself.
 */
export function aiosMailControleZin(adres: string | null | undefined, meldtTerug = false): string {
  if (meldtTerug) return 'Of de mails echt zijn verstuurd, zie je binnen een uur bij Versturen.';
  const mailbox = adres?.trim() ? `de mailbox ${adres.trim()}` : 'de mailbox van de Power Automate-stroom van de AIOS';
  return `Controleer over 30 minuten of de e-mails zichtbaar zijn in de verzonden items van ${mailbox}.`;
}

type AiosMailUitslagScherm = { verstuurd: boolean; aantal?: number; roosterbureau?: boolean; melding?: string };

/**
 * What the page says after an action. "Rooster opnieuw mailen" says it was sent only when it was (2.25.0, the
 * audit: without mail set up it read "De mail is opnieuw verstuurd. Er is geen e-mail verstuurd, ...").
 */
export function aiosActieMelding(
  actie: Actie,
  /** Null: a withdrawal nobody had to be mailed about. */
  mail: AiosMailUitslagScherm | null,
  roosterbureau: { verstuurd: boolean; melding?: string } | undefined,
  verzendlijstAan: string | null | undefined,
  meldtTerug = false
): { fout: boolean; tekst: string } {
  if (actie === 'intrekken') {
    if (!mail) return { fout: false, tekst: 'De publicatie is ingetrokken.' };
    if (!mail.verstuurd) return { fout: true, tekst: `De publicatie is ingetrokken. ${mail.melding}` };
    const wie = [(mail.aantal ?? 0) > 0 && `${mail.aantal} AIOS`, mail.roosterbureau && 'het roosterbureau'].filter(Boolean).join(' en ');
    return { fout: false, tekst: `De publicatie is ingetrokken. De mail daarover aan ${wie} is verstuurd. ${aiosMailControleZin(verzendlijstAan, meldtTerug)}` };
  }
  if (!mail) return { fout: false, tekst: '' };
  const fout = !mail.verstuurd || roosterbureau?.verstuurd === false;
  if (actie === 'opnieuw') {
    return {
      fout,
      tekst: mail.verstuurd ? `De mail aan ${mail.aantal} AIOS is opnieuw verstuurd. ${aiosMailControleZin(verzendlijstAan, meldtTerug)}` : `${mail.melding}`,
    };
  }
  const wat = actie === 'publiceren' ? 'Voorlopig gepubliceerd.' : 'Het rooster is definitief.';
  const rbZin = !roosterbureau || !mail.verstuurd ? '' : roosterbureau.verstuurd ? ' Het hele rooster is naar het roosterbureau gestuurd.' : ` ${roosterbureau.melding}`;
  return {
    fout,
    tekst: mail.verstuurd
      ? `${wat} De mail aan ${mail.aantal} AIOS is verstuurd.${rbZin} ${aiosMailControleZin(verzendlijstAan, meldtTerug)}`
      : `${wat} ${mail.melding}`,
  };
}

export function AiosPubliceren({ periodId, status, onChanged }: { periodId: string; status: string; onChanged: () => void }) {
  const [stand, setStand] = useState<AiosPublicatieStand | null>(null);
  const [zeker, setZeker] = useState<Actie | null>(null);
  const [bezig, setBezig] = useState(false);
  const [melding, setMelding] = useState<{ fout: boolean; tekst: string } | null>(null);
  const [controle, setControle] = useState<AiosPublicatieControle | null>(null);
  // Where the AIOS's verzendlijst goes (Mail naar de AIOS): the sentence after a mail names that mailbox.
  const [verzendlijstAan, setVerzendlijstAan] = useState<string | null>(null);
  const [meldtTerug, setMeldtTerug] = useState(false);
  useEffect(() => {
    fetch(withBasePath('/api/aios/mail-instellingen'))
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        setVerzendlijstAan(data?.success ? (data.data?.verzendlijst_aan ?? null) : null);
        setMeldtTerug(data?.data?.meldt_terug === true);
      })
      .catch(() => {});
  }, []);

  const laad = useCallback(() => {
    fetch(withBasePath(`/api/aios/periode/${periodId}/publicatie`))
      .then(async (res) => {
        const data = await res.json().catch(() => null);
        if (!res.ok || !data?.success) throw new Error(data?.error?.message || 'Laden is mislukt');
        setStand(data.data);
        setControle(data.data.controle);
      })
      .catch((err) => setMelding({ fout: true, tekst: foutTekst(err, 'Laden is mislukt') }));
  }, [periodId]);
  useEffect(() => laad(), [laad, status]);

  const doe = async (actie: Actie, bevestigd: boolean) => {
    setBezig(true);
    setMelding(null);
    try {
      const res = await fetch(withBasePath(`/api/aios/periode/${periodId}/${ROUTE[actie]}`), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ bevestigd }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.success) {
        if (data?.error?.controle) setControle(data.error.controle);
        throw new Error(data?.error?.message || 'Dat is mislukt');
      }
      const mail = data.data.mail as AiosMailUitslagScherm | null;
      // 2.10.0: after "Definitief maken", whether the roosterbureau got the roster. Not set up is said once, in the mail's own sentence.
      const roosterbureau = data.data.roosterbureau as { verstuurd: boolean; melding?: string } | undefined;
      setMelding(aiosActieMelding(actie, mail, roosterbureau, verzendlijstAan, meldtTerug));
      setZeker(null);
      // Definitief or withdrawn: the notice about the roosterbureau reads again (2.12.0).
      meldAiosRoosterbureauVerstuurd(periodId);
      onChanged();
      laad();
    } catch (err) {
      setMelding({ fout: true, tekst: foutTekst(err, 'Dat is mislukt') });
    } finally {
      setBezig(false);
    }
  };

  if (!stand) {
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
  const knop = 'px-4 py-2 rounded font-medium bg-neutral-200 text-neutral-900 hover:bg-neutral-300 disabled:opacity-50';
  const gepubliceerd = stand.status === 'GEPUBLICEERD';
  const c = controle ?? stand.controle;
  const kan = c.problemen.length === 0;
  const metWaarschuwing = c.waarschuwingen.length > 0;
  const harde = c.harde_regels ?? [];
  const overige = c.waarschuwingen.filter((w) => !harde.includes(w));
  const hardeZin = harde.length === 1 ? 'Dit rooster breekt een harde regel.' : `Dit rooster breekt ${harde.length} keer een harde regel.`;

  return (
    // A block of the card at the top of the page (components/AiosRoosterMaken.tsx), not a section of its own.
    <div className="border-t pt-3 space-y-3" data-testid="aios-publiceren">
      {!gepubliceerd && (
        <p className="text-sm text-neutral-700">
          Voorlopig publiceren: elke AIOS krijgt een mail met de eigen diensten om na te kijken en ziet ze in de app. Daarna maak je het rooster
          definitief.
        </p>
      )}
      {gepubliceerd && stand.gepubliceerd_op && (
        <p className="text-sm text-neutral-800">
          Voorlopig gepubliceerd op {moment(stand.gepubliceerd_op)}.
          {stand.definitief_op ? ` Definitief sinds ${moment(stand.definitief_op)}.` : ' Nog niet definitief.'}
        </p>
      )}
      {gepubliceerd && !stand.definitief_op && (
        <p className="text-sm text-neutral-700">
          Corrigeer wat de AIOS melden met de hand in het rooster hieronder. Een reden is dan verplicht. Daarna maak je het rooster definitief: iedereen
          krijgt de definitieve diensten met wat er voor hen veranderde.
        </p>
      )}
      {!stand.mail_ingesteld && (
        // What is still to come, not what was done (2.24.0: it said "Publiceren kan" on a published roster).
        <p className="text-sm text-neutral-800">
          {!gepubliceerd
            ? 'De mail voor de AIOS werkt nog niet. Publiceren kan, maar dan gaat er geen mail.'
            : !stand.definitief_op
              ? 'De mail voor de AIOS werkt nog niet. Definitief maken kan, maar dan gaat er geen mail.'
              : 'De mail voor de AIOS werkt nog niet, dus er gaat geen mail.'}
        </p>
      )}
      {c.problemen.length > 0 && (
        <div className="rounded border-2 border-neutral-900 p-3 text-sm" role="alert">
          <p className="font-medium">Nog niet klaar om te publiceren:</p>
          <ul className="list-disc pl-5">
            {c.problemen.map((p) => (
              <li key={p}>{p}</li>
            ))}
          </ul>
        </div>
      )}
      {harde.length > 0 && (
        <div className="rounded border-2 border-red-700 p-3 text-sm text-red-900" data-testid="aios-publicatie-harde-regels">
          <p className="font-bold">
            ⛔ {hardeZin}
            {!gepubliceerd
              ? ' Je kunt het toch publiceren, maar alleen als je dat bewust doet:'
              : !stand.definitief_op
                ? ' Je kunt het toch definitief maken, maar alleen als je dat bewust doet:'
                : ' Het gaat om:'}
          </p>
          <ul className="list-disc pl-5">
            {harde.map((w) => (
              <li key={w}>{w}</li>
            ))}
          </ul>
        </div>
      )}
      {overige.length > 0 && (
        <div className="rounded border-2 border-dashed border-neutral-800 p-3 text-sm" data-testid="aios-publicatie-waarschuwingen">
          <p className="font-medium">⚠ Waarschuwingen:</p>
          <ul className="list-disc pl-5">
            {overige.map((w) => (
              <li key={w}>{w}</li>
            ))}
          </ul>
        </div>
      )}
      {zeker && (
        <div className="rounded border border-neutral-400 p-3 text-sm space-y-2" role="status">
          <p>
            {zeker === 'publiceren' &&
              (stand.mail_ingesteld
                ? 'Alle AIOS krijgen nu tegelijk een mail met hun voorlopige diensten.'
                : 'De AIOS zien hun voorlopige diensten in de app. Er gaat geen mail, want de mail voor de AIOS werkt nog niet.')}
            {zeker === 'definitief' &&
              (stand.mail_ingesteld
                ? `Alle AIOS krijgen nu tegelijk een mail met hun definitieve diensten. ${
                    stand.roosterbureau_ontbreekt
                      ? 'Het roosterbureau krijgt niets: het e-mailadres ontbreekt. Vul dat eerst in bij Namen en adressen.'
                      : 'Het roosterbureau krijgt direct het hele rooster per e-mail, met elke dienst op een eigen regel.'
                  }`
                : 'Het rooster wordt definitief. Er gaat geen mail naar de AIOS en het roosterbureau, want de mail voor de AIOS werkt nog niet.')}
            {zeker === 'opnieuw' &&
              (stand.mail_ingesteld
                ? 'Alle AIOS krijgen de mail met hun diensten nog een keer, ook wie hem al had.'
                : 'Er gaat geen mail, want de mail voor de AIOS werkt nog niet.')}
            {zeker === 'intrekken' && (
              <span data-testid="aios-intrekken-mail">
                Het rooster gaat terug naar gemaakt. Alle diensten blijven staan. De AIOS zien het niet meer en krijgen daarover een melding in de app
                {stand.intrekken_mailt.aios ? ' en een mail.' : '. Er gaat geen mail naar de AIOS.'}
                {stand.intrekken_mailt.roosterbureau && ' Het roosterbureau heeft dit rooster en krijgt ook een mail.'}
                {stand.definitief_op && !stand.intrekken_mailt.roosterbureau &&
                  ' Het roosterbureau krijgt geen mail. Heeft het dit rooster wel, laat het dan zelf weten.'}
              </span>
            )}
            {(zeker === 'publiceren' || zeker === 'definitief') && harde.length > 0 && ` ${hardeZin} Weet je zeker dat je dat bewust zo wilt?`}
            {(zeker === 'publiceren' || zeker === 'definitief') && harde.length === 0 && metWaarschuwing && ' Het rooster heeft waarschuwingen.'}
          </p>
          <div className="flex flex-wrap gap-2">
            <button type="button" className="btn-primary disabled:opacity-50 disabled:cursor-not-allowed" disabled={bezig} onClick={() => doe(zeker, metWaarschuwing)}>
              {zeker === 'publiceren'
                ? metWaarschuwing
                  ? 'Ja, toch publiceren'
                  : 'Ja, publiceren'
                : zeker === 'definitief'
                  ? harde.length > 0
                    ? 'Ja, toch definitief maken'
                    : 'Ja, definitief maken'
                  : zeker === 'opnieuw'
                    ? 'Ja, opnieuw mailen'
                    : 'Ja, intrekken'}
            </button>
            <button type="button" className={knop} disabled={bezig} onClick={() => setZeker(null)}>
              Annuleren
            </button>
          </div>
        </div>
      )}
      {!zeker && (
        <div className="flex flex-wrap gap-2">
          {!gepubliceerd && (
            <button type="button" className="btn-primary disabled:opacity-50 disabled:cursor-not-allowed" disabled={bezig || !kan} onClick={() => setZeker('publiceren')}>
              Voorlopig publiceren
            </button>
          )}
          {gepubliceerd && !stand.definitief_op && (
            <button type="button" className="btn-primary disabled:opacity-50 disabled:cursor-not-allowed" disabled={bezig || !kan} onClick={() => setZeker('definitief')}>
              Definitief maken
            </button>
          )}
          {gepubliceerd && (
            <button type="button" className={knop} disabled={bezig || stand.intrekken_dicht !== null} onClick={() => setZeker('intrekken')}>
              Publicatie intrekken
            </button>
          )}
          {gepubliceerd && (
            <button type="button" className={knop} disabled={bezig} onClick={() => setZeker('opnieuw')}>
              Rooster opnieuw mailen
            </button>
          )}
        </div>
      )}
      {!zeker && gepubliceerd && stand.intrekken_dicht && (
        <p className="text-xs text-neutral-600" data-testid="aios-intrekken-dicht">
          {stand.intrekken_dicht}
        </p>
      )}
      {melding && (
        <p role={melding.fout ? 'alert' : 'status'} className={`text-sm ${melding.fout ? 'text-red-700' : 'text-neutral-800'}`}>
          {melding.tekst}
        </p>
      )}
      <div className="border-t pt-3 space-y-2">
        {gepubliceerd && stand.definitief_op ? (
          <>
            <p className="text-sm text-neutral-700">Het rooster als Excel, voor het roosterbureau, de opleider en de afdeling:</p>
            <div className="flex flex-wrap gap-2">
              <a className={knop} href={withBasePath(`/api/aios/periode/${periodId}/download-rooster`)}>
                Rooster per dag
              </a>
            </div>
            {/* Sending it to the roosterbureau again is under Versturen since 2.18.0 (components/AiosExporteren.tsx). */}
          </>
        ) : (
          <p className="text-sm text-neutral-700" data-testid="aios-excel-pas-definitief">
            De Excel voor het roosterbureau, de opleider en de afdeling komt beschikbaar als het rooster definitief is. Het roosterbureau krijgt het
            rooster dan ook vanzelf per e-mail. Een voorlopig rooster gaat nergens heen.
          </p>
        )}
      </div>
    </div>
  );
}
