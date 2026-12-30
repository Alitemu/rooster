'use client';

/**
 * At the top of the period page whenever mail is not going out: sending
 * is not set up at all, the codenamen are not names yet, the saved password can no longer be read, or the
 * last send failed (lib/appSettings.ts MailFailure). Automatic reminders
 * and swap mails fail where nobody watches, so without this a planner
 * only found out from someone who never got their mail. Disappears once
 * a send succeeds again. Renders nothing while all is well.
 */

import { useEffect, useState } from 'react';
import { withBasePath } from '@/lib/basePath';

interface Status {
  ingesteld: boolean;
  /** Why nothing may go to the flow yet, whatever the account (lib/stroomBericht.ts mailTegengehouden). */
  tegengehouden: string | null;
  /** Names, but no address of the roosterbureau: what goes there waits (2.103.0). */
  roosterbureau_ontbreekt?: boolean;
  uitgeschakeld: boolean;
  wachtwoord_onleesbaar: boolean;
  laatste_fout: { op: string; melding: string; soort: string; automatisch: boolean } | null;
  wachtrij: number;
}

const WAT: Record<string, string> = {
  UITNODIGING: 'de uitnodigingen',
  HERINNERING: 'een herinnering',
  LAATSTE_HERINNERING: 'een laatste herinnering',
  RUILVERZOEK: 'een mail over een ruilverzoek',
  RUIL_BEVESTIGING: 'een mail over een ruilverzoek',
  RUIL_UITKOMST: 'een mail over een ruilverzoek',
  RUIL_INGETROKKEN: 'een mail over een ruilverzoek',
  LINK_AANVRAAG: 'een aangevraagde link',
  ROOSTER_WIJZIGING: 'een mail over een gewijzigde dienst',
  ROOSTER_VOORLOPIG: 'het voorlopige rooster',
  ROOSTER_DEFINITIEF: 'het definitieve rooster',
};

const ZONDER_ROOSTERBUREAU =
  'Het e-mailadres van het roosterbureau ontbreekt. Het definitieve rooster en de ruilingen komen daar niet aan tot je het invult bij Namen en adressen.';

/** "24 september om 09:00". */
function wanneer(iso: string): string {
  const d = new Date(iso);
  const dag = d.toLocaleDateString('nl-NL', { day: 'numeric', month: 'long' });
  const tijd = d.toLocaleTimeString('nl-NL', { hour: '2-digit', minute: '2-digit' });
  return `${dag} om ${tijd}`;
}

/**
 * refreshKey: changes after the settings changed or the export dialog closed
 * (something may have been sent). onOpenSettings: only for the beheerder,
 * who sets the mail up (0.87.0); a planner is told to ask. onStand: told whether
 * the notice shows, for the period page's list of sections, where the notice
 * is inside the section "Periode" (1.12.0) and the list says there is one.
 */
export function MailWarning({
  refreshKey,
  onOpenSettings,
  onStand,
}: {
  refreshKey: string;
  onOpenSettings?: () => void;
  onStand?: (zichtbaar: boolean) => void;
}) {
  const [status, setStatus] = useState<Status | null>(null);
  const zichtbaar = Boolean(status && (status.uitgeschakeld || !status.ingesteld || status.tegengehouden || status.laatste_fout || status.roosterbureau_ontbreekt));
  useEffect(() => {
    onStand?.(zichtbaar);
  }, [zichtbaar, onStand]);

  useEffect(() => {
    let current = true;
    fetch(withBasePath('/api/planner/mail-settings'))
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (current && data?.success) setStatus(data.data);
      })
      .catch(() => {});
    return () => {
      current = false;
    };
  }, [refreshKey]);

  if (!status) return null;

  // What holds the mail up and an account that is not there are two things to do, for two people sometimes: both show (2.102.0).
  const zonderAccount = !status.uitgeschakeld && !status.ingesteld;
  const accountTekst = status.wachtwoord_onleesbaar
    ? 'Het opgeslagen app-wachtwoord kan niet meer gelezen worden. Uitnodigingen, herinneringen en ruilmails staan stil tot de beheerder het opnieuw invult.'
    : 'Uitnodigingen, herinneringen en ruilmails staan stil. De beheerder stelt het Gmail-account in bij Mailinstellingen.';

  let titel: string;
  let tekst: string;
  if (status.uitgeschakeld) {
    titel = 'Er wordt geen mail verstuurd';
    tekst =
      'Versturen staat uit op deze installatie (MAIL_UITGESCHAKELD in het serverbestand). Dat is bedoeld voor een testinstallatie.';
  } else if (status.tegengehouden) {
    titel = 'Er wordt geen mail verstuurd';
    tekst = zonderAccount ? `${status.tegengehouden} ${accountTekst}` : status.tegengehouden;
  } else if (zonderAccount) {
    titel = 'Er wordt geen mail verstuurd';
    tekst = accountTekst;
  } else if (status.laatste_fout) {
    const fout = status.laatste_fout;
    const wat = fout.soort.includes('HERINNERING') && fout.automatisch ? 'een automatische herinnering' : WAT[fout.soort] ?? 'een mail';
    titel = 'Versturen is mislukt';
    tekst = `Op ${wanneer(fout.op)} kon ${wat} niet verstuurd worden: ${fout.melding} Deze melding verdwijnt zodra er weer iets verstuurd is.`;
  } else if (status.roosterbureau_ontbreekt) {
    titel = 'Het roosterbureau krijgt geen mail';
    tekst = '';
  } else {
    return null;
  }
  if (status.roosterbureau_ontbreekt && !status.uitgeschakeld) tekst = `${tekst} ${ZONDER_ROOSTERBUREAU}`.trim();
  if (status.wachtrij > 0) {
    tekst += ` ${status.wachtrij === 1 ? 'Er wacht 1 ruilmail' : `Er wachten ${status.wachtrij} ruilmails`} op verzending. ${status.wachtrij === 1 ? 'Die gaat' : 'Die gaan'} alsnog zodra het versturen weer werkt.`;
  }

  return (
    <div role="alert" className="card p-4 bg-red-50 border border-red-300 flex flex-wrap items-start justify-between gap-3">
      <div className="min-w-0">
        <p className="font-bold text-red-900">⚠️ {titel}</p>
        <p className="text-sm text-red-900 mt-1">{tekst}</p>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {(status.tegengehouden || status.roosterbureau_ontbreekt) && !status.uitgeschakeld && (
          <a href={withBasePath('/planner/namen?dienst=ACHTERWACHT')} className="shrink-0 px-4 py-2 rounded font-medium bg-red-600 text-white hover:bg-red-700 transition-colors">
            Namen en adressen openen
          </a>
        )}
        {((!status.tegengehouden && !(status.roosterbureau_ontbreekt && !status.laatste_fout)) || status.uitgeschakeld || zonderAccount) &&
          (onOpenSettings ? (
            <button
              onClick={onOpenSettings}
              className="shrink-0 px-4 py-2 rounded font-medium bg-red-600 text-white hover:bg-red-700 transition-colors"
            >
              Mailinstellingen openen
            </button>
          ) : (
            <p className="text-sm text-red-900">Vraag de beheerder om dit op te lossen.</p>
          ))}
      </div>
    </div>
  );
}
