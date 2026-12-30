'use client';

/**
 * Assignment Grid Component
 *
 * Shows all assignments for a period in a table view.
 * Supports filtering and pagination.
 */

import { Fragment, useState, useEffect, useCallback, useRef } from 'react';
import { sorteerOpRuimte } from '@/lib/vooraf';
import { getHolidayInfo } from '@/lib/holidays';
import { NIET_MEE } from '@/lib/dienstNaVertrekTekst';
import { withBasePath } from '@/lib/basePath';
import { meldRoosterGewijzigd } from '@/lib/roosterGewijzigd';
import { foutTekst } from '@/lib/foutTekst';
import { DatumTekst } from '@/components/DatumVeld';
import { rijSleutel, toonLegeDiensten } from '@/lib/rosterLijst';
import { NOG_GEEN_ANTWOORD, OvernameVraag, REDEN_UITLEG, type OvernameAntwoord } from '@/components/OvernameVraag';

interface Assignment {
  /** Null for an empty dienst (F-03, 1.7.0): the list asks for those once the roster is made. */
  id: string | null;
  person_id: string | null;
  slot_id: string;
  codenaam: string | null;
  datum: string;
  iso_week: number;
  shift_type_id: string;
  teller: string;
  bron: string | null;
  /** The latest change of this shift was an approved swap (stored as MANUAL, shown as "Geruild"). */
  geruild?: boolean;
  /** On the name of somebody who does not take part that day (2.103.0). */
  na_vertrek?: boolean;
  /** Nobody has this dienst yet. */
  leeg?: boolean;
}

// Mirrors lib/rosterGaps.ts's EligibilityCategory - see the priority-order
// comment there for why a person can only ever be in one of these.
type EligibilityCategory =
  | 'BESCHIKBAAR'
  | 'VOORKEUR'
  | 'LIEVER_NIET'
  | 'VENSTERBLOK'
  | 'PARTTIME'
  | 'FELLOW'
  | 'GEBLOKKEERD';

interface EligiblePerson {
  id: string;
  codenaam: string;
  category: EligibilityCategory;
  band_count: number;
  band_max: number;
  fellow?: boolean;
}

// The solver itself now never assigns anyone past their streefbereik (see
// solver/constraints.py's MAX_BAND_OVERSHOOT), but a manual pick here is
// deliberately never blocked by that - so this is purely informational,
// shown next to every candidate regardless of category, not a filter.
function bandLabel(p: EligiblePerson): string {
  const suffix = p.band_count >= p.band_max ? ', vol' : '';
  // Fellows (lib/fellows.ts) are labelled in every list; an <option> can
  // only hold text, so the label is part of it.
  const naam = p.fellow ? `${p.codenaam} · Fellow` : p.codenaam;
  return `${naam} (${p.band_count} van ${p.band_max}${suffix})`;
}

// Display order for the grouped menu, and the group headings - best
// candidates first (VOORKEUR), most cautionary last (GEBLOKKEERD).
const CATEGORY_ORDER: EligibilityCategory[] = [
  'VOORKEUR',
  'BESCHIKBAAR',
  'LIEVER_NIET',
  'VENSTERBLOK',
  'PARTTIME',
  'FELLOW',
  'GEBLOKKEERD',
];

const CATEGORY_GROUP_LABELS: Record<EligibilityCategory, string> = {
  VOORKEUR: 'Heeft voorkeur voor deze dag',
  BESCHIKBAAR: 'Beschikbaar',
  LIEVER_NIET: 'Liever niet op deze dag',
  VENSTERBLOK: 'Dienst valt in vensterblok',
  PARTTIME: 'Deeltijddag',
  FELLOW: 'Fellow (AIOS-ondersteuning in het weekend)',
  GEBLOKKEERD: 'Geblokkeerd',
};

function groupByCategory(people: EligiblePerson[]): Array<[EligibilityCategory, EligiblePerson[]]> {
  return CATEGORY_ORDER.map(
    (cat): [EligibilityCategory, EligiblePerson[]] => [cat, sorteerOpRuimte(people.filter((p) => p.category === cat))]
  ).filter(([, group]) => group.length > 0);
}

interface Props {
  periodId: string;
  /** Removing from a published roster requires a reason (enforced server-side). */
  periodStatus?: string;
  onChanged?: () => void;
  /** Raised after a change made elsewhere (Ongedaan maken): load again in place, keeping what is on screen (2.0.2). */
  vernieuwen?: number;
  /**
   * The page of one person (2.7.0): only that person's diensten, with the same Wijzigen and Niemand
   * toewijzen as the tab Lijst. No codenaam filter and no empty diensten there.
   */
  alleenPersoonId?: string;
}

export function AssignmentGrid({ periodId, periodStatus, onChanged, vernieuwen = 0, alleenPersoonId }: Props) {
  const [assignments, setAssignments] = useState<Assignment[]>([]);
  const [loading, setLoading] = useState(true);
  // loadError means the table itself couldn't be fetched - nothing to show
  // instead of the full-page error. error is for an inline action failure
  // (remove/reassign/eligible-people) and is shown as a dismissible banner
  // above the still-visible table, since a rejected action (e.g. "reason
  // required for a published period") isn't a reason to hide everything
  // else the planner was looking at.
  const [loadError, setLoadError] = useState<string | null>(null);
  // The placeholder replaces the whole component only for the very first load. Later loads (a filter, a page)
  // keep the filters on screen: the codenaam field used to be unmounted while typing and lost its focus.
  const [heeftGeladen, setHeeftGeladen] = useState(false);
  // Counts the loads: of two answers that cross, only the last one asked is shown.
  const laadNummer = useRef(0);
  const [error, setError] = useState<string | null>(null);
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [filterPerson, setFilterPerson] = useState('');
  // What loadAssignments actually queries with - updated from filterPerson
  // 300ms after the last keystroke, so typing a codenaam doesn't fire one
  // fetch per character. filterPerson itself stays bound to the input so
  // typing feels instant; only the network request is delayed.
  const [debouncedFilterPerson, setDebouncedFilterPerson] = useState('');
  const [filterShiftType, setFilterShiftType] = useState('');
  const [confirmingId, setConfirmingId] = useState<string | null>(null);
  const [reason, setReason] = useState('');
  const [removing, setRemoving] = useState<string | null>(null);
  const [reassigningId, setReassigningId] = useState<string | null>(null);
  const [eligiblePeople, setEligiblePeople] = useState<EligiblePerson[] | null>(null);
  const [eligibleLoading, setEligibleLoading] = useState(false);
  const [reassignPersonId, setReassignPersonId] = useState('');
  const [reassignReason, setReassignReason] = useState('');
  const [reassigning, setReassigning] = useState<string | null>(null);
  const [warning, setWarning] = useState<string | null>(null);
  // What was agreed about a dienst taken over, or that an agreement lapsed (2.30.0).
  const [melding, setMelding] = useState<string | null>(null);
  const [antwoord, setAntwoord] = useState<OvernameAntwoord>(NOG_GEEN_ANTWOORD);

  const isPublished = periodStatus === 'GEPUBLICEERD';

  useEffect(() => {
    const timer = setTimeout(() => setDebouncedFilterPerson(filterPerson), 300);
    return () => clearTimeout(timer);
  }, [filterPerson]);

  // `silent` keeps the table on screen while it refetches - same reason
  // as AssignmentCalendar's loadSlots: swapping it for the "Toewijzingen
  // laden..." placeholder after every change made the page jump to the top.
  const loadAssignments = useCallback(async (silent = false) => {
    const nummer = ++laadNummer.current;
    if (!silent) setLoading(true);
    setLoadError(null);

    try {
      let url = withBasePath(`/api/planner/period/${periodId}/assignments?page=${page}`);
      if (alleenPersoonId) url += `&person_id=${encodeURIComponent(alleenPersoonId)}`;
      else if (debouncedFilterPerson) url += `&codenaam=${encodeURIComponent(debouncedFilterPerson)}`;
      if (filterShiftType) url += `&shift_type=${filterShiftType}`;
      // Once the roster is made, the empty diensten as their own rows (F-03, 1.7.0); not on one person's page.
      if (toonLegeDiensten(periodStatus) && !alleenPersoonId) url += '&met_lege=1';

      const res = await fetch(url);
      if (!res.ok) throw new Error('Laden van toewijzingen mislukt');

      const data = await res.json();
      if (nummer !== laadNummer.current) return;
      setAssignments(data.data.assignments);
      setTotalPages(data.data.pagination.total_pages);
    } catch (err) {
      if (nummer !== laadNummer.current) return;
      setLoadError(foutTekst(err, 'Laden van toewijzingen mislukt'));
    } finally {
      if (nummer === laadNummer.current) {
        setLoading(false);
        setHeeftGeladen(true);
      }
    }
  }, [periodId, page, debouncedFilterPerson, filterShiftType, periodStatus, alleenPersoonId]);

  useEffect(() => {
    loadAssignments();
  }, [loadAssignments]);

  // Not built up again after Ongedaan maken: an empty moment without the table left the browser nothing to
  // hold still, and the page jumped (2.0.2).
  const eersteVernieuwen = useRef(vernieuwen);
  useEffect(() => {
    if (vernieuwen !== eersteVernieuwen.current) loadAssignments(true);
  }, [vernieuwen, loadAssignments]);

  const handleRemove = async (assignmentId: string, wasPersonId: string) => {
    setRemoving(assignmentId);
    setError(null);
    try {
      const res = await fetch(
        withBasePath(`/api/planner/period/${periodId}/assignments/${assignmentId}/delete`),
        {
          method: 'DELETE',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ was_person_id: wasPersonId, reason: reason.trim() || null }),
        }
      );
      const data = await res.json();
      if (!res.ok) throw new Error((typeof data.error === 'string' ? data.error : data.error?.message) || 'Verwijderen van toewijzing mislukt');
      setMelding(data.data?.afspraak ?? null);

      setConfirmingId(null);
      setReason('');
      await loadAssignments(true);
      onChanged?.();
      meldRoosterGewijzigd(periodId);
    } catch (err) {
      setError(foutTekst(err, 'Verwijderen van toewijzing mislukt'));
    } finally {
      setRemoving(null);
    }
  };

  // An empty dienst asks who can take it by the dienst itself, as the calendar does (F-03, 1.7.0).
  const openReassign = async (rij: Assignment) => {
    setConfirmingId(null);
    setReassigningId(rijSleutel(rij));
    setReassignPersonId('');
    setReassignReason('');
    setEligiblePeople(null);
    setEligibleLoading(true);
    setWarning(null);
    setMelding(null);
    setAntwoord(NOG_GEEN_ANTWOORD);
    try {
      const adres =
        rij.id === null
          ? withBasePath(`/api/planner/period/${periodId}/slots/${rij.slot_id}/eligible-people`)
          : withBasePath(`/api/planner/period/${periodId}/assignments/${rij.id}/eligible-people`);
      const res = await fetch(adres);
      const data = await res.json();
      if (!res.ok) throw new Error((typeof data.error === 'string' ? data.error : data.error?.message) || 'Ophalen van beschikbare collega\'s mislukt');
      setEligiblePeople(data.data);
    } catch (err) {
      setError(foutTekst(err, 'Ophalen van beschikbare collega\'s mislukt'));
      setEligiblePeople([]);
    } finally {
      setEligibleLoading(false);
    }
  };

  // personId is passed explicitly when a pick in the dropdown applies the
  // swap straight away (see its onChange) - the state update from that
  // same pick hasn't landed yet at that point.
  // An empty dienst gets someone through manual-assign, a toewijzing another person through reassign.
  const handleReassign = async (rij: Assignment, personId: string = reassignPersonId) => {
    if (!personId) return;
    setReassigning(rijSleutel(rij));
    setError(null);
    try {
      const adres =
        rij.id === null
          ? withBasePath(`/api/planner/period/${periodId}/assignments/manual-assign`)
          : withBasePath(`/api/planner/period/${periodId}/assignments/${rij.id}/reassign`);
      const res = await fetch(
        adres,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(
            rij.id === null
              ? { person_id: personId, slot_id: rij.slot_id, reason: reassignReason.trim() || null, keuze: antwoord.keuze }
              : { person_id: personId, was_person_id: rij.person_id, reason: reassignReason.trim() || null, keuze: antwoord.keuze }
          ),
        }
      );
      const data = await res.json();
      if (!res.ok) throw new Error((typeof data.error === 'string' ? data.error : data.error?.message) || 'Wijzigen van toewijzing mislukt');
      // A block or the window, and (2.7.0) whether someone is now outside their own range: said, never refused.
      const waarschuwingen = [data.data?.warning?.message, data.data?.bereik_waarschuwing].filter(Boolean);
      if (waarschuwingen.length > 0) setWarning(waarschuwingen.join(' '));
      setMelding(data.data?.afspraak ?? null);

      setReassigningId(null);
      setReassignPersonId('');
      setReassignReason('');
      setEligiblePeople(null);
      await loadAssignments(true);
      onChanged?.();
      meldRoosterGewijzigd(periodId);
    } catch (err) {
      setError(foutTekst(err, 'Wijzigen van toewijzing mislukt'));
    } finally {
      setReassigning(null);
    }
  };

  const shiftTypeNames: Record<string, string> = {
    AVOND: 'Avond',
    WEEKEND: 'Weekend',
    FEESTDAG: 'Feestdag',
  };

  const sourceColors: Record<string, string> = {
    SOLVER: 'bg-blue-100 text-blue-800',
    MANUAL: 'bg-amber-100 text-amber-800',
    OVERRIDE: 'bg-purple-100 text-purple-800',
  };

  const sourceNames: Record<string, string> = {
    SOLVER: 'Solver',
    MANUAL: 'Handmatig',
    OVERRIDE: 'Overschreven',
  };

  // Feestdag always wins over weekend for a given date (a slot's teller is
  // already assigned that way at generation time - see
  // lib/slotPersistence.ts - so this just mirrors it), so checking teller
  // alone is enough to tell the two apart here.
  const dienstTypeLabel = (a: Assignment): string => {
    if (a.teller === 'FEESTDAG') {
      return getHolidayInfo(a.datum)?.name || shiftTypeNames.FEESTDAG;
    }
    return shiftTypeNames[a.teller] || a.teller;
  };

  const rowBackground = (a: Assignment): string => {
    if (a.teller === 'FEESTDAG') return 'bg-violet-50 hover:bg-violet-100';
    if (a.teller === 'WEEKEND') return 'bg-sky-50 hover:bg-sky-100';
    return 'hover:bg-neutral-50';
  };

  if (loading && !heeftGeladen) {
    return (
      <div className="card p-8 text-center">
        <p className="text-lg text-neutral-600">Toewijzingen laden...</p>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {error && (
        <div className="card p-3 bg-red-50 border border-red-200 flex items-start justify-between gap-3">
          <p className="text-red-700 text-sm">{error}</p>
          <button
            onClick={() => setError(null)}
            className="shrink-0 px-3 py-1 rounded border border-red-300 bg-white text-red-700 text-sm font-medium hover:bg-red-100"
          >
            Sluiten
          </button>
        </div>
      )}

      {/* Filters */}
      <div className="card p-4 bg-neutral-50">
        <div className={alleenPersoonId ? 'grid grid-cols-1 gap-4' : 'grid grid-cols-2 gap-4'}>
          {!alleenPersoonId && (
          <input
            type="text"
            aria-label="Filter op naam"
            placeholder="Filter op naam"
            value={filterPerson}
            onChange={(e) => {
              setFilterPerson(e.target.value);
              setPage(1);
            }}
            className="px-3 py-2 border rounded text-sm"
          />
          )}
          <select
            aria-label="Filter op diensttype"
            value={filterShiftType}
            onChange={(e) => {
              setFilterShiftType(e.target.value);
              setPage(1);
            }}
            className="px-3 py-2 border rounded text-sm"
          >
            <option value="">Alle diensttypes</option>
            <option value="AVOND">Avond</option>
            <option value="WEEKEND">Weekend</option>
            <option value="FEESTDAG">Feestdag</option>
          </select>
        </div>
      </div>

      {loadError && (
        <div className="card p-3 bg-red-50 border border-red-200 flex items-start justify-between gap-3" role="alert">
          <p className="text-red-700 text-sm">{loadError}</p>
          <button
            onClick={() => loadAssignments()}
            className="shrink-0 px-3 py-1 rounded border border-red-300 bg-white text-red-700 text-sm font-medium hover:bg-red-100"
          >
            Opnieuw proberen
          </button>
        </div>
      )}
      {loading && heeftGeladen && <p className="text-sm text-neutral-600">Toewijzingen laden...</p>}

      {warning && (
        <div className="card p-3 bg-orange-50 border border-orange-300 text-sm text-orange-900">
          ⚠️ {warning}
        </div>
      )}
      {melding && (
        <p role="status" className="card p-3 bg-emerald-50 border border-emerald-300 text-sm text-emerald-900" data-testid="overname-melding">
          {melding}
        </p>
      )}

      {/* Table */}
      <div className="card p-6">
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="border-b bg-neutral-50">
              <tr>
                <th className="px-3 py-2 text-left font-semibold">Datum</th>
                <th className="px-3 py-2 text-left font-semibold">Week</th>
                <th className="px-3 py-2 text-left font-semibold">Persoon</th>
                <th className="px-3 py-2 text-left font-semibold">Diensttype</th>
                <th className="px-3 py-2 text-left font-semibold">Bron</th>
                <th className="px-3 py-2 text-left font-semibold">Acties</th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {assignments.map((a) => (
                <Fragment key={rijSleutel(a)}>
                <tr className={a.leeg ? 'bg-amber-50 hover:bg-amber-100' : rowBackground(a)} data-testid={a.leeg ? 'lijst-lege-dienst' : undefined}>
                  <td className="px-3 py-2 font-medium">
                    <DatumTekst iso={a.datum} />
                  </td>
                  <td className="px-3 py-2 text-neutral-600">W{a.iso_week}</td>
                  <td className="px-3 py-2">{a.leeg ? <span className="italic text-amber-900">nog niemand</span> : a.codenaam}
                    {a.na_vertrek && (
                      <span className="ml-1 inline-block rounded border border-dashed border-amber-700 bg-amber-50 px-1.5 py-0.5 text-xs text-amber-900" data-testid="na-vertrek" title={`${a.codenaam} ${NIET_MEE}`}>
                        ⚠ doet dan niet mee
                      </span>
                    )}
                  </td>
                  <td className="px-3 py-2">{dienstTypeLabel(a)}</td>
                  <td className="px-3 py-2">
                    {a.leeg ? (
                      <span className="inline-block px-2 py-1 rounded-full text-xs font-medium border border-dashed border-amber-700 text-amber-900">
                        Leeg
                      </span>
                    ) : (
                      <span className={`inline-block px-2 py-1 rounded-full text-xs font-medium ${a.geruild ? 'bg-teal-100 text-teal-800' : sourceColors[a.bron ?? ''] || 'bg-neutral-100'}`}>
                        {a.geruild ? 'Geruild' : sourceNames[a.bron ?? ''] || a.bron}
                      </span>
                    )}
                  </td>
                  <td className="px-3 py-2 text-center">
                    {confirmingId === a.id && a.id !== null ? (
                      <div className="flex items-center justify-end gap-2">
                        <input
                          type="text"
                          aria-label="Reden voor het verwijderen"
                          value={reason}
                          onChange={(e) => setReason(e.target.value)}
                          placeholder={isPublished ? 'Reden (verplicht)' : 'Reden (optioneel)'}
                          className="px-2 py-1 border rounded text-xs w-44"
                        />
                        <button
                          onClick={() => handleRemove(a.id!, a.person_id!)}
                          disabled={removing === a.id || (isPublished && !reason.trim())}
                          className="text-xs px-2 py-1 rounded bg-red-600 text-white hover:bg-red-700 disabled:bg-neutral-300"
                        >
                          {removing === a.id ? 'Bezig…' : 'Bevestigen'}
                        </button>
                        <button
                          onClick={() => {
                            setConfirmingId(null);
                            setReason('');
                          }}
                          className="text-xs px-2 py-1 rounded bg-neutral-200 hover:bg-neutral-300"
                        >
                          Annuleren
                        </button>
                      </div>
                    ) : reassigningId === rijSleutel(a) ? (
                      <div className="flex items-center justify-end gap-2">
                        {eligibleLoading || eligiblePeople === null ? (
                          <span className="text-xs text-neutral-500">Collega&apos;s laden…</span>
                        ) : eligiblePeople.length === 0 ? (
                          <span className="text-xs text-red-600">{a.leeg ? 'Niemand komt in aanmerking' : 'Niemand anders komt in aanmerking'}</span>
                        ) : (
                          <select
                            value={reassignPersonId}
                            disabled={reassigning === rijSleutel(a)}
                            onChange={(e) => {
                              const personId = e.target.value;
                              setReassignPersonId(personId);
                              setAntwoord(NOG_GEEN_ANTWOORD);
                              // Picking someone is the whole action, same as in the
                              // calendar view: apply it and close the editor. A
                              // published roster still needs a reason first, so there
                              // the pick waits for "Bevestigen".
                              if (personId && !isPublished) handleReassign(a, personId);
                            }}
                            aria-label="Kies iemand voor deze dienst"
                            className="text-xs border border-neutral-300 rounded px-2 py-1"
                          >
                            <option value="">Kies iemand…</option>
                            {groupByCategory(eligiblePeople).map(([category, people]) => (
                              <optgroup
                                key={category}
                                label={`${CATEGORY_GROUP_LABELS[category]} (${people.length})`}
                              >
                                {people.map((p) => (
                                  <option key={p.id} value={p.id}>
                                    {bandLabel(p)}
                                  </option>
                                ))}
                              </optgroup>
                            ))}
                          </select>
                        )}
                        {/* A published roster asks more, in the row under this one. Otherwise the pick
                            in the dropdown above already applies the swap. */}
                        {!isPublished && reassigning === rijSleutel(a) && <span className="text-xs text-neutral-500">Bezig…</span>}
                        <button
                          onClick={() => {
                            setReassigningId(null);
                            setEligiblePeople(null);
                            setReassignReason('');
                          }}
                          className="text-xs px-2 py-1 rounded bg-neutral-200 hover:bg-neutral-300"
                        >
                          Annuleren
                        </button>
                      </div>
                    ) : a.leeg ? (
                      <div className="flex items-center justify-end gap-3">
                        <button
                          onClick={() => openReassign(a)}
                          className="text-xs text-blue-600 hover:text-blue-800 font-medium"
                        >
                          Iemand toewijzen
                        </button>
                      </div>
                    ) : (
                      <div className="flex items-center justify-end gap-3">
                        <button
                          onClick={() => openReassign(a)}
                          className="text-xs text-blue-600 hover:text-blue-800 font-medium"
                        >
                          Wijzigen
                        </button>
                        <button
                          onClick={() => {
                            setReassigningId(null);
                            setConfirmingId(a.id);
                            setReason('');
                          }}
                          className="text-xs text-red-600 hover:text-red-800 font-medium"
                        >
                          Niemand toewijzen
                        </button>
                      </div>
                    )}
                  </td>
                </tr>
                {/* Under the row, over its whole width: what the change means for the saldo of the two (2.30.0), the reason and
                    Bevestigen. In the row itself they were past the edge of the table. */}
                {isPublished && reassigningId === rijSleutel(a) && reassignPersonId && (
                  <tr>
                    <td colSpan={6} className="px-3 py-2 bg-neutral-50">
                      <div className="sticky left-3 w-[min(36rem,calc(100vw-8rem))] space-y-2">
                        <OvernameVraag
                          key={`${a.slot_id}|${reassignPersonId}`}
                          periodId={periodId}
                          slotId={a.slot_id}
                          naarId={reassignPersonId}
                          onAntwoord={setAntwoord}
                        />
                        <div className="flex flex-wrap items-center gap-2">
                          <input
                            type="text"
                            aria-label="Reden voor het wijzigen"
                            value={reassignReason}
                            onChange={(e) => setReassignReason(e.target.value)}
                            placeholder={antwoord.klaar && !antwoord.redenNodig ? 'Reden (optioneel)' : 'Reden (verplicht)'}
                            className="px-2 py-1 border rounded text-xs w-44 bg-white"
                          />
                          <button
                            onClick={() => handleReassign(a)}
                            disabled={reassigning === rijSleutel(a) || !reassignPersonId || !antwoord.klaar || (antwoord.redenNodig && !reassignReason.trim())}
                            className="text-xs px-2 py-1 rounded bg-blue-600 text-white hover:bg-blue-700 disabled:bg-neutral-300"
                          >
                            {reassigning === rijSleutel(a) ? 'Bezig…' : 'Bevestigen'}
                          </button>
                        </div>
                        <p className="text-xs text-neutral-600">{REDEN_UITLEG}</p>
                      </div>
                    </td>
                  </tr>
                )}
                </Fragment>
              ))}
            </tbody>
          </table>
        </div>

        {assignments.length === 0 && (
          <div className="text-center py-8">
            <p className="text-neutral-500">Geen toewijzingen gevonden</p>
          </div>
        )}
      </div>

      {/* Pagination */}
      {totalPages > 1 && (
        <div className="flex justify-center gap-2">
          <button
            onClick={() => setPage(Math.max(1, page - 1))}
            disabled={page === 1}
            className="px-3 py-2 rounded border disabled:bg-neutral-100 disabled:text-neutral-400"
          >
            Vorige
          </button>
          <span className="px-3 py-2">
            Pagina {page} van {totalPages}
          </span>
          <button
            onClick={() => setPage(Math.min(totalPages, page + 1))}
            disabled={page === totalPages}
            className="px-3 py-2 rounded border disabled:bg-neutral-100 disabled:text-neutral-400"
          >
            Volgende
          </button>
        </div>
      )}
    </div>
  );
}
