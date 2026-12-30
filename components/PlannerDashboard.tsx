'use client';

/**
 * Planner Dashboard Component
 *
 * Shows:
 * - Submission progress per staff member
 * - Live week coverage
 * - Large imbalances
 * - Part-time patterns status
 * - Submit on behalf button
 * - Export/reminder options
 * - Generate roster button
 */

import { createContext, useCallback, useContext, useState, useEffect, useRef, type ReactNode } from 'react';
import { useSearchParams } from 'next/navigation';
import Link from 'next/link';
import { RoosterbureauVersturen } from '@/components/RoosterbureauVersturen';
import { useBodyScrollLock } from '@/lib/useBodyScrollLock';
import { useDialogDismiss } from '@/lib/useDialogDismiss';
import { ExportDialog, type ExportType } from './ExportDialog';
import { AutoReminderPanel } from './AutoReminderPanel';
import { RosterGenerationDialog } from './RosterGenerationDialog';
import { AssignmentGrid } from './AssignmentGrid';
import { AssignmentCalendar } from './AssignmentCalendar';
import { StaffingOverview } from './StaffingOverview';
import { ToegangslinksBeheer } from './ToegangslinksBeheer';
import { RosterPublicationDialog, mailControleZin } from './RosterPublicationDialog';
import { RebalanceSuggestions } from './RebalanceSuggestions';
import { FillGapsSummary } from './FillGapsSummary';
import { SwapRequestsOverview } from './SwapRequestsOverview';
import { OvernameLijst } from './OvernameLijst';
import { hasUnappliedFillGapsDraft } from './FillGapsPanel';
import { periodeStatusTekst } from '@/lib/statusLabels';
import { FellowBadge } from './FellowBadge';
import { StreefbereikCel } from './StreefbereikCel';
import type { StreefbereikRij } from '@/lib/streefbereikPerPersoon';
import { MailSettingsDialog } from './MailSettingsDialog';
import { MailWarning } from './MailWarning';
import { MailStatus } from './MailStatus';
import { PreferencesImportButton } from './PreferencesImportDialog';
import { withBasePath } from '@/lib/basePath';
import { DienstenNaVertrek } from '@/components/DienstenNaVertrek';
import type { DienstNaVertrek } from '@/lib/dienstenNaVertrek';
import { meldRoosterGewijzigd, meldRoosterbureauVerstuurd } from '@/lib/roosterGewijzigd';
import { herinnerdOpTekst, isRecentHerinnerd } from '@/lib/herinnerdOp';
import { foutTekst } from '@/lib/foutTekst';
import { telwoord } from '@/lib/telwoord';
import { ImportEnCorrecties } from '@/components/ImportEnCorrecties';
import { saldoInWoorden } from '@/lib/saldoWijzigen';
import { voorafNaam } from '@/lib/vooraf';
import { volgendeStap, type StapDoel } from '@/lib/volgendeStap';
import { ADRES, actiefOnderdeel, onderdeelVanStap, onderdelenInLijst, periodeOnderdelen, roosterStand, sleutelUitAdres, startOnderdeel, type OnderdeelSleutel } from '@/lib/periodeIndeling';
import { OnderdelenMenu, PeriodeInKop, toonOnderdeel, type OnderdelenWaarde } from './PeriodeOnderdelen';
import { RoosterbureauWijzigingen } from './RoosterbureauWijzigingen';
import { Verzendingen } from './Verzendingen';
import { InPlek } from './InPlek';
import { VoorafGevolgen } from './VoorafGevolgen';
import { DatumTekst } from './DatumVeld';

interface PersonProgress {
  person_id: string;
  codenaam: string;
  submission_status: string | null;
  submitted_at: string | null;
  deeltijd_gecontroleerd_op: string | null;
  has_parttime_patterns: boolean;
  blocked_days_count: number;
  has_absences: boolean;
  is_fellow: number;
  laatste_herinnering_op: string | null;
  // What this person should get, saldo included (2.2.0).
  streefbereik?: StreefbereikRij | null;
  // The days they said they are not in service (2.9.0, lib/nietInDienst.ts): off their dekking.
  niet_in_dienst?: Array<{ id: string; van_datum: string; tot_datum: string }>;
  // Added after the invitations went out and never invited (2.27.0, lib/periodProgress.ts).
  geen_uitnodiging?: number;
}

interface ImbalanceItem {
  person_id: string;
  codenaam: string;
  counter: string;
  delta: number;
  from_period: string;
}

interface DashboardData {
  /** Diensten on the name of somebody who does not take part that day (2.103.0, lib/dienstenNaVertrek.ts). */
  diensten_na_vertrek: DienstNaVertrek[];
  period_id: string;
  period_name: string;
  status: string;
  deadline: string;
  pool_id: string;
  /** GEPUBLICEERD only: null while the roster is still voorlopig. */
  definitief_op: string | null;
  /** 2.9.0: the date the roster is made definitief, the staff's deadline for remarks. */
  definitief_deadline: string | null;
  gepubliceerd_op: string | null;
  uitgenodigd_op: string | null;
  /** Why the publication can't be taken back any more, or null (lib/roosterLoopt.ts, 2.27.0). */
  intrekken_dicht: string | null;
  /** Whether anyone got the roster by mail; a withdrawal then mails them too (lib/publication.ts roosterGemaild). */
  rooster_gemaild: boolean;
  /** Definitief only (2.32.0): whether the roosterbureau got the roster by mail, as far as the app knows; null while voorlopig. */
  roosterbureau_heeft_rooster: boolean | null;
  submission_stats: {
    not_started: number;
    in_progress: number;
    confirmed: number;
  };
  large_imbalances: ImbalanceItem[];
  large_balance_threshold: number;
  total_staff: number;
  staff_with_parttime: number;
  assignment_count: number;
  /** Agreements about diensten taken over that count (2.30.0). */
  overnames: number;
}

/** What every Section reads: the sections with their titles and summaries, and the one on screen. */
const IndelingContext = createContext<OnderdelenWaarde | null>(null);

/**
 * One section of the period page: only the one that is chosen, with its title on top (1.9.0). One that
 * reports its summary (keepMounted) stays on the page unseen while another is chosen. The accordion it
 * replaced is gone since 2.7.0 (the planner's wish; out of sight since 2.0.0).
 */
function Section({
  sleutel,
  keepMounted = false,
  children,
}: {
  sleutel: SectionKey;
  keepMounted?: boolean;
  children: ReactNode;
}) {
  const ctx = useContext(IndelingContext)!;
  const { titel, hint } = ctx.onderdelen[sleutel];
  const actief = ctx.actief === sleutel;
  if (!actief && !keepMounted) return null;
  // In the same element, only hidden, so React keeps what is in it (2.0.1; a different element for the two
  // cases built it up again on every return).
  // scroll-mt: under the app's blue bar, which sticks to the top below 1100 px with the period's name
  // in it (two rows on a phone). The title takes the focus after a choice (toonOnderdeel), so a
  // keyboard and a screen reader are in the section at once.
  return (
    <div hidden={!actief} className="card p-4 sm:p-6 scroll-mt-28 min-[1100px]:scroll-mt-4" data-testid={actief ? `onderdeel-${ADRES[sleutel]}` : undefined}>
      <h2 tabIndex={-1} className="text-xl font-bold text-neutral-900 focus:outline-none">
        {titel}
      </h2>
      {hint && <p className="text-sm text-neutral-500 mt-1">{hint}</p>}
      <div className="mt-4">{children}</div>
    </div>
  );
}

/** Why a button that sends is off (0.87.0). */
const GEEN_MAIL = 'Versturen kan pas als de mail werkt. Bij het onderdeel Versturen staat wat daarvoor nog nodig is.';

type SectionKey = OnderdeelSleutel;

/** Where each next step is on the page (lib/volgendeStap.ts): the section to open first, and the button to go to. */
const STAP_PLEK: Record<StapDoel, { sectie?: SectionKey; element: string }> = {
  uitnodigingen: { sectie: 'versturen', element: 'knop-uitnodigingen' },
  herinneringen: { sectie: 'versturen', element: 'knop-herinneringen' },
  // No section of its own: a button that changes the status. The accordion has them above the sections
  // (sluiten in the page's header, app/planner/period/[id]/page.tsx), the new layout in the section
  // "Periode" (onderdeelVanStap, lib/periodeIndeling.ts).
  sluiten: { element: 'knop-periode-sluiten' },
  genereren: { element: 'knop-genereren' },
  'lege-diensten': { sectie: 'vooraf', element: 'knop-lege-diensten' },
  publiceren: { element: 'knop-voorlopig-publiceren' },
  // The roster itself, where Wijzigen is (2.103.0).
  'na-vertrek': { sectie: 'rooster', element: 'rooster-weergaven' },
  definitief: { element: 'knop-definitief-maken' },
};

interface Props {
  periodId: string;
  /**
   * Called when this dashboard changes the period's status (publishing,
   * generating). The surrounding page keeps its own copy of the period for
   * the header badge, so without this it would keep showing the old status
   * until a manual reload - you publish and the badge still says "Generated".
   */
  onPeriodChanged?: () => void;
  /** The status the page itself shows; a change made there (closing) reloads this dashboard. */
  periodStatus?: string;
  /**
   * The page's own block about the period: its name, dates, deadline, streefbereik, status and the buttons
   * that close and reopen it, with the notices under it (app/planner/period/[id]/page.tsx, which holds
   * their state). This dashboard puts it inside the section "Periode" (1.12.0), with its own buttons
   * (`acties`) under the status there.
   */
  periodeKop?: (acties?: ReactNode) => ReactNode;
  /** For the blue bar (PeriodeInKop). */
  periodeNaam?: string;
  periodeDefinitief?: boolean;
}

/** "12 personen en het roosterbureau kregen een mail dat het rooster is ingetrokken." (2.32.0) */
export function ingetrokkenGemaild(aantal: number, roosterbureau: boolean): string {
  const wie = [aantal > 0 && telwoord(aantal, 'persoon', 'personen'), roosterbureau && 'het roosterbureau'].filter(Boolean).join(' en ');
  return `${wie.charAt(0).toUpperCase()}${wie.slice(1)} ${aantal > 1 || (aantal > 0 && roosterbureau) ? 'kregen' : 'kreeg'} een mail dat het rooster is ingetrokken.`;
}

export function PlannerDashboard({ periodId, onPeriodChanged, periodStatus, periodeKop, periodeNaam, periodeDefinitief = false }: Props) {
  const [dashboard, setDashboard] = useState<DashboardData | null>(null);
  const [progress, setProgress] = useState<PersonProgress[]>([]);
  const [loading, setLoading] = useState(true);
  // loadError means the dashboard itself couldn't be fetched at all - fatal,
  // nothing else on this component can render meaningfully without it.
  // actionError is for an inline action failing (a reminder, the fellow box) with the
  // dashboard already showing - same split, and the same reasoning, as
  // AssignmentGrid's loadError/error: a rejected action isn't a reason to
  // blank out everything else the planner was looking at, and a planner
  // who fixes the underlying issue needs a way to dismiss it and try again
  // without a full page reload. Keyed by personId and rendered inside that
  // person's own row (see below), not as a page-level banner - the staff
  // table can run to 30+ rows, so a banner anywhere outside the row itself
  // (even at the top of this same card) can still land off-screen for
  // whichever row the planner actually scrolled to, making a real
  // rejection (e.g. no preferences to submit yet) look like the button did
  // nothing.
  const [loadError, setLoadError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<{ personId: string; message: string } | null>(null);
  const [submittingFor, setSubmittingFor] = useState<string | null>(null);
  // Who got a reminder from this screen since it was opened ("Verstuurd ✓").
  const [remindedIds, setRemindedIds] = useState<Set<string>>(new Set());
  // Someone reminded in the last 24 hours (laatste_herinnering_op, also
  // after a refresh): the button asks first, with when that was.
  const [remindConfirm, setRemindConfirm] = useState<{ personId: string; op: string } | null>(null);
  const [remindAll, setRemindAll] = useState<
    { stage: 'idle' } | { stage: 'confirm' } | { stage: 'sending' } | { stage: 'done'; ok: boolean; message: string }
  >({ stage: 'idle' });
  const [exportDialogOpen, setExportDialogOpen] = useState(false);
  // Which screen ExportDialog opens straight to - null shows its own picker
  // (uitnodigingen/herinneringen/audit-trail). "Deadlineherinnering
  // versturen" below is a shortcut straight past that picker into
  // reminders, the same jump the period page used to offer on its own,
  // separate from this dashboard.
  const [exportInitialType, setExportInitialType] = useState<ExportType>(
    null
  );
  const [rosterDialogOpen, setRosterDialogOpen] = useState(false);
  // Shown instead of opening rosterDialogOpen when this browser is holding
  // staged-but-unapplied picks from "Rooster vooraf invullen" - see
  // hasUnappliedFillGapsDraft's own docstring for why generating without
  // applying them first silently throws them away.
  const [showUnappliedDraftWarning, setShowUnappliedDraftWarning] = useState(false);
  const [publicationDialogOpen, setPublicationDialogOpen] = useState(false);
  const [publicationStap, setPublicationStap] = useState<'voorlopig' | 'definitief'>('voorlopig');
  const [showUnpublishConfirm, setShowUnpublishConfirm] = useState(false);
  const [unpublishing, setUnpublishing] = useState(false);
  const [unpublishError, setUnpublishError] = useState<string | null>(null);
  // "Rooster opnieuw mailen": the first click asks, the second sends.
  const [roosterMailVraag, setRoosterMailVraag] = useState(false);
  const [roosterMailBezig, setRoosterMailBezig] = useState(false);
  const [roosterMailMelding, setRoosterMailMelding] = useState<{ fout: boolean; tekst: string } | null>(null);
  // Where the verzendlijst goes: the sentence after "Rooster opnieuw mailen" names that mailbox (mailControleZin).
  const [verzendlijstAan, setVerzendlijstAan] = useState<string | null>(null);
  const [meldtTerug, setMeldtTerug] = useState(false);
  // ?onderdeel=... for the section on screen (1.9.0, lib/periodeIndeling.ts), so the back button and a link work.
  const searchParams = useSearchParams();
  const gekozenOnderdeel = sleutelUitAdres(searchParams.get('onderdeel'));
  // Only the question mark and what follows: the browser keeps the page's own address, sub-folder included.
  const adresVoor = (key: SectionKey): string => {
    const params = new URLSearchParams(searchParams.toString());
    params.set('onderdeel', ADRES[key]);
    return `?${params.toString()}`;
  };
  // The section a click just chose, and the button a next step points to in it (OnderdelenMenu, toonOnderdeel).
  const naWisselRef = useRef<{ sectie: SectionKey; element?: string } | null>(null);

  // Forces AssignmentGrid/AssignmentCalendar to remount (and so refetch)
  // after any roster (re)generation - their own fetch effects only depend
  // on periodId, which never changes across a regenerate, so without this
  // they'd keep showing the previous roster until an unrelated prop change
  // happened to remount them.
  const [assignmentsRefreshKey, setAssignmentsRefreshKey] = useState(0);
  const [rijenVernieuwen, setRijenVernieuwen] = useState(0);
  const [assignmentsView, setAssignmentsView] = useState<'list' | 'calendar' | 'dienstdoende' | 'ruilverzoeken' | 'overgenomen'>('list');
  // The single most recent reversible assign/reassign/remove for this
  // period, read from the server (lib/pendingUndo.ts). Only for the acute
  // moment (0.106.0, the planner's wish): what was already there when this
  // page opened stays hidden (undoBasis holds its id), so a reload or a new
  // login shows no button, and what is shown goes away after two minutes,
  // as the server stops accepting it by then.
  const [pendingUndo, setPendingUndo] = useState<{ id: string; label: string; onderdeel?: string; verloopt_over_seconden: number } | null>(null);
  // undefined: not read yet; null: nothing was there when the page opened.
  const undoBasis = useRef<string | null | undefined>(undefined);
  const [undoing, setUndoing] = useState(false);
  const [mailSettingsOpen, setMailSettingsOpen] = useState(false);
  // Bumped when the mail settings change, so the automatic-reminder panel
  // re-reads whether sending is set up.
  const [mailSettingsKey, setMailSettingsKey] = useState(0);
  // Only the beheerder sets up the mail (0.87.0): a planner sees how it stands.
  const [beheerder, setBeheerder] = useState(false);
  // Whether mail can go out (null: not known yet). Without it the buttons
  // that send are off and say why, as on the AIOS's page (0.87.0): they
  // used to answer with an error only after the click.
  const [mailIngesteld, setMailIngesteld] = useState<boolean | null>(null);
  // Whether the red notice about mail shows (MailWarning): the list says so at "Periode", where it is in the new layout.
  const [mailMeldingZichtbaar, setMailMeldingZichtbaar] = useState(false);
  const [undoError, setUndoError] = useState<string | null>(null);
  // null = not known yet (still loading, or load failed) - the "Voorstellen
  // voor herverdeling" section stays visible in that case, so a load error
  // is never silently hidden. Only a confirmed 0 hides the section, so an
  // empty result doesn't cost a permanently-visible empty-state card (see
  // RebalanceSuggestions' own onCountChange call).
  const [suggestionCount, setSuggestionCount] = useState<number | null>(null);
  // Unfilled-slot count behind the "Rooster vooraf invullen" section hint,
  // reported by FillGapsSummary itself (its own dedicated endpoint, not
  // part of the /dashboard payload above).
  const [fillGapsCount, setFillGapsCount] = useState<number | null>(null);
  // Those of today and later: what a definitief roster still asks for (2.27.0).
  const [fillGapsKomend, setFillGapsKomend] = useState<number | null>(null);
  const onFillGapsCount = useCallback((count: number, komend: number) => {
    setFillGapsCount(count);
    setFillGapsKomend(komend);
  }, []);
  // Makes FillGapsSummary refetch in place. Deliberately separate from
  // assignmentsRefreshKey: a single reassign/remove (AssignmentGrid/
  // AssignmentCalendar's onChanged) can open or close a gap and so change
  // this count, but must NOT bump assignmentsRefreshKey too - that would
  // remount the assignments list/calendar on every pick, the exact
  // page-refresh-on-assign bug fixed earlier (see loadData's own comment).
  const [fillGapsRefreshKey, setFillGapsRefreshKey] = useState(0);

  // Called unconditionally, above every early return below (loading/error/
  // !dashboard) - both hooks are no-ops while showUnpublishConfirm is
  // false, but React requires the call itself to happen on every render.
  useBodyScrollLock(showUnpublishConfirm);
  const dismissUnpublishBackdrop = useDialogDismiss(showUnpublishConfirm, () => setShowUnpublishConfirm(false), !unpublishing);
  useBodyScrollLock(showUnappliedDraftWarning);
  const dismissUnappliedDraftBackdrop = useDialogDismiss(showUnappliedDraftWarning, () => setShowUnappliedDraftWarning(false));

  // bumpAssignmentsKey defaults to true - a full dashboard reload (mount,
  // a fellow change, or the roster dialog's own onSuccess) means the
  // assignments list/calendar's data could be stale in a way its own
  // fetch effect won't notice on its own (a genuinely new dataset after
  // regeneration), so remounting them is the safe default there.
  //
  // AssignmentGrid/AssignmentCalendar's own onChanged (a single right-click
  // assign/reassign/remove) passes false: both already call their own
  // load()/loadSlots() and update in place before calling onChanged, so
  // remounting them here on top of that threw away the state they'd just
  // fetched and fetched it again from scratch - visible as the whole
  // calendar/list flashing to a loading state and back on every single
  // pick, which read as "the page refreshes" even though no navigation
  // happened.
  const loadData = async (bumpAssignmentsKey: boolean = true) => {
    try {
      const [dashRes, progRes] = await Promise.all([
        fetch(withBasePath(`/api/planner/period/${periodId}/dashboard`)),
        fetch(withBasePath(`/api/planner/period/${periodId}/progress`)),
      ]);

      if (!dashRes.ok || !progRes.ok) throw new Error('Laden van dashboard mislukt');

      const dashData = await dashRes.json();
      const progData = await progRes.json();

      setLoadError(null);
      setDashboard(dashData.data);
      setProgress(progData.data);
      setLoading(false);
      if (bumpAssignmentsKey) setAssignmentsRefreshKey((k) => k + 1);
    } catch (err) {
      setLoadError(foutTekst(err, 'Laden van dashboard mislukt'));
      setLoading(false);
    }

    // Best-effort, on its own: this is an auxiliary affordance, not core
    // dashboard data, so a failure here must never block the rest of the
    // page from loading the way the checks above do.
    try {
      const pendingRes = await fetch(withBasePath(`/api/planner/period/${periodId}/assignments/pending-undo`));
      const pendingData = await pendingRes.json();
      const gelezen = pendingRes.ok ? pendingData.data?.pending ?? null : null;
      if (undoBasis.current === undefined) undoBasis.current = gelezen?.id ?? null;
      setPendingUndo(gelezen && gelezen.id !== undoBasis.current ? gelezen : null);
    } catch {
      setPendingUndo(null);
    }
  };

  useEffect(() => {
    setSuggestionCount(null);
    undoBasis.current = undefined;
    setPendingUndo(null);
    loadData();
  }, [periodId]);

  // The button goes away when the two minutes are over.
  useEffect(() => {
    if (!pendingUndo) return;
    const timer = setTimeout(() => setPendingUndo(null), pendingUndo.verloopt_over_seconden * 1000);
    return () => clearTimeout(timer);
  }, [pendingUndo]);

  useEffect(() => {
    fetch(withBasePath('/api/planner/mail-settings'))
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        setMailIngesteld(data?.success ? Boolean(data.data.ingesteld && !data.data.tegengehouden) : null);
        setVerzendlijstAan(data?.success ? (data.data.verzendlijst_aan ?? null) : null);
        setMeldtTerug(data?.data?.meldt_terug === true);
      })
      .catch(() => setMailIngesteld(null));
  }, [mailSettingsKey]);

  useEffect(() => {
    fetch(withBasePath('/api/auth/me'))
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => setBeheerder(data?.data?.role === 'ADMIN'))
      .catch(() => setBeheerder(false));
  }, []);

  // Closing the period happens in the page header, outside this component.
  useEffect(() => {
    if (periodStatus && dashboard && periodStatus !== dashboard.status) loadData();
  }, [periodStatus]);

  // Only asked for on a GEPUBLICEERD period - every route this calls
  // requires a reason there, same as a direct reassign/remove would.
  const [undoReasonPromptOpen, setUndoReasonPromptOpen] = useState(false);
  const [undoReason, setUndoReason] = useState('');

  const handleUndoLast = async (reason?: string) => {
    setUndoing(true);
    setUndoError(null);
    try {
      const res = await fetch(withBasePath(`/api/planner/period/${periodId}/assignments/undo-last`), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ reason: reason || undefined }),
      });
      const data = await res.json();
      if (!res.ok) {
        if (data.error?.code === 'REASON_REQUIRED') {
          setUndoReasonPromptOpen(true);
          return;
        }
        throw new Error(data.error?.message || 'Ongedaan maken mislukt');
      }
      setUndoReasonPromptOpen(false);
      setUndoReason('');
      meldRoosterGewijzigd(periodId);
      await loadData(false);
      // The list and the calendar load again in place; remounting them made the page jump (2.0.2).
      setRijenVernieuwen((k) => k + 1);
    } catch (err) {
      setUndoError(foutTekst(err, 'Ongedaan maken mislukt'));
    } finally {
      setUndoing(false);
    }
  };

  const handleUnpublish = async () => {
    setUnpublishing(true);
    setUnpublishError(null);
    try {
      const res = await fetch(withBasePath(`/api/planner/period/${periodId}/unpublish`), { method: 'POST' });
      const data = await res.json();
      if (!res.ok) {
        throw new Error((typeof data.error === 'string' ? data.error : data.error?.message) || 'Intrekken van publicatie mislukt');
      }
      setShowUnpublishConfirm(false);
      // 2.9.0: whoever got the voorlopig roster by mail gets one that it is withdrawn; said where the
      // result of "Rooster opnieuw mailen" stands.
      const mail = data.data?.mail as { verstuurd: boolean; aantal: number; roosterbureau: boolean; melding?: string } | null | undefined;
      if (mail?.verstuurd) {
        setRoosterMailMelding({ fout: false, tekst: `${ingetrokkenGemaild(mail.aantal, mail.roosterbureau)} ${mailControleZin(verzendlijstAan, meldtTerug)}` });
      } else if (mail) {
        setRoosterMailMelding({ fout: true, tekst: mail.melding ?? 'De mail dat het rooster is ingetrokken, is niet verstuurd.' });
      }
      await loadData();
      // The status badge at the top of the page is the page's own state.
      onPeriodChanged?.();
      // No longer definitief: the notice about the roosterbureau reads again (2.12.0).
      meldRoosterbureauVerstuurd(periodId);
    } catch (err) {
      setUnpublishError(foutTekst(err, 'Intrekken van publicatie mislukt'));
    } finally {
      setUnpublishing(false);
    }
  };

  // A reminder with the standard text, straight away (POST .../remind):
  // one person, or without personId everyone who hasn't handed in yet.
  // Without `opnieuw` the server skips (everyone) or refuses (one person)
  // whoever was reminded in the last 24 hours.
  type RemindResult =
    | { ok: true; aantal: number; overgeslagen: number }
    | { ok: false; message: string; recentOp?: string };
  const sendReminder = async (personId?: string, opnieuw = false): Promise<RemindResult> => {
    try {
      const res = await fetch(withBasePath(`/api/planner/period/${periodId}/remind`), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...(personId ? { person_id: personId } : {}), ...(opnieuw ? { opnieuw: true } : {}) }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) {
        return {
          ok: false,
          message: data?.error?.message || 'Versturen mislukt',
          recentOp: data?.error?.code === 'RECENT_HERINNERD' ? data.error.laatste_herinnering_op : undefined,
        };
      }
      return { ok: true, aantal: data.data.aantal, overgeslagen: data.data.overgeslagen ?? 0 };
    } catch {
      return { ok: false, message: 'Versturen mislukt. Controleer de verbinding en probeer het opnieuw.' };
    }
  };

  // Who was reminded when, straight from the server (also what another
  // planner or the automatic reminder sent meanwhile).
  const refreshProgress = async () => {
    try {
      const res = await fetch(withBasePath(`/api/planner/period/${periodId}/progress`));
      if (res.ok) setProgress((await res.json()).data);
    } catch {
      // The table keeps what it showed; the next load corrects it.
    }
  };

  const handleRemindOne = async (person: PersonProgress, opnieuw = false) => {
    const personId = person.person_id;
    setActionError(null);
    if (!opnieuw && isRecentHerinnerd(person.laatste_herinnering_op)) {
      setRemindConfirm({ personId, op: person.laatste_herinnering_op! });
      return;
    }
    setRemindConfirm(null);
    setSubmittingFor(personId);
    const result = await sendReminder(personId, opnieuw);
    if (result.ok) {
      setRemindedIds((prev) => new Set(prev).add(personId));
      await refreshProgress();
    } else if (result.recentOp) {
      // Someone else (or the automatic reminder) got there first.
      setRemindConfirm({ personId, op: result.recentOp });
      await refreshProgress();
    } else {
      setActionError({ personId, message: result.message });
    }
    setSubmittingFor(null);
  };

  const handleRemindAll = async (opnieuw: boolean) => {
    setRemindAll({ stage: 'sending' });
    const result = await sendReminder(undefined, opnieuw);
    if (result.ok) {
      const overgeslagen =
        result.overgeslagen > 0
          ? ` ${result.overgeslagen} ${result.overgeslagen === 1 ? 'persoon kreeg' : 'personen kregen'} de afgelopen 24 uur al een herinnering en ${result.overgeslagen === 1 ? 'is' : 'zijn'} overgeslagen.`
          : '';
      setRemindAll({
        stage: 'done',
        ok: true,
        message: `Herinnering verstuurd aan ${result.aantal} ${result.aantal === 1 ? 'persoon' : 'personen'}.${overgeslagen}`,
      });
    } else {
      setRemindAll({ stage: 'done', ok: false, message: result.message });
    }
    await refreshProgress();
  };

  // The planner may change who is a fellow (lib/fellows.ts) until the
  // roster is generated; the participant only until the deadline.
  // Niet in dienst weghalen (2.9.0): asked once more, it changes the streefbereik of everyone.
  const [nidWeg, setNidWeg] = useState<string | null>(null);
  // What a period that no longer takes preferences makes of it (lib/verlofNaSluiten.ts): those days stay blocked.
  const [nidMelding, setNidMelding] = useState<{ personId: string; tekst: string } | null>(null);
  const handleNietInDienstWeg = async (personId: string, absenceId: string) => {
    setSubmittingFor(personId);
    setActionError(null);
    setNidMelding(null);
    try {
      const res = await fetch(withBasePath(`/api/person/${personId}/absences/${absenceId}`), { method: 'DELETE' });
      const data = await res.json().catch(() => null);
      if (!res.ok) throw new Error(data?.error?.message || 'Weghalen mislukt');
      if (data?.data?.warning) setNidMelding({ personId, tekst: data.data.warning });
      setNidWeg(null);
      await loadData();
    } catch (err) {
      setActionError({ personId, message: foutTekst(err, 'Weghalen mislukt') });
    } finally {
      setSubmittingFor(null);
    }
  };

  const handleToggleFellow = async (personId: string, fellow: boolean) => {
    setSubmittingFor(personId);
    setActionError(null);
    // Ticked at once, put back if saving fails (the reload below re-sorts).
    const setLocal = (value: boolean) =>
      setProgress((prev) => prev.map((p) => (p.person_id === personId ? { ...p, is_fellow: value ? 1 : 0 } : p)));
    setLocal(fellow);
    try {
      const res = await fetch(withBasePath(`/api/person/${personId}/fellow`), {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ period_id: periodId, fellow }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => null);
        throw new Error(data?.error?.message || 'Aanpassen mislukt');
      }
      await loadData();
    } catch (err) {
      setLocal(!fellow);
      setActionError({ personId, message: foutTekst(err, 'Aanpassen mislukt') });
    } finally {
      setSubmittingFor(null);
    }
  };

  // What is on the page whatever this dashboard has to show: the period in the blue bar and the room of
  // the list on the left kept, so the page does not jump when the list comes.
  const statusTekst = periodeStatusTekst(dashboard?.status ?? periodStatus ?? '', Boolean(dashboard ? dashboard.definitief_op : periodeDefinitief));
  const kader = (
    <>
      {periodeNaam && <PeriodeInKop naam={periodeNaam} status={statusTekst} />}
      {!dashboard && (
        <InPlek plek="onderdelen-links">
          <div aria-hidden="true" />
        </InPlek>
      )}
    </>
  );

  if (loading) {
    return (
      <>
        {kader}
        <div className="card p-8 text-center">
          <p className="text-lg text-neutral-600">Dashboard laden...</p>
        </div>
      </>
    );
  }

  if (loadError) {
    return (
      <>
        {kader}
        <div className="card p-8 bg-red-50 border border-red-200 flex items-center justify-between gap-3">
          <p className="text-red-700">{loadError}</p>
          <button
            onClick={() => loadData()}
            className="shrink-0 px-3 py-1.5 rounded text-sm font-medium bg-red-600 text-white hover:bg-red-700"
          >
            Opnieuw proberen
          </button>
        </div>
      </>
    );
  }

  if (!dashboard) {
    return (
      <>
        {kader}
        <div className="card p-8">
          <p className="text-neutral-600">Geen dashboardgegevens beschikbaar</p>
        </div>
      </>
    );
  }

  // The "ongedaan maken" banner sits inside the section the change was
  // made in (pendingUndo.onderdeel, lib/pendingUndo.ts), so it folds away
  // with it. "Voorstellen voor herverdeling" hides itself once nothing is
  // left to suggest or the roster is definitief; its undo then goes under
  // the roster instead.
  const herverdelingZichtbaar = !dashboard.definitief_op && dashboard.assignment_count > 0 && suggestionCount !== 0;
  const undoOnderdeel = !pendingUndo
    ? null
    : pendingUndo.onderdeel === 'VOORAF' || (pendingUndo.onderdeel === 'HERVERDELING' && herverdelingZichtbaar)
      ? pendingUndo.onderdeel
      : 'ROOSTER';
  const undoBanner = (onderdeel: 'ROOSTER' | 'VOORAF' | 'HERVERDELING') =>
    undoOnderdeel === onderdeel && pendingUndo ? (
      <div className="mb-4 space-y-2">
        <div className="p-3 rounded-lg bg-blue-50 border border-blue-200 flex items-center justify-between gap-3 flex-wrap">
          <p className="text-sm text-blue-900">
            <span className="font-medium">Laatst gewijzigd:</span> {pendingUndo.label}
          </p>
          {undoReasonPromptOpen ? (
            <div className="flex items-center gap-2 flex-wrap">
              <input
                type="text"
                value={undoReason}
                onChange={(e) => setUndoReason(e.target.value)}
                placeholder="Reden (verplicht bij gepubliceerd rooster)"
                className="px-2 py-1 border rounded text-sm"
                autoFocus
              />
              <button
                onClick={() => handleUndoLast(undoReason)}
                disabled={undoing || !undoReason.trim()}
                className="px-3 py-1.5 rounded text-sm font-medium bg-blue-600 text-white hover:bg-blue-700 disabled:opacity-50"
              >
                {undoing ? 'Bezig…' : 'Bevestigen'}
              </button>
              <button
                onClick={() => {
                  setUndoReasonPromptOpen(false);
                  setUndoReason('');
                }}
                disabled={undoing}
                className="px-3 py-1.5 rounded text-sm font-medium bg-neutral-200 text-neutral-900 hover:bg-neutral-300"
              >
                Annuleren
              </button>
            </div>
          ) : (
            <button
              onClick={() => handleUndoLast()}
              disabled={undoing}
              className="shrink-0 px-4 py-2 rounded font-medium bg-blue-600 text-white hover:bg-blue-700 disabled:opacity-50 transition-colors"
            >
              {undoing ? 'Bezig…' : '↩️ Ongedaan maken'}
            </button>
          )}
        </div>
        {undoError && (
          <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-sm text-red-800">{undoError}</div>
        )}
      </div>
    ) : onderdeel === 'ROOSTER' && !pendingUndo && undoError ? (
      // The undo went wrong and there is nothing left to undo (someone
      // else changed it meanwhile): the message still needs a place.
      <div className="mb-4 p-3 rounded-lg bg-red-50 border border-red-200 text-sm text-red-800">{undoError}</div>
    ) : null;

  const stats = dashboard.submission_stats;
  const totalSubmissions = stats.not_started + stats.in_progress + stats.confirmed;
  const submissionProgress =
    totalSubmissions > 0 ? Math.round((stats.confirmed / totalSubmissions) * 100) : 0;

  // Once GEGENEREERD/GEPUBLICEERD, the solver has run - status alone
  // already answers "how is this roster filled". Before that, the only
  // possible source is a planner's own manual pre-fill (see
  // generate-roster/route.ts's manual_assignments handling for why doing
  // that before generating is safe: the solver respects it).
  const verstuurRoosterMail = async () => {
    setRoosterMailBezig(true);
    setRoosterMailMelding(null);
    try {
      const res = await fetch(withBasePath(`/api/planner/period/${periodId}/rooster-mail`), { method: 'POST' });
      const data = await res.json().catch(() => null);
      if (!res.ok) {
        setRoosterMailMelding({ fout: true, tekst: data?.error?.message ?? 'Opnieuw mailen is mislukt.' });
      } else if (data.data.mail.verstuurd) {
        setRoosterMailMelding({ fout: false, tekst: `De mail met het ${data.data.soort === 'definitief' ? 'definitieve' : 'voorlopige'} rooster is opnieuw verstuurd (${data.data.mail.aantal} personen). ${mailControleZin(verzendlijstAan, meldtTerug)}` });
      } else {
        setRoosterMailMelding({ fout: true, tekst: data.data.mail.melding });
      }
    } catch {
      setRoosterMailMelding({ fout: true, tekst: 'Geen verbinding met de server. Controleer je netwerk.' });
    } finally {
      setRoosterMailBezig(false);
      setRoosterMailVraag(false);
    }
  };

  const isGenerated = dashboard.status === 'GEGENEREERD' || dashboard.status === 'GEPUBLICEERD';
  const rosterFillState = roosterStand(dashboard.status, dashboard.assignment_count);
  const generateButtonLabel: Record<typeof rosterFillState, string> = {
    LEEG: '🚀 Rooster genereren met solver',
    HANDMATIG_DEELS: '🚀 Rooster aanvullen met solver',
    AUTOMATISCH: '🔄 Rooster opnieuw genereren met solver',
  };

  // "Volgende stap" (1.8.0): what the planner does now, and the button that takes them there.
  const stapNu = volgendeStap({
    status: dashboard.status,
    deadline: dashboard.deadline,
    uitgenodigd_op: dashboard.uitgenodigd_op,
    gepubliceerd_op: dashboard.gepubliceerd_op,
    definitief_op: dashboard.definitief_op,
    submission_stats: dashboard.submission_stats,
    lege_diensten: fillGapsCount,
    lege_diensten_komend: fillGapsKomend,
    diensten_na_vertrek: dashboard.diensten_na_vertrek.length,
    mail_ingesteld: mailIngesteld,
    definitief_deadline: dashboard.definitief_deadline,
    zonder_uitnodiging: progress.filter((p) => p.geen_uitnodiging).length,
  });
  // The sections, their titles and summaries: lib/periodeIndeling.ts, the same list as on the pages behind
  // the period (2.7.0). "Periode" (1.12.0) names the status, and that a notice waits there (mail not going
  // out, large differences), which until then stood above every section.
  const meldingen = (mailMeldingZichtbaar ? 1 : 0) + (dashboard.large_imbalances.length > 0 ? 1 : 0);
  const onderdelen = periodeOnderdelen({
    status: dashboard.status,
    statusTekst,
    definitief: Boolean(dashboard.definitief_op),
    meldingen,
    legeDiensten: fillGapsCount,
    totaalPersonen: dashboard.total_staff,
    stats,
    beheerder,
    voorstellen: suggestionCount,
    toewijzingen: dashboard.assignment_count,
  });
  // Voorstellen is mounted (keepMounted) until it reports nothing to suggest, as before; in the list only with something in it.
  const inLijst = onderdelenInLijst(onderdelen, suggestionCount);
  const actiefOnderdeelNu = actiefOnderdeel(gekozenOnderdeel, startOnderdeel(stapNu?.doel, dashboard.status), inLijst);
  // Another section: the address changes in the browser itself (Next follows history.pushState), so
  // nothing waits for the server. Until 1.10.0 it was a navigation: every click asked the server for the
  // page again, a slow one made each section slow and without a connection the whole page was gone.
  const kiesOnderdeel = (key: SectionKey, element?: string) => {
    if (key === actiefOnderdeelNu) {
      toonOnderdeel(ADRES[key], element);
      return;
    }
    naWisselRef.current = { sectie: key, element };
    window.history.pushState(null, '', adresVoor(key));
  };
  const indeling: OnderdelenWaarde = {
    onderdelen,
    actief: actiefOnderdeelNu,
    inLijst,
    adresVoor,
    kies: (key: SectionKey) => kiesOnderdeel(key),
  };

  const gaNaarStap = (doel: StapDoel) => {
    const { sectie, element } = STAP_PLEK[doel];
    // The section by its address, and the button the focus once it is there (a timer lost that race
    // against any real network, 1.10.0).
    kiesOnderdeel(onderdeelVanStap(sectie), element);
  };

  // What stood above the sections until 1.12.0, as pieces: inside the section "Periode" since then.
  const kanGenereren = ['GESLOTEN', 'GEGENEREERD'].includes(dashboard.status);
  // Mail not going out: period-wide.
  const mailMelding = (
    <MailWarning
      refreshKey={`${mailSettingsKey}|${exportDialogOpen}`}
      onOpenSettings={beheerder ? () => setMailSettingsOpen(true) : undefined}
      onStand={setMailMeldingZichtbaar}
    />
  );
  // Large imbalances: an actionable warning, not a summary stat.
  const groteVerschillen = (
    <>
      {dashboard.large_imbalances.length > 0 && (
        <div className="card p-6 bg-amber-50 border border-amber-200">
          <h3 className="font-bold text-lg mb-3">
            ⚠️ Grote verschillen (≥{telwoord(dashboard.large_balance_threshold, 'dienst', 'diensten')} verschil)
          </h3>
          <div className="space-y-2">
            {dashboard.large_imbalances.slice(0, 8).map((item) => (
              <div key={`${item.person_id}-${item.counter}`} className="flex justify-between text-sm">
                <span className="font-medium">{item.codenaam}</span>
                <span className="text-amber-800">
                  {/* "2 weekenddiensten extra", not "2 weekenddienst extra" (audit 1.2.2). */}
                  {saldoInWoorden(item.counter, item.delta)}
                </span>
              </div>
            ))}
            {dashboard.large_imbalances.length > 8 && (
              <p className="text-xs text-amber-700 pt-2">
                ... en {dashboard.large_imbalances.length - 8} meer verschillen
              </p>
            )}
          </div>
        </div>
      )}
    </>
  );
  // The buttons that change the status. In the section a button that can't be pressed in this status is
  // left out: Volgende stap says what comes first.
  const statusKnoppen = (
    <>
          {kanGenereren && (
          <button
            onClick={() => {
              if (hasUnappliedFillGapsDraft(periodId)) {
                setShowUnappliedDraftWarning(true);
              } else {
                setRosterDialogOpen(true);
              }
            }}
            disabled={!kanGenereren}
            title={
              dashboard.status === 'GEPUBLICEERD'
                ? 'Een gepubliceerd rooster is bevroren en kan niet meer opnieuw gegenereerd worden'
                : !kanGenereren
                  ? 'Sluit de periode eerst. Dan staan voorkeuren en afwezigheid vast.'
                  : undefined
            }
            id="knop-genereren"
            className="px-4 py-2 rounded font-medium bg-purple-600 text-white hover:bg-purple-700 disabled:bg-neutral-400 transition-colors"
          >
            {generateButtonLabel[rosterFillState]}
          </button>
          )}
          {dashboard.status === 'GEGENEREERD' && (
            <button
              onClick={() => {
                setPublicationStap('voorlopig');
                setPublicationDialogOpen(true);
              }}
              id="knop-voorlopig-publiceren"
              className="px-4 py-2 rounded font-medium bg-emerald-700 text-white hover:bg-emerald-800 transition-colors"
            >
              ✅ Voorlopig publiceren
            </button>
          )}
          {dashboard.status === 'GEPUBLICEERD' && !dashboard.definitief_op && (
            <button
              onClick={() => {
                setPublicationStap('definitief');
                setPublicationDialogOpen(true);
              }}
              id="knop-definitief-maken"
              className="px-4 py-2 rounded font-medium bg-emerald-700 text-white hover:bg-emerald-800 transition-colors"
            >
              🔏 Definitief maken
            </button>
          )}
          {dashboard.status === 'GEPUBLICEERD' && (
            <button
              onClick={() => {
                setUnpublishError(null);
                setShowUnpublishConfirm(true);
              }}
              disabled={dashboard.intrekken_dicht !== null}
              className="px-4 py-2 rounded font-medium bg-white border border-red-300 text-red-700 hover:bg-red-50 disabled:border-neutral-300 disabled:bg-neutral-100 disabled:text-neutral-600 transition-colors"
            >
              ↩️ Publicatie intrekken
            </button>
          )}
          {dashboard.status === 'GEPUBLICEERD' && (
            <button
              disabled={roosterMailBezig}
              onClick={() => (roosterMailVraag ? verstuurRoosterMail() : setRoosterMailVraag(true))}
              className="px-4 py-2 rounded font-medium bg-white border border-neutral-300 text-neutral-800 hover:bg-neutral-50 disabled:opacity-50 transition-colors"
            >
              {roosterMailBezig ? 'Bezig…' : roosterMailVraag ? 'Zeker weten? Iedereen krijgt de mail opnieuw' : '✉️ Rooster opnieuw mailen'}
            </button>
          )}
    </>
  );
  const roosterMailUitkomst = roosterMailMelding && (
    <p role="status" className={`text-sm mt-2 ${roosterMailMelding.fout ? 'text-red-700' : 'text-emerald-800'}`}>
      {roosterMailMelding.tekst}
    </p>
  );
  const voorlopigUitleg = dashboard.status === 'GEPUBLICEERD' && !dashboard.definitief_op && (
    <p className="text-xs text-neutral-600 mt-1">
      Iedereen kan het rooster nu controleren. Voer correcties gewoon in het rooster in. Komen er
      geen reacties meer, bijvoorbeeld na twee weken? Maak het rooster dan definitief. Iedereen
      krijgt dan het definitieve rooster met de wijzigingen.
    </p>
  );
  const intrekkenUitleg = dashboard.intrekken_dicht && (
    <p className="text-xs text-neutral-600 mt-1" data-testid="intrekken-dicht">
      {dashboard.intrekken_dicht}
    </p>
  );

  return (
    <>
    {kader}
    <div className="space-y-4">
      {stapNu && (
        <div className="card p-4 border-l-4 border-blue-700 bg-blue-50" data-testid="volgende-stap" role="status">
          <p className="text-sm text-neutral-900">
            <span className="font-semibold">Volgende stap: </span>
            {stapNu.tekst}
          </p>
          {stapNu.doel && (
            <button
              onClick={() => gaNaarStap(stapNu.doel!)}
              className="mt-2 text-sm font-medium text-blue-800 underline hover:text-blue-900"
            >
              {stapNu.knop}
            </button>
          )}
        </div>
      )}
      <DienstenNaVertrek diensten={dashboard.diensten_na_vertrek} onNaarRooster={() => gaNaarStap('na-vertrek')} />

      {/* No separate stats-summary card here anymore - it duplicated
          exactly what "Status voorkeuren" already shows in its own
          section hint below (visible whether that section is open or
          closed), just phrased slightly differently. */}

      {/* What the roosterbureau does not have yet of a definitief roster (2.12.0): above the sections, so it
          is in sight whichever section is open. */}
      <div className="mb-4 space-y-3 empty:hidden">
        <RoosterbureauWijzigingen periodId={periodId} />
        {/* A mailing the flow did not confirm, or that did not reach everyone (2.31.0). */}
        <Verzendingen periodId={periodId} refreshKey={`${dashboard.status}|${exportDialogOpen}`} alleenAandacht />
      </div>

      <IndelingContext.Provider value={indeling}>
      <OnderdelenMenu waarde={indeling} naWisselRef={naWisselRef}>
      {/* The period itself (1.12.0): what stood above the sections. Kept on the page
          unseen (keepMounted), so the notice about mail keeps telling the list whether it shows. */}
      {onderdelen.periode.zichtbaar && (
        <Section sleutel="periode" keepMounted>
          <div className="space-y-4">
            {periodeKop?.(kanGenereren || dashboard.status === 'GEPUBLICEERD' ? <div className="flex flex-wrap gap-2">{statusKnoppen}</div> : undefined)}
            {roosterMailUitkomst}
            {intrekkenUitleg}
            {/* 2.19.0: generating again starts from the vooraf-afspraken; said before the click, when it changes hand work. */}
            {dashboard.status === 'GEGENEREERD' && (
              <div className="mt-2">
                <VoorafGevolgen
                  periodId={periodId}
                  refreshKey={dashboard}
                  alleenBijVerschil
                  kop="Bij opnieuw genereren:"
                  testId="opnieuw-genereren-vooraf"
                />
              </div>
            )}
            {voorlopigUitleg}
            {mailMelding}
            {groteVerschillen}
          </div>
        </Section>
      )}
      {/* The first section (1.1.0): a beginsaldo or correctie forgotten in the
          wizard can still go in until the roster is generated. */}
      {onderdelen.importcorrecties.zichtbaar && (
        <Section sleutel="importcorrecties">
          <ImportEnCorrecties
            periodId={periodId}
            status={dashboard.status}
            mensen={progress.map((p) => ({ person_id: p.person_id, codenaam: p.codenaam }))}
            onGewijzigd={() => loadData(false)}
          />
        </Section>
      )}

      {/* Same status gate as the page's old link used ("niet CONCEPT") -
          equivalent to Dienstrooster's own gate below, since a CONCEPT
          period has no shift_slot rows yet either. */}
      {onderdelen.overloop.zichtbaar && (
        <Section sleutel="overloop">
          <p className="text-sm text-neutral-600 mb-3">
            De vensterregel (niemand twee keer binnen het ingestelde venster) geldt ook over de
            grens van de vorige periode heen. De solver moet dus weten wie aan het eind daarvan
            welke dienst had. Hier leg je dat vast. Dat gaat automatisch vanuit de vorige
            gepubliceerde periode, met een geüpload rooster of met de hand. Bevestigen is verplicht
            voordat je het rooster kunt genereren. Alleen de allereerste periode van een team slaat
            dit over, want die heeft niets om over te dragen.
          </p>
          <div className="flex justify-end">
            <Link
              href={`/planner/period/${periodId}/prior-assignments`}
              className="px-4 py-2 rounded font-medium bg-neutral-200 text-neutral-900 hover:bg-neutral-300 transition-colors"
            >
              🔁 Eerdere toewijzingen
            </Link>
          </div>
        </Section>
      )}

      {/* Same status gate as Dienstrooster below - a CONCEPT period has no
          shift_slot rows yet, so "unfilled slots" is meaningless there. */}
      {onderdelen.vooraf.zichtbaar && (
        <Section
          sleutel="vooraf"
          keepMounted
        >
          {undoBanner('VOORAF')}
          <FillGapsSummary refreshKey={fillGapsRefreshKey} periodId={periodId} status={dashboard.status} onCountChange={onFillGapsCount} />
        </Section>
      )}

      <Section sleutel="personeel">
        <div className="grid grid-cols-3 gap-4 mb-4">
          <div className="text-center">
            <div className="text-3xl font-bold text-blue-600">{stats.not_started}</div>
            <div className="text-sm text-neutral-600">Niet begonnen</div>
          </div>
          <div className="text-center">
            <div className="text-3xl font-bold text-amber-600">{stats.in_progress}</div>
            <div className="text-sm text-neutral-600">Bezig</div>
          </div>
          <div className="text-center">
            <div className="text-3xl font-bold text-green-600">{stats.confirmed}</div>
            <div className="text-sm text-neutral-600">Bevestigd</div>
          </div>
        </div>

        {/* Progress bar */}
        <div className="w-full bg-neutral-200 rounded-full h-2 mb-2">
          <div
            className="bg-green-600 h-2 rounded-full transition-all"
            style={{ width: `${submissionProgress}%` }}
          />
        </div>
        <p className="text-sm text-neutral-600 text-center mb-4">
          {submissionProgress}% bevestigd ({stats.confirmed} van {totalSubmissions})
        </p>

        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="border-b">
              <tr>
                <th className="px-3 py-2 text-left font-semibold">Naam</th>
                <th className="px-3 py-2 text-left font-semibold">Status</th>
                <th className="px-3 py-2 text-center font-semibold">Geblokkeerde dagen</th>
                <th className="px-3 py-2 text-center font-semibold">Deeltijd</th>
                <th
                  className="px-3 py-2 text-center font-semibold"
                  title="Of de medewerker bij de stap Deeltijd heeft bevestigd dat deeltijd en afwezigheid kloppen"
                >
                  Deeltijd gecontroleerd
                </th>
                <th className="px-3 py-2 text-center font-semibold">Fellow</th>
                <th className="px-3 py-2 text-left font-semibold" title="Wat deze persoon in deze periode moet krijgen, met het beginsaldo, het saldo uit de vorige periode en de correcties erbij">
                  Streefbereik
                </th>
                <th className="px-3 py-2 text-center font-semibold">Acties</th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {progress.map((person) => (
                <tr key={person.person_id} className="hover:bg-neutral-50">
                  <td className="px-3 py-2 font-medium">
                    <Link
                      href={`/planner/period/${periodId}/person/${person.person_id}`}
                      className="text-blue-700 hover:underline"
                      title="Diensten en voorkeuren van deze persoon"
                    >
                      {person.codenaam}
                    </Link>
                    {person.is_fellow ? <FellowBadge /> : null}
                    {(person.niet_in_dienst ?? []).map((r) => (
                      <div key={r.id} className="mt-1 text-xs font-normal text-neutral-700" data-testid="niet-in-dienst">
                        <span className="inline-block px-1.5 py-0.5 rounded border border-neutral-400 bg-neutral-100">
                          Niet in dienst <DatumTekst iso={r.van_datum} /> t/m <DatumTekst iso={r.tot_datum} />
                        </span>
                        {nidWeg === r.id ? (
                          <span className="block mt-1">
                            Weghalen? Het streefbereik telt die dagen dan weer mee.{' '}
                            <button
                              onClick={() => handleNietInDienstWeg(person.person_id, r.id)}
                              disabled={submittingFor === person.person_id}
                              className="font-medium text-red-700 hover:underline disabled:opacity-50"
                            >
                              Ja, weghalen
                            </button>{' '}
                            <button onClick={() => setNidWeg(null)} className="font-medium text-neutral-700 hover:underline">
                              Nee
                            </button>
                          </span>
                        ) : (
                          <button
                            onClick={() => setNidWeg(r.id)}
                            className="ml-2 font-medium text-red-700 hover:underline"
                            aria-label={`Niet in dienst van ${person.codenaam} weghalen`}
                          >
                            Weghalen
                          </button>
                        )}
                      </div>
                    ))}
                    {nidMelding?.personId === person.person_id && (
                      <p className="mt-1 p-2 rounded bg-amber-50 border border-amber-200 text-xs font-normal text-amber-900" role="status">
                        {nidMelding.tekst}
                      </p>
                    )}
                  </td>
                  <td className="px-3 py-2">
                    {!person.submission_status || person.submission_status === 'NIET_BEGONNEN' ? (
                      <span className="inline-block px-2 py-1 rounded-full text-xs bg-red-100 text-red-800">
                        Niet begonnen
                      </span>
                    ) : person.submission_status === 'BEZIG' ? (
                      <span className="inline-block px-2 py-1 rounded-full text-xs bg-amber-100 text-amber-800">
                        Bezig
                      </span>
                    ) : (
                      <span className="inline-block px-2 py-1 rounded-full text-xs bg-green-100 text-green-800">
                        ✓ Bevestigd
                      </span>
                    )}
                  </td>
                  <td className="px-3 py-2 text-center">{person.blocked_days_count}</td>
                  <td className="px-3 py-2 text-center">
                    {person.has_parttime_patterns ? (
                      <span className="text-green-600 font-bold">✓</span>
                    ) : (
                      <span className="text-neutral-400">−</span>
                    )}
                  </td>
                  <td className="px-3 py-2 text-center">
                    {person.deeltijd_gecontroleerd_op ? (
                      <span
                        className="text-green-600 font-bold"
                        title={`Gecontroleerd op ${new Date(person.deeltijd_gecontroleerd_op).toLocaleString('nl-NL', {
                          day: 'numeric',
                          month: 'long',
                          hour: '2-digit',
                          minute: '2-digit',
                        })}`}
                      >
                        ✓
                      </span>
                    ) : (
                      <span className="text-neutral-500 text-xs">nog niet</span>
                    )}
                  </td>
                  <td className="px-3 py-2 text-center">
                    <input
                      type="checkbox"
                      className="h-4 w-4"
                      checked={Boolean(person.is_fellow)}
                      // Fixed once the roster is made (the API refuses it too, see the fellow route).
                      disabled={submittingFor === person.person_id || isGenerated}
                      onChange={(e) => handleToggleFellow(person.person_id, e.target.checked)}
                      aria-label={`${person.codenaam} is fellow`}
                      title={
                        isGenerated
                          ? 'Het rooster is al gemaakt. Wie fellow is, ligt nu vast.'
                          : 'Fellow: weekenden geblokkeerd voor de AIOS-ondersteuning op zaterdag'
                      }
                    />
                  </td>
                  <td className="px-3 py-2 align-top">
                    <StreefbereikCel rij={person.streefbereik} />
                  </td>
                  <td className="px-3 py-2 text-center">
                    {/* Reminders only while preferences can still be handed
                        in (the API refuses otherwise, lib/reminderGate.ts). */}
                    {dashboard.status === 'OPEN' && (() => {
                      const ingediend = person.submission_status === 'BEVESTIGD';
                      const verstuurd = remindedIds.has(person.person_id);
                      if (remindConfirm?.personId === person.person_id) {
                        return (
                          <div className="max-w-[14rem] mx-auto text-left space-y-2" role="alert">
                            <p className="text-xs text-amber-900">
                              {person.codenaam} kreeg {herinnerdOpTekst(remindConfirm.op)} al een herinnering. Toch nog
                              een sturen?
                            </p>
                            <div className="flex gap-2">
                              <button
                                onClick={() => handleRemindOne(person, true)}
                                className="text-xs px-2 py-1 rounded bg-blue-600 text-white hover:bg-blue-700 whitespace-nowrap"
                              >
                                Toch versturen
                              </button>
                              <button
                                onClick={() => setRemindConfirm(null)}
                                className="text-xs px-2 py-1 rounded bg-neutral-200 text-neutral-900 hover:bg-neutral-300"
                              >
                                Annuleren
                              </button>
                            </div>
                          </div>
                        );
                      }
                      return (
                        <>
                          <button
                            onClick={() => handleRemindOne(person)}
                            disabled={ingediend || submittingFor === person.person_id || mailIngesteld === false}
                            title={
                              ingediend
                                ? 'Deze persoon heeft de voorkeuren al ingediend.'
                                : mailIngesteld === false
                                  ? GEEN_MAIL
                                  : 'Stuurt een herinnering met een persoonlijke link.'
                            }
                            className="text-xs px-2 py-1 rounded bg-blue-600 text-white hover:bg-blue-700 disabled:bg-neutral-300 disabled:text-neutral-600 transition-colors whitespace-nowrap"
                          >
                            {submittingFor === person.person_id ? 'Bezig...' : 'Herinnering sturen'}
                          </button>
                          {verstuurd && <p className="mt-1 text-xs text-green-700">Verstuurd ✓</p>}
                          {Boolean(person.geen_uitnodiging) && !verstuurd && (
                            <p className="mt-1 text-xs text-amber-900 max-w-[14rem] mx-auto" data-testid="geen-uitnodiging">
                              Heeft geen uitnodiging gehad. In de herinnering staat de persoonlijke link.
                            </p>
                          )}
                          {person.laatste_herinnering_op && (
                            <p className="mt-1 text-xs text-neutral-600 whitespace-nowrap">
                              Laatst herinnerd: {herinnerdOpTekst(person.laatste_herinnering_op)}
                            </p>
                          )}
                        </>
                      );
                    })()}
                    {actionError?.personId === person.person_id && (
                      <div className="mt-2 p-2 rounded border border-red-200 bg-red-50 text-left flex items-start gap-2 max-w-xs mx-auto">
                        <p className="text-xs text-red-800">{actionError.message}</p>
                        <button
                          onClick={() => setActionError(null)}
                          className="shrink-0 px-2 py-0.5 rounded border border-red-300 bg-white text-red-700 text-xs font-medium hover:bg-red-100"
                        >
                          Sluiten
                        </button>
                      </div>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {dashboard.status === 'OPEN' && (() => {
          const open = progress.filter((p) => p.submission_status !== 'BEVESTIGD');
          const recent = open.filter((p) => isRecentHerinnerd(p.laatste_herinnering_op)).length;
          const anderen = open.length - recent;
          const aantal = `${open.length} ${open.length === 1 ? 'persoon' : 'personen'}`;
          return (
            <div className="mt-4 border-t pt-4">
              {remindAll.stage === 'confirm' ? (
                <div className="flex flex-wrap items-center gap-3">
                  <p className="text-sm text-neutral-800">
                    {aantal} {open.length === 1 ? 'krijgt' : 'krijgen'} een herinnering met een persoonlijke link.
                    {recent > 0 &&
                      (recent === open.length
                        ? ` ${open.length === 1 ? 'Die kreeg' : 'Zij kregen allemaal'} de afgelopen 24 uur al een herinnering.`
                        : ` ${recent} van hen ${recent === 1 ? 'kreeg' : 'kregen'} de afgelopen 24 uur al een herinnering.`)}
                  </p>
                  {recent > 0 && anderen > 0 && (
                    <button
                      onClick={() => handleRemindAll(false)}
                      className="px-4 py-2 rounded font-medium bg-blue-600 text-white hover:bg-blue-700 transition-colors"
                    >
                      Alleen de {anderen === 1 ? 'andere' : `andere ${anderen}`}
                    </button>
                  )}
                  <button
                    onClick={() => handleRemindAll(true)}
                    className={`px-4 py-2 rounded font-medium transition-colors ${
                      recent > 0 && anderen > 0
                        ? 'bg-neutral-200 text-neutral-900 hover:bg-neutral-300'
                        : 'bg-blue-600 text-white hover:bg-blue-700'
                    }`}
                  >
                    {recent > 0 ? `Iedereen (${open.length})` : 'Versturen'}
                  </button>
                  <button
                    onClick={() => setRemindAll({ stage: 'idle' })}
                    className="px-4 py-2 rounded font-medium bg-neutral-200 text-neutral-900 hover:bg-neutral-300 transition-colors"
                  >
                    Annuleren
                  </button>
                </div>
              ) : (
                <button
                  onClick={() => setRemindAll({ stage: 'confirm' })}
                  disabled={open.length === 0 || remindAll.stage === 'sending' || mailIngesteld === false}
                  className="px-4 py-2 rounded font-medium bg-blue-600 text-white hover:bg-blue-700 disabled:bg-neutral-300 disabled:text-neutral-600 transition-colors"
                >
                  {remindAll.stage === 'sending'
                    ? 'Bezig met versturen...'
                    : open.length === 0
                      ? 'Iedereen heeft ingediend'
                      : `📧 Herinnering sturen aan iedereen die nog niet heeft ingediend (${open.length})`}
                </button>
              )}
              {remindAll.stage === 'done' && (
                <p className={`mt-2 text-sm ${remindAll.ok ? 'text-green-700' : 'text-red-700'}`} role="status">
                  {remindAll.message}
                </p>
              )}
              {mailIngesteld === false && open.length > 0 && (
                <p className="mt-2 text-sm text-amber-900" data-testid="mail-nog-niet">
                  {GEEN_MAIL}
                </p>
              )}
            </div>
          );
        })()}
      </Section>

      {/* Always shown, regardless of period status - unlike the ruleset,
          pool membership was never actually period-scoped server-side.
          getEligiblePeopleForSlot (lib/rosterGaps.ts) only checks whether
          someone's geldig_vanaf/geldig_tot overlaps this period's dates,
          nothing about the period's own status - so adding someone here
          after publication (a fellow starting partway through the year,
          say) makes them show up in the manual-assign dropdown right away,
          exactly when a planner needs to hand-schedule them into the rest
          of an already-published roster. Hiding this for GEPUBLICEERD
          (as an earlier version of this section did, reasoning from the
          ruleset being frozen - a real but unrelated restriction) would
          have blocked exactly that. Links to the standalone pool-wide
          staff page (not the setup wizard's "Personeel" step) - that step
          only exists to walk through when opening a new period, and
          dropping a planner into it mid-tab for an already-open period
          made it look like part of a multi-step flow they still needed to
          click through, rather than a direct edit. */}
      <Section sleutel="personeelbeheren">
        {/* Text and button stacked, not side-by-side - this paragraph is
            long enough to wrap at normal card widths, and a wrapped
            justify-between row drops the button onto its own line flush
            LEFT (nothing left to space it against there), not right. A
            dedicated justify-end row underneath keeps it at the right
            regardless of how many lines the text takes. */}
        <p className="text-sm text-neutral-600 mb-3">
          Voeg hier personeel toe of verwijder ze. Per persoon pas je hier ook de geldigheidsperiode
          aan. De deelnamefactor volgt uit de deeltijddagen die de medewerker zelf opgeeft. Dit werkt op elk moment, ook in een al gepubliceerd rooster. Dat is
          handig als iemand halverwege start: voeg diegene hier toe met de juiste
          geldig-vanaf-datum. Die persoon verschijnt dan meteen in de keuzelijst bij het handmatig
          toewijzen van diensten in deze periode.
        </p>
        <div className="flex justify-end">
          <Link
            href={`/planner/pool/${dashboard.pool_id}/staff?periode=${periodId}`}
            className="px-4 py-2 rounded font-medium bg-neutral-200 text-neutral-900 hover:bg-neutral-300 transition-colors"
          >
            👥 Personeel beheren
          </Link>
        </div>
      </Section>

      <Section sleutel="versturen">
        <div className="flex gap-3 flex-wrap">
          <button
            onClick={() => {
              setExportInitialType(null);
              setExportDialogOpen(true);
            }}
            id="knop-uitnodigingen"
            className="px-4 py-2 rounded font-medium bg-green-700 text-white hover:bg-green-800 transition-colors"
          >
            📧 Uitnodigingen en herinneringen
          </button>
          {/* Herinneren heeft alleen zin zolang de periode nog open staat
              voor indiening - zelfde voorwaarde als "Periode sluiten" op de
              periodepagina zelf. */}
          {dashboard.status === 'OPEN' && (
            <button
              onClick={() => {
                setExportInitialType('reminders');
                setExportDialogOpen(true);
              }}
              id="knop-herinneringen"
              disabled={mailIngesteld === false}
              title={mailIngesteld === false ? GEEN_MAIL : undefined}
              className="px-4 py-2 rounded font-medium bg-neutral-200 text-neutral-900 hover:bg-neutral-300 disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
            >
              📧 Deadlineherinnering versturen
            </button>
          )}
          {/* 2.10.0: "Definitief maken" mails it already; this sends it again, to the roosterbureau alone. */}
          {dashboard.status === 'GEPUBLICEERD' && dashboard.definitief_op && (
            <RoosterbureauVersturen periodId={periodId} controleZin={mailControleZin(verzendlijstAan, meldtTerug)} />
          )}
        </div>
        {/* The beheerder too while the mail does not work: the panel below points here (2.102.0). */}
        {(!beheerder || mailIngesteld === false) && (
          <div className="mt-4">
            <MailStatus refreshKey={`${mailSettingsKey}|${exportDialogOpen}`} />
          </div>
        )}
        <div className="mt-4 empty:hidden">
          <Verzendingen periodId={periodId} refreshKey={`${dashboard.status}|${dashboard.definitief_op}|${exportDialogOpen}|${roosterMailBezig}`} />
        </div>
        <div className="mt-4">
          {/* Reloaded after a new deadline, a submission or closing the
              export dialog (a reminder sent by hand moves people out of
              the next automatic one). */}
          <AutoReminderPanel
            periodId={periodId}
            refreshKey={`${dashboard.deadline}|${dashboard.status}|${dashboard.submission_stats.confirmed}|${dashboard.submission_stats.in_progress}|${exportDialogOpen}|${mailSettingsKey}`}
          />
        </div>
      </Section>

      <Section sleutel="downloads">
        <div className="flex gap-3 flex-wrap">
          <a
            href={withBasePath(`/api/exports/status-report/${periodId}`)}
            className="px-4 py-2 rounded font-medium bg-neutral-200 text-neutral-900 hover:bg-neutral-300 transition-colors"
          >
            📋 Statusrapport downloaden
          </a>
          <a
            href={withBasePath(`/api/exports/preferences/${periodId}`)}
            className="px-4 py-2 rounded font-medium bg-neutral-200 text-neutral-900 hover:bg-neutral-300 transition-colors"
          >
            🗓️ Voorkeurenoverzicht downloaden (Excel)
          </a>
          <PreferencesImportButton periodId={periodId} periodStatus={dashboard.status} onImported={loadData} />
          {/* Only meaningful once there's something in it - bewaar dit
              bestand ergens veilig: het is de aanbevolen manier om een
              toekomstige periode's "Eerdere toewijzingen" in te vullen als
              deze periode dan zelf niet meer opvraagbaar is (zie de
              uitleg bij dat kopje). */}
          {dashboard.assignment_count > 0 && (
            <a
              href={withBasePath(`/api/exports/assignments/${periodId}`)}
              className="px-4 py-2 rounded font-medium bg-neutral-200 text-neutral-900 hover:bg-neutral-300 transition-colors"
            >
              📅 Rooster downloaden (Excel)
            </a>
          )}
          {/* Also in the dialog behind "Uitnodigingen en herinneringen", where nobody looked for it (audit 1.2.2). */}
          <a
            href={withBasePath(`/api/exports/audit-trail/${periodId}`)}
            className="px-4 py-2 rounded font-medium bg-neutral-200 text-neutral-900 hover:bg-neutral-300 transition-colors"
          >
            📄 Wijzigingsgeschiedenis downloaden (Excel)
          </a>
        </div>
      </Section>

      {/* The beheerder only: the personal links of this period and revoking one (lib/toegangslinks.ts). */}
      {onderdelen.links.zichtbaar && (
        <Section sleutel="links">
          <ToegangslinksBeheer periodId={periodId} />
        </Section>
      )}

      {/* Only meaningful once there's an actual roster to rebalance -
          suggestions need existing assignments to move around. Also hidden
          once RebalanceSuggestions has confirmed there's nothing to show
          (suggestionCount === 0) - a permanently-visible empty-state card
          was exactly the kind of clutter this reorganization removes
          elsewhere; suggestionCount stays null (so this stays visible)
          while that hasn't been confirmed yet, including on a load error. */}
      {onderdelen.voorstellen.zichtbaar && (
        <Section
          sleutel="voorstellen"
          keepMounted
        >
          {undoBanner('HERVERDELING')}
          <RebalanceSuggestions
            periodId={periodId}
            isPublished={dashboard.status === 'GEPUBLICEERD'}
            onApplied={loadData}
            onCountChange={setSuggestionCount}
          />
        </Section>
      )}

      {/* Dienstrooster - visible from OPEN onward (not just after the
          solver has run) so a planner can pre-fill strong preferences by
          hand before generating; CONCEPT stays excluded since no
          shift_slot rows exist yet at that point. */}
      {onderdelen.rooster.zichtbaar && (
        <Section sleutel="rooster">
          {undoBanner('ROOSTER')}
          {/* overflow-x-auto on its own is enough here (unlike the old
              header-row version of this button group) - this is a plain
              block-level div now, not a flex sibling fighting a title for
              space, so it doesn't need the min-w-0 workaround too. Still
              needed at all: the four buttons together are wider
              than a 375px screen's content width once this section's own
              padding is subtracted. */}
          <div className="overflow-x-auto mb-4">
          <div className="inline-flex rounded overflow-hidden border border-neutral-300">
            <button
              id="rooster-weergaven"
              onClick={() => setAssignmentsView('list')}
              className={`px-3 py-1 text-sm font-medium transition-colors ${
                assignmentsView === 'list'
                  ? 'bg-blue-600 text-white'
                  : 'bg-white text-neutral-700 hover:bg-neutral-100'
              }`}
            >
              📋 Lijst
            </button>
            <button
              onClick={() => setAssignmentsView('calendar')}
              className={`px-3 py-1 text-sm font-medium transition-colors border-l border-neutral-300 ${
                assignmentsView === 'calendar'
                  ? 'bg-blue-600 text-white'
                  : 'bg-white text-neutral-700 hover:bg-neutral-100'
              }`}
            >
              📅 Kalender
            </button>
            <button
              onClick={() => setAssignmentsView('dienstdoende')}
              className={`px-3 py-1 text-sm font-medium transition-colors border-l border-neutral-300 ${
                assignmentsView === 'dienstdoende'
                  ? 'bg-blue-600 text-white'
                  : 'bg-white text-neutral-700 hover:bg-neutral-100'
              }`}
            >
              🧑‍⚕️ Dienstdoende
            </button>
            <button
              onClick={() => setAssignmentsView('ruilverzoeken')}
              className={`px-3 py-1 text-sm font-medium transition-colors border-l border-neutral-300 ${
                assignmentsView === 'ruilverzoeken'
                  ? 'bg-blue-600 text-white'
                  : 'bg-white text-neutral-700 hover:bg-neutral-100'
              }`}
            >
              🔁 Ruilverzoeken
            </button>
            {/* 2.30.0: only once a roster is or was definitief, the only one that has agreements (lib/overname.ts). */}
            {(dashboard.definitief_op || dashboard.overnames > 0) && (
              <button
                onClick={() => setAssignmentsView('overgenomen')}
                className={`px-3 py-1 text-sm font-medium transition-colors border-l border-neutral-300 ${
                  assignmentsView === 'overgenomen'
                    ? 'bg-blue-600 text-white'
                    : 'bg-white text-neutral-700 hover:bg-neutral-100'
                }`}
              >
                🤝 Overgenomen
              </button>
            )}
          </div>
          </div>

          {assignmentsView === 'list' ? (
            <AssignmentGrid
              key={assignmentsRefreshKey}
              periodId={periodId}
              periodStatus={dashboard.status}
              vernieuwen={rijenVernieuwen}
              onChanged={() => {
                // A reassign/remove here can open (or close) a gap - the
                // "Rooster vooraf invullen" section's count has no other way
                // to find out. loadData(false) also refreshes this
                // dashboard's own imbalance/staff-status numbers, which a
                // reassign can change too - false because AssignmentGrid
                // already reloaded its own rows before calling this, so
                // remounting it here on top of that would throw that away
                // and fetch it all over again for nothing.
                loadData(false);
                setFillGapsRefreshKey((k) => k + 1);
              }}
            />
          ) : assignmentsView === 'calendar' ? (
            <AssignmentCalendar
              key={assignmentsRefreshKey}
              periodId={periodId}
              periodStatus={dashboard.status}
              vernieuwen={rijenVernieuwen}
              onChanged={() => {
                // Same reasoning as AssignmentGrid's onChanged above - a
                // right-click assign/reassign/remove here can open or close
                // a gap the "Rooster vooraf invullen" count needs to know
                // about, and can change this dashboard's own
                // imbalance/staff numbers. false because AssignmentCalendar
                // already reloaded its own slots before calling this.
                loadData(false);
                setFillGapsRefreshKey((k) => k + 1);
              }}
            />
          ) : assignmentsView === 'dienstdoende' ? (
            <StaffingOverview key={`${assignmentsRefreshKey}-${rijenVernieuwen}`} periodId={periodId} />
          ) : assignmentsView === 'overgenomen' ? (
            <OvernameLijst key={`${assignmentsRefreshKey}-${rijenVernieuwen}`} periodId={periodId} onGewijzigd={() => loadData(false)} />
          ) : (
            <SwapRequestsOverview key={`${assignmentsRefreshKey}-${rijenVernieuwen}`} periodId={periodId} />
          )}
        </Section>
      )}
      </OnderdelenMenu>
      </IndelingContext.Provider>

      {/* Roster Generation Dialog */}
      <RosterGenerationDialog
        periodId={periodId}
        isOpen={rosterDialogOpen}
        onClose={() => setRosterDialogOpen(false)}
        onSuccess={() => {
          // Deliberately does NOT close the dialog - it switches to its own
          // result view (assignments created, solver status, cost) that the
          // planner needs to actually see; closing here immediately would
          // hide that report until they reopened the dialog. The dialog's
          // own "Sluiten" button is how they dismiss it once they've seen it.
          loadData();
          onPeriodChanged?.();
          setFillGapsRefreshKey((k) => k + 1);
        }}
      />

      {/* Publication Dialog */}
      <RosterPublicationDialog
        periodId={periodId}
        isOpen={publicationDialogOpen}
        onClose={() => setPublicationDialogOpen(false)}
        stap={publicationStap}
        onSuccess={() => {
          // The dialog stays open on its own outcome (who got a mail).
          loadData();
          onPeriodChanged?.();
        }}
      />

      {/* Export Dialog */}
      <MailSettingsDialog
        isOpen={beheerder && mailSettingsOpen}
        onClose={() => setMailSettingsOpen(false)}
        onChanged={() => setMailSettingsKey((k) => k + 1)}
      />
      <ExportDialog
        periodId={periodId}
        periodName={dashboard.period_name}
        deadline={dashboard.deadline}
        periodStatus={dashboard.status}
        isOpen={exportDialogOpen}
        onClose={() => setExportDialogOpen(false)}
        onDeadlineChanged={() => {
          loadData();
          onPeriodChanged?.();
        }}
        initialType={exportInitialType}
      />

      {/* Unpublish confirmation - the one way back out of GEPUBLICEERD.
          Assignments and already-sent notifications stay; every pool
          member gets told the publication was withdrawn. */}
      {showUnpublishConfirm && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Publicatie intrekken"
          onClick={dismissUnpublishBackdrop}
          className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-50 p-4"
        >
          <div className="bg-white rounded-lg shadow-xl max-w-md w-full p-6">
            <h2 className="text-xl font-bold mb-2 text-red-700">Publicatie intrekken?</h2>
            <p className="text-sm text-neutral-700 mb-2">
              Het rooster voor &quot;{dashboard.period_name}&quot; gaat terug naar de status
              &quot;Gegenereerd&quot;. De toewijzingen blijven staan. Je kunt ze aanpassen en het
              rooster later opnieuw publiceren.
            </p>
            <p className="text-sm text-neutral-700 mb-4" data-testid="intrekken-mail">
              {dashboard.rooster_gemaild
                ? 'Iedereen die de mail met het rooster kreeg, krijgt een mail dat het is ingetrokken. In de app komt ook een melding.'
                : 'Er ging geen mail met het rooster rond, dus de deelnemers krijgen nu ook geen mail. Wie het rooster kon zien, krijgt in de app een melding. Die zien ze pas als ze hun link openen.'}
              {dashboard.roosterbureau_heeft_rooster === true && ' Het roosterbureau heeft dit rooster en krijgt ook een mail.'}
              {dashboard.roosterbureau_heeft_rooster === false &&
                ' De app weet niet of het roosterbureau dit rooster heeft en stuurt het geen mail. Heeft het roosterbureau het rooster wel, laat het dan zelf weten.'}
            </p>
            {unpublishError && (
              <div className="bg-red-50 border border-red-200 rounded p-3 mb-4">
                <p className="text-sm text-red-800">{unpublishError}</p>
              </div>
            )}
            <div className="flex gap-3">
              <button
                onClick={() => setShowUnpublishConfirm(false)}
                disabled={unpublishing}
                className="flex-1 py-2 px-4 rounded font-medium bg-neutral-200 text-neutral-900 hover:bg-neutral-300 transition-colors disabled:opacity-50"
              >
                Annuleren
              </button>
              <button
                onClick={handleUnpublish}
                disabled={unpublishing}
                className="flex-1 py-2 px-4 rounded font-medium bg-red-700 text-white hover:bg-red-800 transition-colors disabled:opacity-50"
              >
                {unpublishing ? 'Bezig...' : 'Ja, publicatie intrekken'}
              </button>
            </div>
          </div>
        </div>
      )}

      {showUnappliedDraftWarning && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Niet-toegepaste toewijzingen"
          onClick={dismissUnappliedDraftBackdrop}
          className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-50 p-4"
        >
          <div className="bg-white rounded-lg shadow-xl max-w-md w-full p-6">
            <h2 className="text-xl font-bold mb-2 text-amber-800">⚠️ Niet-toegepaste toewijzingen</h2>
            <p className="text-sm text-neutral-700 mb-4">
              Bij &quot;{voorafNaam(dashboard.status)}&quot; staan nog keuzes klaar die niet zijn toegepast.
              De solver ziet deze pas zodra je op &quot;Alle toewijzingen toepassen&quot; hebt geklikt.
              Ga je nu verder met genereren, dan worden deze keuzes genegeerd.
            </p>
            <div className="flex gap-3">
              <Link
                href={`/planner/period/${periodId}/fill-gaps`}
                className="flex-1 py-2 px-4 rounded font-medium bg-amber-700 text-white hover:bg-amber-800 transition-colors text-center"
              >
                📝 Ga naar {voorafNaam(dashboard.status)}
              </Link>
              <button
                onClick={() => {
                  setShowUnappliedDraftWarning(false);
                  setRosterDialogOpen(true);
                }}
                className="flex-1 py-2 px-4 rounded font-medium bg-neutral-200 text-neutral-900 hover:bg-neutral-300 transition-colors"
              >
                Toch doorgaan
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
    </>
  );
}
