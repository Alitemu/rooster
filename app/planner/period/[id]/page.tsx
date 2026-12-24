/**
 * Planner Period Dashboard Page
 *
 * Shows period progress, staff status, and controls
 */

'use client';

import { Suspense, useState, useEffect, type ReactNode } from 'react';
import { useParams } from 'next/navigation';
import { PlannerDashboard } from '@/components/PlannerDashboard';
import { AiosPeriodOverview } from '@/components/AiosPeriodOverview';
import { PeriodeVerwijderd } from '@/components/PeriodeVerwijderd';
import { withBasePath } from '@/lib/basePath';
import { deadlineGemaild, type DeadlineMailUitslag } from '@/lib/deadlineTekst';
import { VoorafGevolgen } from '@/components/VoorafGevolgen';
import { deadlineTekst } from '@/lib/verzendlijst';
import { vensterTekst } from '@/lib/windowWeeks';
import { streefbereikInWoorden, streefbereikUitRuleset } from '@/components/wizardControles';
import { BEREIK_TELLERS, invoerUitRuleset, leesBereikInvoer, NA_UITNODIGING, streefbereikAanpasbaar, type BereikInvoer } from '@/components/streefbereikAanpassen';
import { sluitVraag, type InvulStand } from '@/lib/sluitVraag';
import { foutTekst } from '@/lib/foutTekst';
import { DatumTijdVeld, DatumTekst } from '@/components/DatumVeld';

interface Period {
  id: string;
  pool_id: string;
  naam: string;
  start_datum: string;
  eind_datum: string;
  deadline: string;
  status: string;
  gepubliceerd_op?: string | null;
  definitief_op?: string | null;
  definitief_deadline?: string | null;
  bevroren_ruleset_json?: string | null;
  pool_type?: string;
  verwijderd_op?: string | null;
  row_version?: number;
  uitgenodigd_op?: string | null;
}

const BEREIK_NAAM = { AVOND: 'Avond', WEEKEND: 'Weekend', FEESTDAG: 'Feestdag' } as const;

export default function PlannerPeriodPage() {
  const params = useParams();
  const periodId = params.id as string;

  const [period, setPeriod] = useState<Period | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [closing, setClosing] = useState(false);
  const [closeError, setCloseError] = useState<string | null>(null);
  const [closeConfirmArmed, setCloseConfirmArmed] = useState(false);
  const [sluitStand, setSluitStand] = useState<InvulStand | null>(null);
  const [reopening, setReopening] = useState(false);
  const [reopenError, setReopenError] = useState<string | null>(null);
  const [reopenConfirmArmed, setReopenConfirmArmed] = useState(false);
  const [resetOpen, setResetOpen] = useState(false);
  const [resetOokHandmatig, setResetOokHandmatig] = useState(false);
  const [resetting, setResetting] = useState(false);
  const [resetError, setResetError] = useState<string | null>(null);
  const [resetMelding, setResetMelding] = useState<string | null>(null);
  const [editingDeadline, setEditingDeadline] = useState(false);
  const [deadlineInput, setDeadlineInput] = useState('');
  const [savingDeadline, setSavingDeadline] = useState(false);
  const [deadlineError, setDeadlineError] = useState<string | null>(null);
  const [deadlineMail, setDeadlineMail] = useState<DeadlineMailUitslag | null>(null);
  // The streefbereik while the period is open (R-06, 1.7.0): null when nothing is being changed.
  const [bereikInvoer, setBereikInvoer] = useState<BereikInvoer | null>(null);
  const [bereikBezig, setBereikBezig] = useState(false);
  const [bereikFout, setBereikFout] = useState<string | null>(null);
  const [bereikMelding, setBereikMelding] = useState<string | null>(null);

  const loadPeriod = async () => {
    try {
      const res = await fetch(withBasePath(`/api/periods/${periodId}`));
      // A 404 is also the answer for a period of the other dienst, on purpose (lib/dienstAccess.ts: it does not
      // say that one exists). Said so that it reveals nothing either (2.1.0, R2-12: "Laden van periode mislukt").
      if (res.status === 404) throw new Error('Deze periode bestaat niet of hoort bij de andere dienst.');
      if (!res.ok) throw new Error('Laden van periode mislukt');

      const data = await res.json();
      setPeriod(data.data);
      setLoading(false);
    } catch (err) {
      setError(foutTekst(err, 'Laden van periode mislukt'));
      setLoading(false);
    }
  };

  // datetime-local wants "YYYY-MM-DDTHH:mm" (no seconds, no timezone) -
  // strip both from the stored ISO value so the input starts pre-filled
  // with the deadline as it already is, not blank.
  const toDatetimeLocal = (iso: string): string => {
    const d = new Date(iso);
    if (isNaN(d.getTime())) return '';
    const pad = (n: number) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
  };

  const startEditDeadline = () => {
    if (!period) return;
    setDeadlineError(null);
    setDeadlineInput(toDatetimeLocal(period.deadline));
    setDeadlineMail(null);
    setEditingDeadline(true);
  };

  const handleSaveDeadline = async () => {
    setSavingDeadline(true);
    setDeadlineError(null);
    try {
      const res = await fetch(withBasePath(`/api/periods/${periodId}/deadline`), {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ deadline: deadlineInput, rowVersion: period?.row_version }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error?.message || 'Aanpassen van deadline mislukt');
      setEditingDeadline(false);
      setDeadlineMail(data.data?.mail ?? null);
      await loadPeriod();
    } catch (err) {
      setDeadlineError(foutTekst(err, 'Aanpassen van deadline mislukt'));
    } finally {
      setSavingDeadline(false);
    }
  };

  const startBereikAanpassen = (cfg: unknown) => {
    setBereikFout(null);
    setBereikMelding(null);
    setBereikInvoer(invoerUitRuleset(cfg));
  };

  const handleBereikOpslaan = async () => {
    if (!bereikInvoer) return;
    const gelezen = leesBereikInvoer(bereikInvoer);
    if (!gelezen.ok) {
      setBereikFout(gelezen.fout);
      return;
    }
    setBereikBezig(true);
    setBereikFout(null);
    try {
      // The route of Rooster genereren (app/api/periods/[id]/ruleset): it takes an open period too,
      // writes the audit log and refuses a period someone else changed meanwhile.
      const res = await fetch(withBasePath(`/api/periods/${periodId}/ruleset`), {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...gelezen.body, rowVersion: period?.row_version }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error?.message || 'Aanpassen van het streefbereik mislukt');
      setBereikInvoer(null);
      setBereikMelding(period?.uitgenodigd_op ? NA_UITNODIGING : null);
      await loadPeriod();
    } catch (err) {
      setBereikFout(foutTekst(err, 'Aanpassen van het streefbereik mislukt'));
    } finally {
      setBereikBezig(false);
    }
  };

  const handleClosePeriod = async () => {
    if (!closeConfirmArmed) {
      // First click arms the confirmation instead of closing immediately -
      // closing a period is not reversible from this screen. With it, who has
      // not confirmed yet (R-08, 1.7.0): the counts of the dashboard. Without
      // them the question stays as it was.
      setCloseConfirmArmed(true);
      setSluitStand(null);
      fetch(withBasePath(`/api/planner/period/${periodId}/dashboard`))
        .then((res) => (res.ok ? res.json() : null))
        .then((data) => setSluitStand(data?.data?.submission_stats ?? null))
        .catch(() => {});
      return;
    }
    setCloseConfirmArmed(false);
    setClosing(true);
    setCloseError(null);
    try {
      const res = await fetch(withBasePath(`/api/periods/${periodId}/close`), { method: 'POST' });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error?.message || 'Sluiten van periode mislukt');
      await loadPeriod();
    } catch (err) {
      setCloseError(foutTekst(err, 'Sluiten van periode mislukt'));
    } finally {
      setClosing(false);
    }
  };

  // Back to OPEN from GESLOTEN or GEGENEREERD (POST .../reopen). From
  // GEGENEREERD the roster goes back to the vooraf-afspraken (2.19.0).
  const handleReopen = async () => {
    if (!reopenConfirmArmed) {
      setReopenConfirmArmed(true);
      return;
    }
    setReopenConfirmArmed(false);
    setReopening(true);
    setReopenError(null);
    try {
      const res = await fetch(withBasePath(`/api/periods/${periodId}/reopen`), { method: 'POST' });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error?.message || 'Terugzetten naar open mislukt');
      await loadPeriod();
    } catch (err) {
      setReopenError(foutTekst(err, 'Terugzetten naar open mislukt'));
    } finally {
      setReopening(false);
    }
  };

  // Remove the generated roster (POST .../reset-roster): back to GESLOTEN,
  // ready to generate again; hand-filled shifts only when ticked.
  const handleResetRoster = async () => {
    setResetting(true);
    setResetError(null);
    try {
      const res = await fetch(withBasePath(`/api/periods/${periodId}/reset-roster`), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ook_handmatig: resetOokHandmatig }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error?.message || 'Verwijderen van het rooster mislukt');
      const n = data.data.verwijderd as number;
      setResetMelding(
        `${n === 1 ? '1 dienst' : `${n} diensten`} verwijderd. De periode staat weer op gesloten, klaar om opnieuw te genereren.`
      );
      setResetOpen(false);
      setResetOokHandmatig(false);
      await loadPeriod();
    } catch (err) {
      setResetError(foutTekst(err, 'Verwijderen van het rooster mislukt'));
    } finally {
      setResetting(false);
    }
  };

  useEffect(() => {
    loadPeriod();
  }, [periodId]);

  if (loading) {
    return (
      <div className="container-main py-12">
        <div className="card p-8 text-center">
          <p className="text-lg text-neutral-600">Periode laden...</p>
        </div>
      </div>
    );
  }

  if (error || !period) {
    return (
      <div className="container-main py-12">
        <div className="card p-8 bg-red-50 border border-red-200">
          <h1 className="text-2xl font-bold text-red-600 mb-4">Fout</h1>
          <p className="text-neutral-700">{error || 'Periode niet gevonden'}</p>
        </div>
      </div>
    );
  }

  // Opened from a bookmark or a tab left open: nothing of it is shown, it comes back through the Prullenbak.
  if (period.verwijderd_op) return <PeriodeVerwijderd voorPlanner />;

  // The AIOS roster has its own page while it is being built (lib/aiosPeriod.ts).
  if (period.pool_type === 'AIOS') return <AiosPeriodOverview period={period} />;

  const statusColors: Record<string, { bg: string; text: string }> = {
    CONCEPT: { bg: 'bg-neutral-100', text: 'text-neutral-800' },
    OPEN: { bg: 'bg-blue-100', text: 'text-blue-800' },
    GESLOTEN: { bg: 'bg-amber-100', text: 'text-amber-800' },
    GEGENEREERD: { bg: 'bg-green-100', text: 'text-green-800' },
    GEPUBLICEERD: { bg: 'bg-emerald-100', text: 'text-emerald-800' },
  };

  const statusColor = statusColors[period.status] || statusColors.CONCEPT;

  // The block about the period itself: the inside of the section "Periode" (1.12.0), where the blue bar has
  // the name and the dashboard's own buttons (`acties`) come under the status. The dashboard places it
  // (components/PlannerDashboard.tsx periodeKop). The card on top of the accordion is gone with it (2.7.0).
  const kop = (acties?: ReactNode) => (
    <>
      {/* Header */}
      <div>
        {/* Stacked on a phone, side by side from sm up: next to each other the
            two columns were wider than 375px (audit 9). */}
        <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
          <div>
            <p className="text-neutral-600 mb-2">
              <DatumTekst iso={period.start_datum} /> t/m{' '}
              <DatumTekst iso={period.eind_datum} />
            </p>
            {editingDeadline ? (
              <div className="flex flex-wrap items-center gap-2 text-sm">
                <label className="text-neutral-600">Deadline:</label>
                <DatumTijdVeld
                  aria-label="Deadline"
                  value={deadlineInput}
                  onChange={(waarde) => setDeadlineInput(waarde)}
                  className="px-2 py-1 border rounded text-sm"
                />
                <button
                  onClick={handleSaveDeadline}
                  disabled={savingDeadline}
                  className="text-xs font-medium text-blue-600 hover:text-blue-800 disabled:opacity-50"
                >
                  {savingDeadline ? 'Bezig…' : 'Opslaan'}
                </button>
                <button
                  onClick={() => setEditingDeadline(false)}
                  className="text-xs font-medium text-neutral-600 hover:text-neutral-800"
                >
                  Annuleren
                </button>
                <p className="w-full text-xs text-neutral-500">
                  Let op: 00:00 uur is het begin van die dag, dus dezelfde middernacht als het
                  einde van de dag ervoor. Wil je de hele laatste dag nog meenemen, kies dan 00:00
                  op de dág erna (of 23:59 op de laatste dag zelf).
                </p>
                {period.uitgenodigd_op && (
                  <p className="w-full text-xs text-neutral-700" data-testid="deadline-mailt">
                    De uitnodigingen zijn al verstuurd. Na het opslaan krijgt iedereen meteen een mail met de nieuwe deadline.
                  </p>
                )}
                {deadlineError && <p className="w-full text-xs text-red-600">{deadlineError}</p>}
              </div>
            ) : (
              <p className="text-sm text-neutral-600">
                Deadline: {deadlineTekst(period.deadline)}{' '}
                {period.status === 'OPEN' && (
                  <button
                    onClick={startEditDeadline}
                    className="ml-2 text-xs font-medium text-blue-600 hover:text-blue-800"
                  >
                    Aanpassen
                  </button>
                )}
              </p>
            )}
            {deadlineMail && (
              <p role="status" className={`text-sm ${deadlineMail.verstuurd ? 'text-neutral-800' : 'text-red-700'}`} data-testid="deadline-gemaild">
                {deadlineGemaild(deadlineMail)}
              </p>
            )}
            {period.bevroren_ruleset_json && (() => {
              try {
                const cfg = JSON.parse(period.bevroren_ruleset_json);
                const bereik = streefbereikUitRuleset(cfg);
                const gelezen = bereikInvoer ? leesBereikInvoer(bereikInvoer) : null;
                return (
                  <>
                    <p className="text-sm text-neutral-600 mt-1" data-testid="periode-regels">
                      {vensterTekst(cfg)}
                      {bereik ? `. Streefbereik per persoon: ${bereik}.` : ''}
                      {bereik && streefbereikAanpasbaar(period.status) && !bereikInvoer && (
                        <button
                          onClick={() => startBereikAanpassen(cfg)}
                          className="ml-2 text-xs font-medium text-blue-600 hover:text-blue-800"
                          data-testid="streefbereik-aanpassen"
                        >
                          Aanpassen
                        </button>
                      )}
                    </p>
                    {bereikInvoer && (
                      <div className="mt-2 space-y-2 text-sm" data-testid="streefbereik-bewerken">
                        {BEREIK_TELLERS.map((t) => (
                          <div key={t} className="flex flex-wrap items-center gap-2">
                            <span className="w-20 text-neutral-700">{BEREIK_NAAM[t]}</span>
                            <input
                              type="number"
                              min={0}
                              step={1}
                              inputMode="numeric"
                              aria-label={`${BEREIK_NAAM[t]}, minimaal`}
                              value={bereikInvoer[t].van}
                              onChange={(e) => setBereikInvoer({ ...bereikInvoer, [t]: { ...bereikInvoer[t], van: e.target.value } })}
                              className="w-16 px-2 py-1 border rounded"
                            />
                            <span className="text-neutral-600">tot en met</span>
                            <input
                              type="number"
                              min={0}
                              step={1}
                              inputMode="numeric"
                              aria-label={`${BEREIK_NAAM[t]}, maximaal`}
                              value={bereikInvoer[t].tot}
                              onChange={(e) => setBereikInvoer({ ...bereikInvoer, [t]: { ...bereikInvoer[t], tot: e.target.value } })}
                              className="w-16 px-2 py-1 border rounded"
                            />
                          </div>
                        ))}
                        {gelezen?.ok && (
                          <p className="text-neutral-700" data-testid="streefbereik-wordt">
                            Wordt:{' '}
                            {streefbereikInWoorden(
                              { AVOND: gelezen.body.bandAvond[0], WEEKEND: gelezen.body.bandWeekend[0], FEESTDAG: gelezen.body.bandFeestdag[0] },
                              { AVOND: gelezen.body.bandAvond[1], WEEKEND: gelezen.body.bandWeekend[1], FEESTDAG: gelezen.body.bandFeestdag[1] }
                            )}
                            .
                          </p>
                        )}
                        <div className="flex gap-3">
                          <button
                            onClick={handleBereikOpslaan}
                            disabled={bereikBezig}
                            className="text-xs font-medium text-blue-600 hover:text-blue-800 disabled:opacity-50"
                          >
                            {bereikBezig ? 'Bezig…' : 'Opslaan'}
                          </button>
                          <button onClick={() => setBereikInvoer(null)} className="text-xs font-medium text-neutral-600 hover:text-neutral-800">
                            Annuleren
                          </button>
                        </div>
                        {bereikFout && (
                          <p className="text-xs text-red-600" role="alert">
                            {bereikFout}
                          </p>
                        )}
                      </div>
                    )}
                    {bereikMelding && (
                      <p className="text-sm text-amber-900 mt-1" role="status" data-testid="streefbereik-melding">
                        {bereikMelding}
                      </p>
                    )}
                  </>
                );
              } catch {
                return null;
              }
            })()}
          </div>
          {/* items-start (not the row's own items-start, a fresh flex
              column here) keeps the status badge and "Periode sluiten"
              only as wide as their own content and left-aligned to each
              other, so their left edges line up vertically regardless of
              which is wider. */}
          <div className="flex flex-col items-start gap-2">
            <div className={`px-4 py-2 rounded font-semibold ${statusColor.bg} ${statusColor.text}`}>
              {period.status === 'CONCEPT' && '⚙️ Status: Concept'}
              {period.status === 'OPEN' && '📖 Status: Open'}
              {period.status === 'GESLOTEN' && '🔒 Status: Gesloten'}
              {period.status === 'GEGENEREERD' && '🤖 Status: Gegenereerd'}
              {period.status === 'GEPUBLICEERD' && (
                <>
                  {period.definitief_op ? '✅ Status: Definitief' : '📝 Status: Voorlopig gepubliceerd'}
                  {period.gepubliceerd_op && (
                    <span className="ml-2 font-normal text-sm">
                      · {period.definitief_op
                        ? `Definitief sinds ${deadlineTekst(period.definitief_op)}`
                        : `Gepubliceerd op ${deadlineTekst(period.gepubliceerd_op)}`}
                    </span>
                  )}
                </>
              )}
            </div>
            {/* 2.9.0: the date given when publishing; the planner makes it definitief, never the app. */}
            {period.status === 'GEPUBLICEERD' && !period.definitief_op && period.definitief_deadline && (
              <p className="text-sm text-neutral-700" data-testid="definitief-deadline-periode">
                Opmerkingen kunnen tot en met <DatumTekst iso={period.definitief_deadline} />. Daarna maak je het rooster definitief.
              </p>
            )}

            {acties}

            {period.status === 'OPEN' && (
              <div className="flex flex-col items-start gap-2">
                <div className="flex flex-wrap gap-3">
                  <button
                    id="knop-periode-sluiten"
                    onClick={handleClosePeriod}
                    disabled={closing}
                    className="px-4 py-2 rounded font-medium bg-neutral-200 text-neutral-900 hover:bg-neutral-300 disabled:bg-neutral-100 transition-colors"
                  >
                    {closing ? 'Bezig met sluiten...' : closeConfirmArmed ? 'Zeker weten? Nogmaals klikken' : '🔒 Periode sluiten'}
                  </button>
                  {closeConfirmArmed && (
                    <button
                      onClick={() => setCloseConfirmArmed(false)}
                      className="px-4 py-2 rounded font-medium text-neutral-600 hover:text-neutral-800 transition-colors"
                    >
                      Annuleren
                    </button>
                  )}
                </div>
                {closeConfirmArmed && sluitStand && (
                  <p className="text-sm text-neutral-800 max-w-xs" data-testid="sluit-vraag">
                    {sluitVraag(sluitStand)}
                  </p>
                )}
                {closeError && <p className="text-sm text-red-600">{closeError}</p>}
              </div>
            )}

            {(period.status === 'GESLOTEN' || period.status === 'GEGENEREERD') && (
              <div className="flex flex-col items-start gap-2 max-w-xs">
                <div className="flex flex-wrap gap-3">
                  <button
                    onClick={handleReopen}
                    disabled={reopening}
                    className="px-4 py-2 rounded font-medium bg-neutral-200 text-neutral-900 hover:bg-neutral-300 disabled:bg-neutral-100 transition-colors"
                  >
                    {reopening
                      ? 'Bezig...'
                      : reopenConfirmArmed
                        ? 'Zeker weten? Nogmaals klikken'
                        : period.status === 'GEGENEREERD'
                          ? '↩️ Rooster verwijderen en terug naar open'
                          : '↩️ Terug naar open'}
                  </button>
                  {reopenConfirmArmed && (
                    <button
                      onClick={() => setReopenConfirmArmed(false)}
                      className="px-4 py-2 rounded font-medium text-neutral-600 hover:text-neutral-800 transition-colors"
                    >
                      Annuleren
                    </button>
                  )}
                </div>
                {reopenConfirmArmed && (
                  <div className="space-y-1 text-sm text-neutral-700" data-testid="terug-naar-open-uitleg">
                    {period.status === 'GEGENEREERD' && (
                      <>
                        <p>Het gegenereerde rooster wordt verwijderd.</p>
                        <VoorafGevolgen periodId={periodId} testId="terug-naar-open-vooraf" />
                      </>
                    )}
                    <p>Deelnemers kunnen hun voorkeuren weer wijzigen tot de deadline. Verschuif die zo nodig.</p>
                  </div>
                )}
                {reopenError && <p className="text-sm text-red-600">{reopenError}</p>}
              </div>
            )}

            {period.status === 'GEGENEREERD' && (
              <div className="flex flex-col items-start gap-2 max-w-xs">
                {!resetOpen ? (
                  <button
                    onClick={() => {
                      setResetError(null);
                      setResetMelding(null);
                      setResetOpen(true);
                    }}
                    className="px-4 py-2 rounded font-medium bg-neutral-200 text-neutral-900 hover:bg-neutral-300 transition-colors"
                  >
                    🗑️ Rooster verwijderen
                  </button>
                ) : (
                  <div className="border border-red-200 bg-red-50 rounded p-3 space-y-2" data-testid="rooster-verwijderen">
                    <p className="text-sm text-neutral-800">
                      De diensten die de solver heeft ingedeeld worden verwijderd. De periode gaat terug naar
                      gesloten, zodat je opnieuw kunt genereren. De voorkeuren blijven dicht.
                    </p>
                    <VoorafGevolgen periodId={periodId} alleenOvernames={resetOokHandmatig} testId="rooster-verwijderen-vooraf" />
                    <label className="flex items-start gap-2 text-sm text-neutral-800">
                      <input
                        type="checkbox"
                        checked={resetOokHandmatig}
                        onChange={(e) => setResetOokHandmatig(e.target.checked)}
                        className="mt-1"
                      />
                      <span>Ook de diensten die je vooraf hebt ingevuld verwijderen</span>
                    </label>
                    <div className="flex flex-wrap gap-3">
                      <button
                        onClick={handleResetRoster}
                        disabled={resetting}
                        className="px-4 py-2 rounded font-medium bg-red-600 text-white hover:bg-red-700 disabled:opacity-50 transition-colors"
                      >
                        {resetting ? 'Bezig...' : 'Verwijderen'}
                      </button>
                      <button
                        onClick={() => setResetOpen(false)}
                        disabled={resetting}
                        className="px-4 py-2 rounded font-medium text-neutral-600 hover:text-neutral-800 transition-colors"
                      >
                        Annuleren
                      </button>
                    </div>
                  </div>
                )}
                {resetError && <p className="text-sm text-red-600">{resetError}</p>}
              </div>
            )}
            {resetMelding && (
              <p className="text-sm text-green-700 max-w-xs" data-testid="rooster-verwijderd">
                {resetMelding}
              </p>
            )}
          </div>
        </div>
      </div>

      {/* Period Actions */}
      {period.status === 'CONCEPT' && (
        <div className="card p-4 bg-amber-50 border border-amber-200">
          <p className="text-sm text-amber-900">
            Deze periode staat nog op concept. Ga naar de{' '}
            <a href={withBasePath(`/planner/setup/${periodId}`)} className="font-medium underline">
              instelwizard
            </a>{' '}
            om deze in te stellen en te openen.
          </p>
        </div>
      )}

      {period.status === 'GESLOTEN' && (
        <div className="card p-4 bg-blue-50 border border-blue-200">
          <p className="text-sm text-blue-900">
            Deze periode is gesloten voor nieuwe indieningen. Klaar om het rooster te genereren
            via &quot;Rooster genereren met solver&quot;.
          </p>
        </div>
      )}

    </>
  );

  return (
    // The column on the left is for the list of sections in the new layout on a wide screen (1.12.0): the
    // dashboard fills it (components/InPlek.tsx), and empty it takes no room (app/globals.css).
    <div className="min-[1100px]:flex min-[1100px]:items-stretch">
      <aside id="onderdelen-links" className="onderdelen-links" />
      <div className="container-main py-8 space-y-6 min-[1100px]:flex-1 min-[1100px]:min-w-0">
        {/* Dashboard, with the block about the period where its layout wants it. */}
        {/* Suspense: the dashboard reads the address (?indeling, ?onderdeel; lib/periodeIndeling.ts). */}
        <Suspense fallback={<p className="text-sm text-neutral-600">Laden...</p>}>
          <PlannerDashboard
            periodId={periodId}
            onPeriodChanged={loadPeriod}
            periodStatus={period.status}
            periodeKop={kop}
            periodeNaam={period.naam}
            periodeDefinitief={Boolean(period.definitief_op)}
          />
        </Suspense>
      </div>
    </div>
  );
}
