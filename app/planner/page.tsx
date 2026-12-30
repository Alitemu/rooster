/**
 * Planner Landing Page
 *
 * Lists existing periods and lets a planner create a new one.
 *
 * 2.13.0 (step 3 of the planner's six points): the periods per dienst, each with its staff and per
 * period its next step in a few words (lib/periodeKortStap.ts, the AIOS's lib/aiosKortStap.ts); the
 * account and the beheerder's settings behind one button (GebruikersMenu), so the row on top holds
 * only what is about the periods.
 */

'use client';

import { useState, useEffect, useRef } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { useBodyScrollLock } from '@/lib/useBodyScrollLock';
import { useDialogDismiss } from '@/lib/useDialogDismiss';
import { ChangePasswordDialog } from '@/components/ChangePasswordDialog';
import { MailSettingsDialog } from '@/components/MailSettingsDialog';
import { BackupDialog } from '@/components/BackupDialog';
import { backupWaarschuwing } from '@/lib/dbBackupWaarschuwing';
import { withBasePath, withoutBasePath } from '@/lib/basePath';
import { PERIODE_NAAM_MAX_LENGTH } from '@/lib/vrijeTekst';
import {
  aiosPreferenceDeadline,
  aiosQuarterName,
  aiosQuartersToOffer,
  aiosQuarterWeeks,
  type AiosQuarter,
} from '@/lib/aiosQuarter';
import { foutTekst } from '@/lib/foutTekst';
import { localIsoDate, localIsoMinute } from '@/lib/localDate';
import { DatumTijdVeld, DatumVeld, DatumTekst } from '@/components/DatumVeld';
import { GebruikersMenu } from '@/components/GebruikersMenu';
import { periodeKortStap } from '@/lib/periodeKortStap';
import { aiosKortStap } from '@/lib/aiosKortStap';
import { gatenDoorNieuwePeriode, gatenTussenPerioden, type Gat } from '@/lib/periodeGaten';

interface Period {
  id: string;
  naam: string;
  start_datum: string;
  eind_datum: string;
  deadline: string;
  status: string;
  pool_id: string;
  pool_type?: string;
  definitief_op?: string | null;
  /** Whether the invitations went out (the AIOS's from its own table): for the next step. */
  uitgenodigd_op?: string | null;
  /** The empty diensten of a published roster (2.27.0): for the next step. */
  lege_diensten?: number;
  /** On the name of somebody who does not take part that day (2.103.0). */
  diensten_na_vertrek?: number;
  // The period whose invitations went out last (lib/activePeriod.ts).
  actief?: boolean;
}

interface Pool {
  id: string;
  naam: string;
  type: string;
  member_count: number;
  /** False: the codenamen of its dienst still have to become names (2.102.0). */
  met_namen: boolean;
  /** False: what goes to the roosterbureau has no address yet (2.103.0). */
  roosterbureau_bekend: boolean;
}

interface TrashedPeriod {
  id: string;
  naam: string;
  start_datum: string;
  eind_datum: string;
  status: string;
  pool_id: string;
  verwijderd_op: string;
  dagen_resterend: number;
}

const statusLabels: Record<string, string> = {
  CONCEPT: '⚙️ Concept',
  OPEN: '📖 Open',
  GESLOTEN: '🔒 Gesloten',
  GEGENEREERD: '🤖 Gegenereerd',
  GEPUBLICEERD: '✅ Definitief',
};

/** A published roster is voorlopig until the planner makes it definitief. */
function statusLabel(p: { status: string; definitief_op?: string | null }): string {
  if (p.status === 'GEPUBLICEERD' && !p.definitief_op) return '📝 Voorlopig gepubliceerd';
  return statusLabels[p.status] || p.status;
}

/** The next step in a few words, each dienst in its own words (2.13.0). */
function kortStap(p: Period): string | null {
  const invoer = {
    status: p.status,
    deadline: p.deadline,
    uitgenodigd_op: p.uitgenodigd_op ?? null,
    definitief_op: p.definitief_op ?? null,
    lege_diensten: p.lege_diensten ?? 0,
    diensten_na_vertrek: p.diensten_na_vertrek ?? 0,
  };
  return p.pool_type === 'AIOS' ? aiosKortStap(invoer) : periodeKortStap(invoer);
}

/**
 * The periods per dienst (2.13.0): each pool with its own, in the order of the pools; a period whose pool
 * is not in the list (switched off) under "Overige periodes", so none goes missing.
 */
function perDienst(pools: Pool[], periods: Period[]): Array<{ pool: Pool | null; periodes: Period[] }> {
  const groepen: Array<{ pool: Pool | null; periodes: Period[] }> = pools.map((pool) => ({ pool, periodes: periods.filter((p) => p.pool_id === pool.id) }));
  const rest = periods.filter((p) => !pools.some((pool) => pool.id === p.pool_id));
  if (rest.length > 0) groepen.push({ pool: null, periodes: rest });
  return groepen;
}

/** "29-03-2027 tot en met 04-04-2027": the days of a gap (lib/periodeGaten.ts). */
function GatTekst({ gat }: { gat: Gat }) {
  return (
    <>
      <DatumTekst iso={gat.van} />
      {gat.tot !== gat.van && (
        <>
          {' '}
          tot en met <DatumTekst iso={gat.tot} />
        </>
      )}
    </>
  );
}

const datumLang = (datum: string) =>
  new Date(`${datum}T12:00:00`).toLocaleDateString('nl-NL', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });

/** The quarters a new AIOS period can be made for (lib/aiosQuarter.ts). */
const aiosKwartalen = () => aiosQuartersToOffer(localIsoDate());

/** The new-period form on an AIOS quarter: its name, dates and deadline. */
function aiosFormulier(poolId: string, q: AiosQuarter) {
  return {
    pool_id: poolId,
    naam: `AIOS ${aiosQuarterName(q)}`,
    start_datum: q.start_datum,
    eind_datum: q.eind_datum,
    deadline: aiosDeadline(q),
  };
}

/** The preferences deadline as datetime-local; empty when that moment has passed. */
function aiosDeadline(q: AiosQuarter): string {
  const datum = aiosPreferenceDeadline(q);
  // The deadline is a time on the ward's clock, whatever clock the browser has.
  return `${datum}T17:00` > localIsoMinute() ? `${datum}T17:00` : '';
}

// The stakes of deleting a period differ a lot by status - a CONCEPT
// period nobody has seen yet is low-risk, but deleting an OPEN or
// published one throws away real participant data (submitted preferences,
// or a roster people have already viewed).
function deleteWarningText(status: string): string {
  if (status === 'GEPUBLICEERD') {
    return 'Dit rooster is al gepubliceerd en deelnemers hebben het al kunnen bekijken. Zij verliezen direct toegang tot hun rooster in deze periode.';
  }
  if (status === 'CONCEPT') {
    return 'Deze periode staat nog op concept en is nog niet zichtbaar voor deelnemers.';
  }
  return 'Deelnemers hebben deze periode al kunnen zien en mogelijk al voorkeuren ingevoerd. Die gegevens verdwijnen mee.';
}

export default function PlannerHomePage() {
  const router = useRouter();
  const [periods, setPeriods] = useState<Period[]>([]);
  const [pools, setPools] = useState<Pool[]>([]);
  const [loading, setLoading] = useState(true);
  const [showCreate, setShowCreate] = useState(false);
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Separate from `error` (which is scoped to the create-form panel and
  // invisible when that panel is closed) - a failed loadData() needs to be
  // visible on the main page itself, not silently leave the periods list empty.
  const [loadError, setLoadError] = useState<string | null>(null);

  const [form, setForm] = useState({
    naam: '',
    pool_id: '',
    start_datum: '',
    eind_datum: '',
    deadline: '',
  });

  const isAiosPool = (poolId: string) => pools.find((p) => p.id === poolId)?.type === 'AIOS';
  const aiosGekozen = isAiosPool(form.pool_id);
  const kwartalen = aiosKwartalen();
  // A name the planner typed stays (2.1.0, R2-10): choosing the quarter put "AIOS 2027 Q2" over "AIOS 2027-2"
  // without a word. Only an empty name or the one a quarter filled in is replaced.
  const kiesKwartaal = (q: AiosQuarter) =>
    setForm((f) => {
      const nieuw = aiosFormulier(f.pool_id, q);
      const ingevuld = f.naam.trim() === '' || kwartalen.some((k) => f.naam === aiosFormulier(f.pool_id, k).naam);
      return ingevuld ? nieuw : { ...nieuw, naam: f.naam };
    });
  const gekozenKwartaal = kwartalen.find((q) => q.start_datum === form.start_datum && q.eind_datum === form.eind_datum);
  // The days the new period would leave to no period at all (2.27.0): said before it is made.
  const nieuweGaten = gatenDoorNieuwePeriode(form, periods.filter((p) => p.pool_id === form.pool_id), localIsoDate(), !aiosGekozen);

  const [deletingPeriod, setDeletingPeriod] = useState<Period | null>(null);
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  // Renaming happens in the table row itself.
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState('');
  const [renameBusy, setRenameBusy] = useState(false);
  const [renameError, setRenameError] = useState<string | null>(null);
  const renameInput = useRef<HTMLInputElement>(null);

  const [showTrash, setShowTrash] = useState(false);
  const [showChangePassword, setShowChangePassword] = useState(false);
  // Only an ADMIN sees "Accounts beheren" (the API checks it too).
  const [isAdmin, setIsAdmin] = useState(false);
  const [showMailSettings, setShowMailSettings] = useState(false);
  const [showBackup, setShowBackup] = useState(false);
  const [trash, setTrash] = useState<TrashedPeriod[]>([]);
  const [trashLoading, setTrashLoading] = useState(false);
  const [trashActionBusy, setTrashActionBusy] = useState<string | null>(null);
  const [restoreError, setRestoreError] = useState<string | null>(null);
  const [purgingPeriod, setPurgingPeriod] = useState<TrashedPeriod | null>(null);
  const [purgeError, setPurgeError] = useState<string | null>(null);

  useBodyScrollLock(!!deletingPeriod || !!purgingPeriod);
  // Mirrors each dialog's own Annuleren button disable condition below.
  const dismissDeleteBackdrop = useDialogDismiss(!!deletingPeriod, () => setDeletingPeriod(null), !deleteBusy);
  const dismissPurgeBackdrop = useDialogDismiss(
    !!purgingPeriod,
    () => setPurgingPeriod(null),
    !(purgingPeriod !== null && trashActionBusy === purgingPeriod.id)
  );

  const loadData = async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const [periodsRes, poolsRes, trashRes] = await Promise.all([
        fetch(withBasePath('/api/periods')),
        fetch(withBasePath('/api/planner/pools')),
        fetch(withBasePath('/api/periods/trash')),
      ]);

      // middleware.ts only checks that a session cookie is present, not
      // that it's still valid (Edge Runtime can't verify the HMAC) - an
      // expired or revoked session reaches this page and gets 401s here
      // instead. Without this check, periodsData.data etc. end up
      // undefined and the planner sees a misleading "no periods yet"
      // empty state instead of being sent back to log in.
      if (periodsRes.status === 401 || poolsRes.status === 401 || trashRes.status === 401) {
        router.push(`/planner/login?redirect=${encodeURIComponent(withoutBasePath(window.location.pathname))}`);
        return;
      }

      if (!periodsRes.ok || !poolsRes.ok || !trashRes.ok) {
        throw new Error('Laden van periodes mislukt');
      }

      const periodsData = await periodsRes.json();
      const poolsData = await poolsRes.json();
      const trashData = await trashRes.json();
      setPeriods(periodsData.data || []);
      setPools(poolsData.data || []);
      setTrash(trashData.data || []);
      if (poolsData.data?.length && !form.pool_id) {
        const eerste: Pool = poolsData.data[0];
        // The AIOS planner's only pool is the AIOS's: start on its next
        // quarter, as choosing it in the list does.
        setForm((f) => (eerste.type === 'AIOS' ? aiosFormulier(eerste.id, aiosKwartalen()[0]) : { ...f, pool_id: eerste.id }));
      }
    } catch {
      setLoadError('Laden van periodes mislukt');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadData();
    fetch(withBasePath('/api/auth/me'))
      .then((res) => res.json())
      .then((data) => setIsAdmin(data?.data?.role === 'ADMIN'))
      .catch(() => {});
  }, []);

  // The beheerder sees here when no backup goes out, not only inside the Back-up dialog (lib/dbBackupWaarschuwing.ts).
  const [backupMelding, setBackupMelding] = useState<string | null>(null);
  const laadBackupStand = () =>
    fetch(withBasePath('/api/admin/back-up'))
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => setBackupMelding(data?.success ? backupWaarschuwing(data.data, new Date()) : null))
      .catch(() => {});
  useEffect(() => {
    if (isAdmin) laadBackupStand();
  }, [isAdmin]);

  const loadTrash = async () => {
    setTrashLoading(true);
    try {
      const res = await fetch(withBasePath('/api/periods/trash'));
      const data = await res.json();
      setTrash(data.data || []);
    } catch {
      // Leave the previous list in place on a failed refresh
    } finally {
      setTrashLoading(false);
    }
  };

  const handleDeleteClick = (period: Period) => {
    setDeleteError(null);
    setDeletingPeriod(period);
  };

  const handleConfirmDelete = async () => {
    if (!deletingPeriod) return;
    setDeleteBusy(true);
    setDeleteError(null);
    try {
      const res = await fetch(withBasePath(`/api/periods/${deletingPeriod.id}`), { method: 'DELETE' });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error?.message || 'Verwijderen mislukt');

      setPeriods((prev) => prev.filter((p) => p.id !== deletingPeriod.id));
      setDeletingPeriod(null);
      loadTrash();
    } catch (err) {
      setDeleteError(foutTekst(err, 'Verwijderen mislukt'));
    } finally {
      setDeleteBusy(false);
    }
  };

  const startRename = (period: Period) => {
    setRenameError(null);
    setRenameValue(period.naam);
    setRenamingId(period.id);
  };

  const handleRename = async () => {
    if (!renamingId) return;
    setRenameBusy(true);
    setRenameError(null);
    try {
      const res = await fetch(withBasePath(`/api/periods/${renamingId}`), {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ naam: renameValue }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error?.message || 'Naam wijzigen mislukt');
      setPeriods((prev) => prev.map((p) => (p.id === renamingId ? { ...p, naam: data.data.naam } : p)));
      setRenamingId(null);
    } catch (err) {
      setRenameError(foutTekst(err, 'Naam wijzigen mislukt'));
    } finally {
      setRenameBusy(false);
      // Opslaan was disabled while saving, which drops the focus; back in
      // the field the planner can correct it or press Escape.
      setTimeout(() => renameInput.current?.focus(), 0);
    }
  };

  const handleRestore = async (id: string) => {
    setTrashActionBusy(id);
    setRestoreError(null);
    try {
      const res = await fetch(withBasePath(`/api/periods/${id}/restore`), { method: 'POST' });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error?.message || 'Herstellen mislukt');
      // loadData() already re-fetches /api/periods/trash itself - the
      // separate loadTrash() call here was a redundant extra fetch.
      await loadData();
    } catch (err) {
      // Leave it in the trash list - the planner can retry
      setRestoreError(foutTekst(err, 'Herstellen mislukt'));
    } finally {
      setTrashActionBusy(null);
    }
  };

  const handleConfirmPurge = async () => {
    if (!purgingPeriod) return;
    setTrashActionBusy(purgingPeriod.id);
    setPurgeError(null);
    try {
      const res = await fetch(withBasePath(`/api/periods/${purgingPeriod.id}/purge`), { method: 'POST' });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error?.message || 'Definitief verwijderen mislukt');

      setTrash((prev) => prev.filter((p) => p.id !== purgingPeriod.id));
      setPurgingPeriod(null);
    } catch (err) {
      setPurgeError(foutTekst(err, 'Definitief verwijderen mislukt'));
    } finally {
      setTrashActionBusy(null);
    }
  };

  const handleCreate = async () => {
    setError(null);

    if (!form.naam || !form.pool_id || !form.start_datum || !form.eind_datum || !form.deadline) {
      setError('Alle velden zijn verplicht');
      return;
    }

    setCreating(true);
    try {
      const res = await fetch(withBasePath('/api/planner/periods'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(form),
      });
      const data = await res.json();

      if (!res.ok) {
        throw new Error(data.error?.message || 'Aanmaken van periode mislukt');
      }

      // An AIOS period has no setup wizard (yet): its own page shows its diensten.
      router.push(aiosGekozen ? `/planner/period/${data.data.id}` : `/planner/setup/${data.data.id}`);
    } catch (err) {
      setError(foutTekst(err, 'Aanmaken van periode mislukt'));
      setCreating(false);
    }
  };

  const handleLogout = async () => {
    // Also when the request fails (no signal): the person still leaves this page, as on the participant pages.
    try {
      await fetch(withBasePath('/api/auth/logout'), { method: 'POST' });
    } finally {
      router.push('/');
    }
  };

  return (
    <div className="container-main py-8 space-y-6">
      {/* Wraps on a phone: the row never pushes the page wider than the screen. */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-3xl font-bold text-neutral-900">Periodes</h1>
        <div className="flex flex-wrap gap-3">
          <button
            onClick={() => {
              setShowTrash(!showTrash);
              if (!showTrash) loadTrash();
            }}
            className="btn-secondary"
          >
            🗑️ Prullenbak{trash.length > 0 ? ` (${trash.length})` : ''}
          </button>
          <button onClick={() => setShowCreate(!showCreate)} className="btn-primary">
            {showCreate ? 'Annuleren' : '+ Nieuwe periode'}
          </button>
          {/* The account and, for the beheerder, the app's settings (2.13.0: one button instead of five). */}
          <GebruikersMenu
            beheerder={isAdmin}
            onWachtwoord={() => setShowChangePassword(true)}
            onMailinstellingen={() => setShowMailSettings(true)}
            onBackup={() => setShowBackup(true)}
            onUitloggen={handleLogout}
          />
        </div>
      </div>

      {isAdmin && backupMelding && (
        <div role="alert" data-testid="backup-waarschuwing" className="rounded border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900 flex flex-wrap items-center justify-between gap-2">
          <p>
            <span className="font-semibold">Back-up: </span>
            {backupMelding}
          </p>
          <button type="button" onClick={() => setShowBackup(true)} className="btn-secondary">
            Back-up openen
          </button>
        </div>
      )}

      {/* 2.102.0: a dienst from before the names mails nothing until its planner confirmed who is who (lib/namen.ts zetOm). */}
      {[...new Set(pools.filter((p) => !p.met_namen).map((p) => p.type))].map((type) => (
        <div key={type} role="alert" data-testid="namen-waarschuwing" className="rounded border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900 flex flex-wrap items-center justify-between gap-2">
          <p>
            <span className="font-semibold">{type === 'AIOS' ? 'AIOS' : 'Achterwacht'}: </span>
            de codenamen moeten nog namen worden. Tot die tijd verstuurt de app voor deze dienst geen mails.
          </p>
          <Link href={`/planner/namen?dienst=${type === 'AIOS' ? 'AIOS' : 'ACHTERWACHT'}`} className="btn-secondary">
            Namen invullen
          </Link>
        </div>
      ))}
      {[...new Set(pools.filter((p) => p.met_namen && !p.roosterbureau_bekend).map((p) => p.type))].map((type) => (
        <div key={type} role="alert" data-testid="roosterbureau-waarschuwing" className="rounded border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900 flex flex-wrap items-center justify-between gap-2">
          <p>
            <span className="font-semibold">{type === 'AIOS' ? 'AIOS' : 'Achterwacht'}: </span>
            het e-mailadres van het roosterbureau ontbreekt. Het definitieve rooster en de ruilingen komen daar niet aan.
          </p>
          <Link href={`/planner/namen?dienst=${type === 'AIOS' ? 'AIOS' : 'ACHTERWACHT'}`} className="btn-secondary">
            Adres invullen
          </Link>
        </div>
      ))}

      {showCreate && (
        <div className="card card-padding space-y-4">
          <h2 className="text-lg font-semibold">Nieuwe periode aanmaken</h2>

          <div className="form-group">
            <label className="label">Naam periode</label>
            <input
              type="text"
              className="input w-full"
              value={form.naam}
              maxLength={PERIODE_NAAM_MAX_LENGTH}
              onChange={(e) => setForm({ ...form, naam: e.target.value })}
              placeholder="bijv. 2027-2"
            />
          </div>

          <div className="form-group">
            <label className="label">Pool</label>
            <select
              className="input w-full"
              value={form.pool_id}
              onChange={(e) => {
                const poolId = e.target.value;
                // An AIOS period is a quarter: picking the AIOS pool fills in
                // the next one; leaving it clears what that filled in.
                if (isAiosPool(poolId) && !aiosGekozen) {
                  setForm(aiosFormulier(poolId, kwartalen[0]));
                } else if (!isAiosPool(poolId) && aiosGekozen) {
                  setForm({ naam: '', pool_id: poolId, start_datum: '', eind_datum: '', deadline: '' });
                } else {
                  setForm({ ...form, pool_id: poolId });
                }
              }}
            >
              {pools.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.naam} ({p.member_count} leden)
                </option>
              ))}
            </select>
          </div>

          {aiosGekozen ? (
            <div className="form-group">
              <label className="label" htmlFor="aios-kwartaal">
                Kwartaal
              </label>
              <select
                id="aios-kwartaal"
                className="input w-full"
                value={gekozenKwartaal ? `${gekozenKwartaal.jaar}-${gekozenKwartaal.kwartaal}` : ''}
                onChange={(e) => {
                  const q = kwartalen.find((k) => `${k.jaar}-${k.kwartaal}` === e.target.value);
                  if (q) kiesKwartaal(q);
                }}
              >
                {!gekozenKwartaal && <option value="">Kies een kwartaal</option>}
                {kwartalen.map((q) => (
                  <option key={`${q.jaar}-${q.kwartaal}`} value={`${q.jaar}-${q.kwartaal}`}>
                    {aiosQuarterName(q)}
                  </option>
                ))}
              </select>
              {gekozenKwartaal && (
                <p className="mt-1 text-xs text-neutral-600">
                  {datumLang(gekozenKwartaal.start_datum)} t/m {datumLang(gekozenKwartaal.eind_datum)},{' '}
                  {aiosQuarterWeeks(gekozenKwartaal)} weken. Een periode van de AIOS loopt altijd van woensdag tot en
                  met dinsdag, zodat de blokken erin passen. De deadline staat op 8 weken voor de start.
                </p>
              )}
            </div>
          ) : (
            <div className="grid grid-cols-2 gap-4">
              <div className="form-group">
                <label className="label">Startdatum</label>
                <DatumVeld
                  aria-label="Startdatum"
                  className="input w-full"
                  value={form.start_datum}
                  onChange={(waarde) => setForm({ ...form, start_datum: waarde })}
                />
              </div>
              <div className="form-group">
                <label className="label">Einddatum</label>
                <DatumVeld
                  aria-label="Einddatum"
                  className="input w-full"
                  value={form.eind_datum}
                  onChange={(waarde) => setForm({ ...form, eind_datum: waarde })}
                />
              </div>
            </div>
          )}

          {nieuweGaten.length > 0 && (
            <div role="status" className="rounded border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900" data-testid="gat-nieuwe-periode">
              <p>Met deze datums blijven er dagen over die bij geen enkele periode horen. Voor die dagen wordt niemand ingedeeld:</p>
              <ul className="list-disc pl-5">
                {nieuweGaten.map((g) => (
                  <li key={g.van}>
                    <GatTekst gat={g} />
                  </li>
                ))}
              </ul>
            </div>
          )}

          <div className="form-group">
            <label className="label">Deadline voorkeuren</label>
            {/* Same value format as the wizard's deadline step (YYYY-MM-DDTHH:MM),
                so the wizard takes this value over instead of showing it empty. */}
            <DatumTijdVeld
              aria-label="Deadline voorkeuren"
              className="input w-full"
              value={form.deadline}
              onChange={(waarde) => setForm({ ...form, deadline: waarde })}
            />
          </div>

          {error && <p role="alert" className="text-sm text-red-600">{error}</p>}

          <button onClick={handleCreate} disabled={creating} className="btn-primary">
            {creating ? 'Bezig met aanmaken...' : 'Aanmaken en instellen'}
          </button>
        </div>
      )}

      {loadError && (
        <div className="card p-4 bg-red-50 border border-red-200 text-sm text-red-700">
          {loadError}
        </div>
      )}

      {loading ? (
        <div className="card p-8 text-center text-neutral-600">Periodes laden...</div>
      ) : pools.length === 0 && periods.length === 0 ? (
        !loadError && (
          <div className="card p-8 text-center text-neutral-600">
            Nog geen periodes. Maak er een aan om te beginnen.
          </div>
        )
      ) : (
        // Per dienst (2.13.0): its staff on top, under it its periods with their next step. The staff
        // stood in a card of its own above all periods until then.
        perDienst(pools, periods).map((groep) => (
          <section key={groep.pool?.id ?? 'overig'} className="card overflow-hidden" data-testid="periodes-per-dienst">
            <div className="px-4 py-3 bg-neutral-100 flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
              <div>
                <h2 className="text-lg font-semibold text-neutral-900">{groep.pool?.naam ?? 'Overige periodes'}</h2>
                {groep.pool && <p className="text-xs text-neutral-600">{groep.pool.member_count} leden</p>}
              </div>
              {/* Staff is its own thing, independent of any period: reached here without opening one. */}
              {groep.pool && (
                <Link href={`/planner/pool/${groep.pool.id}/staff`} className="text-sm text-blue-700 hover:text-blue-800 font-medium shrink-0">
                  👥 Personeel beheren →
                </Link>
              )}
            </div>
            {/* Days between two periods that belong to none (2.27.0): nothing else says so, and nobody is on duty then. */}
            {groep.pool &&
              gatenTussenPerioden(groep.periodes, localIsoDate(), groep.pool.type !== 'AIOS').map((g) => (
                <p key={g.van} role="status" className="px-4 py-3 text-sm text-amber-900 bg-amber-50 border-b border-amber-200" data-testid="gat-tussen-periodes">
                  <span className="font-semibold">Let op: </span>
                  {g.van === g.tot ? '' : 'De dagen van '}
                  <GatTekst gat={g} />{' '}
                  {g.van === g.tot
                    ? 'hoort bij geen enkele periode. Voor die dag wordt niemand ingedeeld.'
                    : 'horen bij geen enkele periode. Voor die dagen wordt niemand ingedeeld.'}
                </p>
              ))}
            {groep.periodes.length === 0 ? (
              <p className="px-4 py-4 text-sm text-neutral-600">Nog geen periodes. Maak er een aan om te beginnen.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full">
                  <thead className="border-b border-neutral-200">
                    <tr>
                      <th className="px-4 py-2 text-left text-sm font-medium">Naam</th>
                      <th className="px-4 py-2 text-left text-sm font-medium">Data</th>
                      <th className="px-4 py-2 text-left text-sm font-medium">Status</th>
                      <th className="px-4 py-2 text-left text-sm font-medium">Volgende stap</th>
                      <th className="relative px-4 py-2 text-left text-sm font-medium"><span className="sr-only">Acties</span></th>
                    </tr>
                  </thead>
                  <tbody className="divide-y">
                  {groep.periodes.map((p) => (
                    <tr key={p.id} className="hover:bg-neutral-50">
                      <td className="px-4 py-2 text-sm font-medium">
                        {renamingId === p.id ? (
                          <form
                            onSubmit={(e) => {
                              e.preventDefault();
                              handleRename();
                            }}
                            onKeyDown={(e) => {
                              if (e.key === 'Escape' && !renameBusy) setRenamingId(null);
                            }}
                            className="space-y-1"
                          >
                            <input
                              type="text"
                              ref={renameInput}
                              aria-label="Nieuwe naam periode"
                              className="input w-full min-w-[10rem]"
                              value={renameValue}
                              maxLength={PERIODE_NAAM_MAX_LENGTH}
                              autoFocus
                              onChange={(e) => setRenameValue(e.target.value)}
                            />
                            <div className="flex gap-3">
                              <button type="submit" disabled={renameBusy} className="text-blue-600 hover:text-blue-700 font-medium disabled:opacity-50">
                                {renameBusy ? 'Bezig...' : 'Opslaan'}
                              </button>
                              <button
                                type="button"
                                disabled={renameBusy}
                                onClick={() => setRenamingId(null)}
                                className="text-neutral-600 hover:text-neutral-800 font-medium disabled:opacity-50"
                              >
                                Annuleren
                              </button>
                            </div>
                            {renameError && <p className="text-xs font-normal text-red-600">{renameError}</p>}
                          </form>
                        ) : (
                          p.naam
                        )}
                      </td>
                      <td className="px-4 py-2 text-sm text-neutral-600 whitespace-nowrap">
                        <DatumTekst iso={p.start_datum} /> t/m <DatumTekst iso={p.eind_datum} />
                      </td>
                      <td className="px-4 py-2 text-sm">
                        {statusLabel(p)}
                        {p.actief && (
                          <span
                            className="ml-2 inline-block rounded border border-green-700 bg-green-50 px-1.5 py-0.5 text-xs font-semibold text-green-800"
                            title="De uitnodigingen voor deze periode zijn verstuurd. Een link aanvragen op de startpagina geeft de link naar deze periode."
                          >
                            Actief
                          </span>
                        )}
                      </td>
                      <td className="px-4 py-2 text-sm text-neutral-800" data-testid="volgende-stap">{kortStap(p)}</td>
                      <td className="px-4 py-2 text-sm">
                        <div className="flex items-center gap-4 whitespace-nowrap">
                          {p.pool_type === 'AIOS' ? (
                            // No setup wizard for the AIOS yet (lib/aiosPeriod.ts).
                            <Link href={`/planner/period/${p.id}`} className="text-blue-600 hover:text-blue-700 font-medium">
                              Bekijken →
                            </Link>
                          ) : (
                            <Link
                              href={p.status === 'CONCEPT' ? `/planner/setup/${p.id}` : `/planner/period/${p.id}`}
                              className="text-blue-600 hover:text-blue-700 font-medium"
                            >
                              {p.status === 'CONCEPT' ? 'Instellen vervolgen' : 'Openen'} →
                            </Link>
                          )}
                          <button
                            onClick={() => startRename(p)}
                            className="text-neutral-700 hover:text-neutral-900 font-medium"
                          >
                            Naam wijzigen
                          </button>
                          <button
                            onClick={() => handleDeleteClick(p)}
                            className="text-red-600 hover:text-red-700 font-medium"
                          >
                            Verwijderen
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        ))
      )}

      {showTrash && (
        <div className="card card-padding space-y-4">
          <div>
            <h2 className="text-lg font-semibold">Prullenbak</h2>
            <p className="text-sm text-neutral-600">
              Verwijderde periodes blijven 30 dagen lang herstelbaar voordat ze definitief
              verdwijnen.
            </p>
          </div>

          {restoreError && <p className="text-sm text-red-600">{restoreError}</p>}

          {trashLoading ? (
            <p className="text-sm text-neutral-600">Prullenbak laden...</p>
          ) : trash.length === 0 ? (
            <p className="text-sm text-neutral-600">De prullenbak is leeg.</p>
          ) : (
            <div className="divide-y">
              {trash.map((p) => (
                <div key={p.id} className="py-3 flex items-center justify-between gap-4">
                  <div>
                    <p className="text-sm font-medium">{p.naam}</p>
                    <p className="text-xs text-neutral-600">
                      <DatumTekst iso={p.start_datum} /> t/m <DatumTekst iso={p.eind_datum} /> · was {statusLabels[p.status] || p.status} ·{' '}
                      {p.dagen_resterend === 0
                        ? 'wordt binnenkort definitief verwijderd'
                        : `nog ${p.dagen_resterend} dag${p.dagen_resterend === 1 ? '' : 'en'} te herstellen`}
                    </p>
                  </div>
                  <div className="flex items-center gap-4 shrink-0">
                    <button
                      onClick={() => handleRestore(p.id)}
                      disabled={trashActionBusy === p.id}
                      className="text-blue-600 hover:text-blue-700 font-medium text-sm disabled:opacity-50"
                    >
                      Herstellen
                    </button>
                    <button
                      onClick={() => {
                        setPurgeError(null);
                        setPurgingPeriod(p);
                      }}
                      disabled={trashActionBusy === p.id}
                      className="text-red-600 hover:text-red-700 font-medium text-sm disabled:opacity-50"
                    >
                      Definitief verwijderen
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Delete confirmation */}
      {deletingPeriod && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Periode verwijderen"
          onClick={dismissDeleteBackdrop}
          className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-50 p-4"
        >
          <div className="card p-6 max-w-md w-full max-h-full overflow-y-auto">
            <h2 className="text-xl font-bold mb-2">Periode verwijderen?</h2>
            <p className="text-sm text-neutral-700 mb-3">
              &quot;{deletingPeriod.naam}&quot; wordt naar de prullenbak verplaatst.
            </p>
            <div className="bg-amber-50 border border-amber-200 rounded p-3 mb-4">
              <p className="text-sm text-amber-900">{deleteWarningText(deletingPeriod.status)}</p>
              <p className="text-sm text-amber-900 mt-2">
                Je kunt de periode nog 30 dagen lang terughalen via de prullenbak. Daarna wordt hij
                automatisch definitief verwijderd.
              </p>
            </div>

            {deleteError && <p className="text-sm text-red-600 mb-3">{deleteError}</p>}

            <div className="flex gap-3">
              <button
                onClick={() => setDeletingPeriod(null)}
                disabled={deleteBusy}
                className="flex-1 py-2 px-4 rounded font-medium bg-neutral-200 text-neutral-900 hover:bg-neutral-300 transition-colors disabled:opacity-50"
              >
                Annuleren
              </button>
              <button
                onClick={handleConfirmDelete}
                disabled={deleteBusy}
                className="flex-1 py-2 px-4 rounded font-medium bg-red-600 text-white hover:bg-red-700 transition-colors disabled:opacity-50"
              >
                {deleteBusy ? 'Bezig...' : 'Verwijderen'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Permanent purge confirmation - a second, stronger warning since this
          one is irreversible and skips the rest of the 30-day window. */}
      {purgingPeriod && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Periode definitief verwijderen"
          onClick={dismissPurgeBackdrop}
          className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-50 p-4"
        >
          <div className="card p-6 max-w-md w-full max-h-full overflow-y-auto">
            <h2 className="text-xl font-bold mb-2 text-red-700">Definitief verwijderen?</h2>
            <p className="text-sm text-neutral-700 mb-3">
              &quot;{purgingPeriod.naam}&quot; en alle bijbehorende gegevens (voorkeuren,
              toewijzingen, saldi) worden nu meteen en onherroepelijk verwijderd. Dit kan niet
              ongedaan gemaakt worden, ook niet via de prullenbak.
            </p>

            {purgeError && <p className="text-sm text-red-600 mb-3">{purgeError}</p>}

            <div className="flex gap-3">
              <button
                onClick={() => setPurgingPeriod(null)}
                disabled={trashActionBusy === purgingPeriod.id}
                className="flex-1 py-2 px-4 rounded font-medium bg-neutral-200 text-neutral-900 hover:bg-neutral-300 transition-colors disabled:opacity-50"
              >
                Annuleren
              </button>
              <button
                onClick={handleConfirmPurge}
                disabled={trashActionBusy === purgingPeriod.id}
                className="flex-1 py-2 px-4 rounded font-medium bg-red-700 text-white hover:bg-red-800 transition-colors disabled:opacity-50"
              >
                {trashActionBusy === purgingPeriod.id ? 'Bezig...' : 'Ja, definitief verwijderen'}
              </button>
            </div>
          </div>
        </div>
      )}

      <ChangePasswordDialog
        isOpen={showChangePassword}
        onClose={() => setShowChangePassword(false)}
      />
      <MailSettingsDialog isOpen={isAdmin && showMailSettings} onClose={() => setShowMailSettings(false)} />
      <BackupDialog
        isOpen={isAdmin && showBackup}
        onClose={() => {
          setShowBackup(false);
          laadBackupStand();
        }}
      />
    </div>
  );
}
