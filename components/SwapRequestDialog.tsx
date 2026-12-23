'use client';

/**
 * Swap Request Dialog
 *
 * Dialog for staff to request a shift swap with another staff member.
 */

import { useState, useEffect } from 'react';
import { useBodyScrollLock } from '@/lib/useBodyScrollLock';
import { useDialogDismiss } from '@/lib/useDialogDismiss';
import { withBasePath } from '@/lib/basePath';
import { foutTekst } from '@/lib/foutTekst';
import { isoNaarInvoer } from '@/lib/datumInvoer';
import { EIGEN_BLOKKADE_WAARSCHUWING } from '@/lib/eigenBlokkadeWaarschuwing';

interface Assignment {
  id: string;
  person_id: string;
  slot_id: string;
  datum: string;
  teller: string;
}

type CandidateCategory = 'VOORKEUR' | 'BESCHIKBAAR' | 'LIEVER_NIET' | 'KORT_OP_ELKAAR' | 'GEBLOKKEERD';

interface Candidate {
  slot_id: string;
  datum: string;
  teller: string;
  category: CandidateCategory;
  /** You would end up with two shifts close together yourself. */
  requester_te_dichtbij: boolean;
  requester_geblokkeerd: boolean;
  /** You already asked this colleague for this shift, and they haven't answered yet. */
  al_gevraagd: boolean;
}

// Most promising first. The colleague would get the shift you offer, so
// each group says how they stand towards THAT day - see
// lib/swapCandidates.ts. Never who it is: that comes with the approval.
const CATEGORY_ORDER: CandidateCategory[] = [
  'VOORKEUR',
  'BESCHIKBAAR',
  'LIEVER_NIET',
  'KORT_OP_ELKAAR',
  'GEBLOKKEERD',
];

const CATEGORY_LABELS: Record<CandidateCategory, string> = {
  VOORKEUR: 'Heeft voorkeur voor die dag',
  BESCHIKBAAR: 'Niets aangegeven voor die dag',
  LIEVER_NIET: 'Liever niet op die dag',
  KORT_OP_ELKAAR: 'Heeft dan twee diensten kort op elkaar',
  GEBLOKKEERD: 'Heeft die dag geblokkeerd (ook een deeltijddag of afwezigheid)',
};

interface Props {
  personId: string;
  periodId: string;
  isOpen: boolean;
  onClose: () => void;
  /**
   * mailVertraagd: the mail to the colleague could not go out right now and follows later. aangeboden: the dienst
   * offered, maybe another than the one the dialog opened with: its row shows the confirmation (2.12.0).
   */
  onSuccess?: (result: { mailVertraagd: boolean; aangeboden: { datum: string; teller: string } | null }) => void;
  /** The dienst whose "Dienst ruilen" opened the dialog (2.11.0): offered from the start, still changeable. */
  voorgekozen?: { datum: string; teller: string } | null;
}

// dd-mm-jjjj like every date the app shows (1.2.2).
function formatDatum(datum: string): string {
  return isoNaarInvoer(datum);
}

/**
 * A fresh form at every opening (2.6.3): while closed, nothing of it stays mounted. It used to stay mounted
 * and wipe its state in an effect after opening, so the previous choice was on screen again until that
 * wipe: a choice made in that moment was lost to it (tests/e2e/swap-multi.e2e.ts hung on it once in a
 * full run), and the field for the colleague's shift said "Collega's laden…" until a shift was chosen again.
 */
export function SwapRequestDialog(props: Props) {
  if (!props.isOpen) return null;
  return <SwapRequestForm {...props} />;
}

function SwapRequestForm({ personId, periodId, onClose, onSuccess, voorgekozen }: Props) {
  const [assignments, setAssignments] = useState<Assignment[]>([]);
  const [candidates, setCandidates] = useState<Candidate[] | null>(null);
  const [candidatesLoading, setCandidatesLoading] = useState(false);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [offeredSlotId, setOfferedSlotId] = useState('');
  const [requestedSlotId, setRequestedSlotId] = useState('');
  const [notes, setNotes] = useState('');
  // Where an unequal swap is mailed (Mailinstellingen, lib/appSettings.ts getSwapContacts).
  const [contacts, setContacts] = useState<{ planner: string | null }>({ planner: null });

  useEffect(() => {
    const loadAssignments = async () => {
      setLoading(true);
      setError(null);

      try {
        const ownRes = await fetch(withBasePath(`/api/person/${personId}/roster/${periodId}`));
        if (!ownRes.ok) throw new Error('Laden van rooster mislukt');

        const ownData = await ownRes.json();
        const eigen: Assignment[] = ownData.data.assignments;
        setAssignments(eigen);
        setCandidates(null);
        const gekozen = voorgekozen && eigen.find((a) => a.datum === voorgekozen.datum && a.teller === voorgekozen.teller);
        if (gekozen) setOfferedSlotId(gekozen.slot_id);
      } catch (err) {
        setError(foutTekst(err, 'Laden van rooster mislukt'));
      } finally {
        setLoading(false);
      }
    };

    loadAssignments();
    // Best effort: without them the text below just names no address.
    fetch(withBasePath(`/api/person/${personId}/swap-contacts`))
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (data?.success) setContacts(data.data);
      })
      .catch(() => {});
    // `voorgekozen` read once, at the opening: the form is fresh at every opening (above).
  }, [personId, periodId]);

  // Who could take the offered shift, and how each of them stands towards
  // that day - fetched per offered shift, since that is what it depends on.
  useEffect(() => {
    if (!offeredSlotId) {
      // Nothing offered (any more): nothing loads either, so the field asks
      // for a choice instead of saying "Collega's laden…" (2.6.3).
      setCandidates(null);
      setCandidatesLoading(false);
      return;
    }
    let current = true;
    setCandidatesLoading(true);
    fetch(withBasePath(`/api/person/${personId}/swap-requests/candidates?period_id=${periodId}&offered_slot_id=${offeredSlotId}`))
      .then(async (res) => {
        const data = await res.json();
        if (!res.ok) throw new Error(data.error?.message || 'Laden van collega\'s mislukt');
        if (current) setCandidates(data.data.candidates);
      })
      .catch((err) => {
        if (!current) return;
        setCandidates([]);
        setError(foutTekst(err, 'Laden van collega\'s mislukt'));
      })
      .finally(() => {
        if (current) setCandidatesLoading(false);
      });
    return () => {
      current = false;
    };
  }, [offeredSlotId, personId, periodId]);

  const handleSubmit = async () => {
    if (!offeredSlotId || !requestedSlotId) {
      setError('Selecteer beide diensten');
      return;
    }

    if (offeredSlotId === requestedSlotId) {
      setError('Je kunt een dienst niet met zichzelf ruilen');
      return;
    }

    setSubmitting(true);
    setError(null);

    try {
      const res = await fetch(withBasePath(`/api/person/${personId}/swap-requests`), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          period_id: periodId,
          offered_slot_id: offeredSlotId,
          requested_slot_id: requestedSlotId,
          notes: notes || null,
        }),
      });

      const data = await res.json().catch(() => null);
      if (!res.ok) {
        throw new Error((typeof data?.error === 'string' ? data.error : data?.error?.message) || 'Aanmaken van ruilverzoek mislukt');
      }

      const aangeboden = getOfferedSlot();
      if (onSuccess)
        onSuccess({
          mailVertraagd: Boolean(data?.data?.mail_vertraagd),
          aangeboden: aangeboden ? { datum: aangeboden.datum, teller: aangeboden.teller } : null,
        });
      onClose();
    } catch (err) {
      setError(foutTekst(err, 'Aanmaken van ruilverzoek mislukt'));
    } finally {
      setSubmitting(false);
    }
  };

  const getOfferedSlot = () => assignments.find(a => a.slot_id === offeredSlotId);
  const getRequestedSlot = () => candidates?.find((c) => c.slot_id === requestedSlotId);

  // Only same-teller shifts come back from the candidates endpoint - the
  // backend rejects a cross-counter pair outright (an unequal trade goes
  // through the planner's saldo-correcties instead).
  const offeredTeller = getOfferedSlot()?.teller;
  const groupedCandidates = CATEGORY_ORDER.map(
    (category) => [category, (candidates ?? []).filter((c) => c.category === category)] as const
  ).filter(([, list]) => list.length > 0);

  const shiftTypeNames: Record<string, string> = {
    AVOND: 'Avond',
    WEEKEND: 'Weekend',
    FEESTDAG: 'Feestdag',
  };

  useBodyScrollLock(true);
  // Mirrors the Annuleren button below (disabled={submitting}).
  const dismissBackdrop = useDialogDismiss(true, onClose, !submitting);

  return (
    <div
      onClick={dismissBackdrop}
      role="dialog"
      aria-modal="true"
      aria-label="Ruilverzoek indienen"
      className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-50 p-4"
    >
      <div className="bg-white rounded-lg shadow-xl max-w-md w-full max-h-full flex flex-col">
        {/* Header */}
        <div className="border-b p-6 flex-shrink-0">
          <h2 className="text-xl font-bold">Ruilverzoek indienen</h2>
          <p className="text-sm text-neutral-600 mt-1">
            Kies een dienst die je wilt afstaan en een die je wilt ontvangen
          </p>
        </div>

        {/* Content */}
        <div className="p-6 space-y-4 overflow-y-auto min-h-0">
          <div className="bg-amber-50 border border-amber-200 rounded-lg p-3 text-sm text-amber-900 space-y-2" data-testid="gelijkwaardige-ruil">
            <p className="font-semibold">Alleen een gelijkwaardige ruil</p>
            <p>
              Via de app ruil je één dienst tegen één dienst van dezelfde soort: avond tegen avond, weekend
              tegen weekend of feestdag tegen feestdag.
            </p>
            <p>
              Wil je iets anders ruilen, bijvoorbeeld een avonddienst tegen een weekenddienst? Regel dat dan
              zelf met je collega. Stuur daarna zelf een mail over de ruil
              {contacts.planner ? (
                <>
                  {' '}naar{' '}
                  <a className="underline font-medium break-all" href={`mailto:${contacts.planner}`}>
                    {contacts.planner}
                  </a>
                </>
              ) : (
                ' naar de planner'
              )}{' '}
              en naar het roosterbureau.
            </p>
          </div>

          {loading && (
            <div className="text-center py-8">
              <p className="text-neutral-600">Je diensten laden...</p>
            </div>
          )}

          {!loading && (
            <>
              {/* Offered Slot */}
              <div>
                <label className="block text-sm font-semibold text-neutral-900 mb-2">
                  Dienst die je aanbiedt
                </label>
                <select
                  name="offered-slot"
                  value={offeredSlotId}
                  onChange={(e) => {
                    setOfferedSlotId(e.target.value);
                    // Changing the offered slot can change its teller,
                    // which may make the already-picked requested slot an
                    // invalid (cross-counter) pair - clear it rather than
                    // silently carry a stale, now-mismatched selection.
                    setRequestedSlotId('');
                  }}
                  className="w-full px-3 py-2 border rounded-lg text-sm"
                >
                  <option value="">Kies een dienst</option>
                  {assignments.map((a) => (
                    <option key={a.slot_id} value={a.slot_id}>
                      {formatDatum(a.datum)} - {shiftTypeNames[a.teller]}
                    </option>
                  ))}
                </select>
              </div>

              {/* Requested Slot */}
              <div>
                <label className="block text-sm font-semibold text-neutral-900 mb-2">
                  Dienst die je wilt (van iemand anders)
                </label>
                <select
                  name="requested-slot"
                  value={requestedSlotId}
                  onChange={(e) => setRequestedSlotId(e.target.value)}
                  disabled={!offeredSlotId || candidatesLoading}
                  className="w-full px-3 py-2 border rounded-lg text-sm"
                >
                  <option value="">{candidatesLoading ? 'Collega\'s laden…' : 'Kies een dienst'}</option>
                  {offeredSlotId && !candidatesLoading && candidates?.length === 0 && (
                    <option value="" disabled>
                      Geen andere {shiftTypeNames[offeredTeller ?? '']}diensten beschikbaar
                    </option>
                  )}
                  {groupedCandidates.map(([category, list]) => (
                    <optgroup key={category} label={`${CATEGORY_LABELS[category]} (${list.length})`}>
                      {list.map((c) => (
                        <option key={c.slot_id} value={c.slot_id} disabled={c.al_gevraagd}>
                          {formatDatum(c.datum)} - {shiftTypeNames[c.teller]}
                          {c.al_gevraagd
                            ? ' (al gevraagd, wacht op antwoord)'
                            : c.requester_geblokkeerd
                              ? ' (jij hebt die dag zelf geblokkeerd)'
                              : c.requester_te_dichtbij
                              ? ' (jij hebt dan twee diensten kort op elkaar)'
                              : ''}
                        </option>
                      ))}
                    </optgroup>
                  ))}
                </select>
                <p className="text-xs text-neutral-500 mt-1">
                  {offeredSlotId
                    ? `Je collega krijgt jouw dienst op ${formatDatum(getOfferedSlot()?.datum ?? '')}. De groepen laten zien hoe collega's tegenover die dag staan: bovenaan staan wie de meeste kans geven op een "ja". Je kunt alleen ruilen met hetzelfde diensttype (${shiftTypeNames[offeredTeller ?? '']}).`
                    : 'Kies eerst een dienst die je aanbiedt'}
                </p>
                <p className="text-xs text-neutral-500 mt-1" data-testid="zonder-namen">
                  Je ziet geen namen, omdat de groepen laten zien wat een collega voor die dag heeft aangegeven. Met
                  wie je ruilt zie je zodra het verzoek is goedgekeurd.
                </p>
                {offeredSlotId && (
                  <p className="text-xs text-neutral-500 mt-1">
                    Je kunt dezelfde dienst aan meerdere collega&apos;s aanbieden. Wie het eerst goedkeurt,
                    ruilt met je. Je andere verzoeken voor deze dienst worden dan vanzelf ingetrokken.
                  </p>
                )}
              </div>

              {/* Preview */}
              {getOfferedSlot() && getRequestedSlot() && (
                <div className="bg-blue-50 border border-blue-200 rounded-lg p-4">
                  <h3 className="font-semibold text-sm text-blue-900 mb-2">Voorbeeld van de ruil</h3>
                  <div className="space-y-1 text-sm text-blue-800">
                    <p>
                      Je biedt aan: <span className="font-semibold">{getOfferedSlot() && formatDatum(getOfferedSlot()!.datum)}</span>
                    </p>
                    <p>
                      Je ontvangt: <span className="font-semibold">{getRequestedSlot() && formatDatum(getRequestedSlot()!.datum)}</span>
                    </p>
                  </div>
                  {getRequestedSlot()!.requester_geblokkeerd && (
                    <p className="text-sm text-amber-800 mt-2" data-testid="eigen-blokkade">
                      ⚠️ {EIGEN_BLOKKADE_WAARSCHUWING}
                    </p>
                  )}
                  {getRequestedSlot()!.requester_te_dichtbij && (
                    <p className="text-sm text-amber-800 mt-2">
                      ⚠️ Na deze ruil heb je zelf twee diensten kort op elkaar. Dat mag, als je dat zelf wilt.
                    </p>
                  )}
                  {['GEBLOKKEERD', 'LIEVER_NIET', 'KORT_OP_ELKAAR'].includes(getRequestedSlot()!.category) && (
                    <p className="text-sm text-amber-800 mt-2">
                      ⚠️ Je collega{' '}
                      {getRequestedSlot()!.category === 'GEBLOKKEERD'
                        ? 'heeft die dag geblokkeerd'
                        : getRequestedSlot()!.category === 'LIEVER_NIET'
                          ? 'werkt die dag liever niet'
                          : 'heeft dan twee diensten kort op elkaar'}
                      . Het verzoek kan wel, maar de kans op een "ja" is kleiner.
                    </p>
                  )}
                </div>
              )}

              {/* Notes */}
              <div>
                <label className="block text-sm font-semibold text-neutral-900 mb-2">
                  Opmerking (optioneel)
                </label>
                <textarea
                  name="notes"
                  maxLength={1000}
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder="Waarom wil je deze ruil? (optioneel)"
                  className="w-full px-3 py-2 border rounded-lg text-sm"
                  rows={3}
                />
              </div>

              {error && (
                <div className="bg-red-50 border border-red-200 rounded-lg p-3">
                  <p className="text-sm text-red-800">{error}</p>
                </div>
              )}
            </>
          )}
        </div>

        {/* Footer */}
        <div className="border-t p-6 flex gap-3 flex-shrink-0">
          <button
            onClick={onClose}
            disabled={submitting}
            className="flex-1 px-4 py-2 rounded font-medium bg-neutral-200 text-neutral-900 hover:bg-neutral-300 disabled:bg-neutral-100 transition-colors"
          >
            Annuleren
          </button>
          <button
            onClick={handleSubmit}
            disabled={submitting || !offeredSlotId || !requestedSlotId || loading}
            className="flex-1 px-4 py-2 rounded font-medium bg-blue-600 text-white hover:bg-blue-700 disabled:bg-neutral-400 transition-colors"
          >
            {submitting ? 'Versturen...' : 'Verzoek versturen'}
          </button>
        </div>
      </div>
    </div>
  );
}
