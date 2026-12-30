/**
 * How the AIOS's mail stands, for a planner on the period page, under
 * Versturen (components/AiosExporteren.tsx), as the achterwacht's
 * MailStatus. Read only since 2.18.0: the beheerder sets the address of
 * the AIOS's flow in Mailinstellingen in their menu, as for the
 * achterwacht (components/MailSettingsDialog.tsx, part AIOS).
 */

'use client';

import { useEffect, useState } from 'react';
import { withBasePath } from '@/lib/basePath';
import { foutTekst } from '@/lib/aiosFoutTekst';

/** The AIOS's mail: whether it can go, and where the flow's list goes. */
export function AiosMailPaneel() {
  const [status, setStatus] = useState<{ ingesteld: boolean; tegengehouden: string | null; roosterbureau_ontbreekt?: boolean; account: boolean; uitgeschakeld: boolean; verzendlijst_aan: string | null; laatste_fout: { melding: string } | null; wachtrij: number } | null>(null);
  const [fout, setFout] = useState<string | null>(null);

  useEffect(() => {
    fetch(withBasePath('/api/aios/mail-instellingen'))
      .then(async (res) => {
        const data = await res.json().catch(() => null);
        if (!res.ok || !data?.success) throw new Error(data?.error?.message || 'Laden van de mailinstellingen is mislukt');
        setStatus(data.data);
      })
      .catch((err) => setFout(foutTekst(err, 'Laden van de mailinstellingen is mislukt')));
  }, []);

  if (!status) return fout ? <p className="text-sm text-red-700">{fout}</p> : null;
  return (
    <div className="space-y-2 rounded border border-neutral-200 p-3 text-sm">
      <p className="font-medium text-neutral-900">Mail naar de AIOS</p>
      {status.uitgeschakeld && <p className="text-red-800">Versturen staat uit op deze installatie (MAIL_UITGESCHAKELD).</p>}
      {status.tegengehouden && (
        <p className="text-amber-900">
          {status.tegengehouden}{' '}
          <a href={withBasePath('/planner/namen?dienst=AIOS')} className="text-blue-700 underline">
            Namen en adressen openen
          </a>
        </p>
      )}
      {status.roosterbureau_ontbreekt && (
        <p className="text-amber-900">
          Het e-mailadres van het roosterbureau ontbreekt. Het definitieve rooster en de ruilingen komen daar niet aan tot je het invult.{' '}
          <a href={withBasePath('/planner/namen?dienst=AIOS')} className="text-blue-700 underline">
            Namen en adressen openen
          </a>
        </p>
      )}
      {!status.account && (
        <p className="text-amber-900">
          Het Gmail-account is nog niet ingesteld. Dat doet de beheerder bij Mailinstellingen in het menu Account en beheer.
          Hetzelfde account verstuurt de mail van de AIOS.
        </p>
      )}
      <p className="text-neutral-700">
        De verzendlijst van de AIOS gaat naar de Power Automate-stroom, in de mailbox:{' '}
        <strong>{status.verzendlijst_aan ?? 'nog niet ingesteld'}</strong>
      </p>
      {status.laatste_fout && <p className="text-red-800">Laatste keer mislukt: {status.laatste_fout.melding}</p>}
      {status.wachtrij > 0 && (
        <p className="text-amber-900" data-testid="aios-mail-wachtrij">
          {status.wachtrij} {status.wachtrij === 1 ? 'ruilmail wacht' : 'ruilmails wachten'} tot het versturen weer lukt. Ze gaan vanzelf, elk uur een nieuwe poging.
        </p>
      )}
      <p className="text-neutral-600">Alleen de beheerder kan dit wijzigen, bij Mailinstellingen in het menu Account en beheer.</p>
      {fout && <p className="text-red-700">{fout}</p>}
    </div>
  );
}
