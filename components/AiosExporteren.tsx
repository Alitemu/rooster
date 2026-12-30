/**
 * "Versturen" and "Downloads" on the AIOS period page (2.16.0; until then one
 * section, "Exporteren & communicatie"): the same buttons as the achterwacht's
 * two sections of those names (components/PlannerDashboard.tsx, 2.13.0), on
 * the AIOS's own routes. A copy, not shared with it
 * (docs/development/diensten.md, "Copied, not changed"). As there, the
 * mail is set up in Mailinstellingen in the beheerder's menu, its AIOS part
 * included (2.18.0; until then also with a button here), and a planner
 * sees under Versturen how the mail stands. "Naar het roosterbureau
 * sturen" is here too since 2.18.0, as on the achterwacht's page (it was
 * under Publiceren).
 */

'use client';

import { useEffect, useState } from 'react';
import { withBasePath } from '@/lib/basePath';
import { AiosSectie } from '@/components/AiosSectie';
import { AiosAutoHerinneringen } from '@/components/AiosAutoHerinneringen';
import { AiosExportDialog, type AiosExportType } from '@/components/AiosExportDialog';
import { AiosMailPaneel } from '@/components/AiosMailPaneel';
import { AiosVerzendingen } from '@/components/AiosVerzendingen';
import { AiosRoosterbureauVersturen } from '@/components/AiosRoosterbureauVersturen';
import { aiosMailControleZin } from '@/components/AiosPubliceren';
import { AiosVoorkeurenImportButton } from '@/components/AiosVoorkeurenImport';

interface Props {
  period: { id: string; naam: string; deadline: string; status: string };
  stand: { uitgenodigd_op: string | null; mail_ingesteld: boolean; aantal_deelnemers: number; definitief?: boolean } | null;
  onChanged: () => void;
}

const GEEN_MAIL = 'De mail voor de AIOS werkt nog niet. Bij het onderdeel Versturen staat wat daarvoor nog nodig is. Downloaden kan wel.';
const KNOP = 'px-4 py-2 rounded font-medium bg-neutral-200 text-neutral-900 hover:bg-neutral-300 transition-colors';

export function AiosExporteren({ period, stand, onChanged }: Props) {
  const [beheerder, setBeheerder] = useState(false);
  const [dialoog, setDialoog] = useState<{ open: boolean; type: AiosExportType }>({ open: false, type: null });
  // Named in the line after sending to the roosterbureau: where the flow's list went.
  const [verzendlijstAan, setVerzendlijstAan] = useState<string | null>(null);
  const [meldtTerug, setMeldtTerug] = useState(false);
  // Counted from the mail panel's changes and a closing dialog: the buttons below follow them.
  const [sleutel, setSleutel] = useState(0);

  useEffect(() => {
    fetch(withBasePath('/api/auth/me'))
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => setBeheerder(data?.data?.role === 'ADMIN'))
      .catch(() => setBeheerder(false));
  }, []);
  const definitief = period.status === 'GEPUBLICEERD' && stand?.definitief === true;
  useEffect(() => {
    if (!definitief) return;
    fetch(withBasePath('/api/aios/mail-instellingen'))
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        setVerzendlijstAan(data?.data?.verzendlijst_aan ?? null);
        setMeldtTerug(data?.data?.meldt_terug === true);
      })
      .catch(() => setVerzendlijstAan(null));
  }, [definitief, sleutel]);

  const mailIngesteld = stand?.mail_ingesteld;
  const heeftRooster = period.status === 'GEGENEREERD' || period.status === 'GEPUBLICEERD';
  // When AiosVoorkeurenImportButton shows (for the beheerder): while the preferences come in.
  const kanImporteren = period.status === 'OPEN' || period.status === 'GESLOTEN';
  const link = (pad: string) => withBasePath(`/api/aios/periode/${period.id}/${pad}`);

  return (
    <>
      <AiosSectie
        sleutel="versturen"
        titel="Versturen"
        hint={`uitnodigingen en herinneringen${definitief ? ', roosterbureau' : ''}${beheerder ? '' : ', mail'}`}
        testId="aios-versturen"
      >
        <div className="flex gap-3 flex-wrap">
          <button
            type="button"
            onClick={() => setDialoog({ open: true, type: null })}
            className="px-4 py-2 rounded font-medium bg-green-700 text-white hover:bg-green-800 transition-colors"
          >
            📧 Uitnodigingen en herinneringen
          </button>
          {/* A reminder only makes sense while the period is open for hand-in. */}
          {period.status === 'OPEN' && (
            <button
              type="button"
              onClick={() => setDialoog({ open: true, type: 'reminders' })}
              disabled={mailIngesteld === false}
              title={mailIngesteld === false ? GEEN_MAIL : undefined}
              className={`${KNOP} disabled:opacity-50 disabled:cursor-not-allowed`}
            >
              📧 Deadlineherinnering versturen
            </button>
          )}
          {/* 2.10.0: "Definitief maken" mails it already; this sends it again, to the roosterbureau alone. */}
          {definitief && <AiosRoosterbureauVersturen periodId={period.id} controleZin={aiosMailControleZin(verzendlijstAan, meldtTerug)} />}
        </div>
        {stand && !stand.mail_ingesteld && (
          <p className="text-sm text-amber-900" data-testid="aios-mail-nog-niet">
            Uitnodigingen en herinneringen versturen kan pas als de mail voor de AIOS werkt. Hieronder staat wat daarvoor nog nodig is. Tot die tijd
            kun je met Uitnodigingen downloaden de persoonlijke links zelf rondsturen.
          </p>
        )}
        {/* A planner sees how the mail stands; the beheerder sets it up in Mailinstellingen, as for the achterwacht. */}
        {(!beheerder || stand?.mail_ingesteld === false) && <AiosMailPaneel />}
        <AiosVerzendingen periodId={period.id} refreshKey={`${period.status}|${definitief}|${stand?.uitgenodigd_op}|${dialoog.open}|${sleutel}`} />
        <AiosAutoHerinneringen
          periodId={period.id}
          refreshKey={`${period.deadline}|${period.status}|${stand?.uitgenodigd_op}|${stand?.mail_ingesteld}|${sleutel}`}
        />
        <AiosExportDialog
          periodId={period.id}
          periodName={period.naam}
          deadline={period.deadline}
          periodStatus={period.status}
          isOpen={dialoog.open}
          initialType={dialoog.type}
          onClose={() => {
            setDialoog({ open: false, type: null });
            setSleutel((k) => k + 1);
            onChanged();
          }}
          onDeadlineChanged={onChanged}
        />
      </AiosSectie>
      <AiosSectie
        sleutel="downloads"
        titel="Downloads"
        hint={`statusrapport, voorkeuren, rooster, geschiedenis${beheerder && kanImporteren ? ', voorkeuren importeren' : ''}`}
        testId="aios-downloads"
      >
        <div className="flex gap-3 flex-wrap">
          <a href={link('download-verzoeken')} className={KNOP}>
            📋 Statusrapport downloaden
          </a>
          <a href={link('download-voorkeuren')} className={KNOP}>
            🗓️ Voorkeurenoverzicht downloaden (Excel)
          </a>
          <AiosVoorkeurenImportButton periodId={period.id} periodStatus={period.status} onImported={() => { setSleutel((k) => k + 1); onChanged(); }} />
          {/* Only meaningful once there is a roster. */}
          {heeftRooster && (
            <a href={link('download-rooster')} className={KNOP}>
              📅 Rooster downloaden (Excel)
            </a>
          )}
          {/* Also in the dialog behind "Uitnodigingen en herinneringen", where nobody looked for it (audit 1.2.2). */}
          <a href={link('download-wijzigingen')} className={KNOP}>
            📄 Wijzigingsgeschiedenis downloaden (Excel)
          </a>
        </div>
      </AiosSectie>
    </>
  );
}
