'use client';

/**
 * Roster Publication Dialog
 *
 * Pre-publication validation checklist and publishing interface.
 *
 * Two different kinds of finding, shown differently on purpose - see
 * lib/publicationCheck.ts's module doc for why they are not the same
 * thing:
 *
 *   - issues: the roster genuinely is not finished (an unfilled slot).
 *     Publish stays disabled until these are fixed.
 *   - warnings: a rule the roster deliberately breaks, on the planner's own
 *     say-so (an ABSOLUUT override, a window-rule override, or a band/
 *     streefbereik violation - see lib/publicationCheck.ts for why a band
 *     violation belongs here and not among issues). These require ticking
 *     a confirmation box before Publish enables, but do not block it
 *     outright - blocking on the same override a planner just made on
 *     purpose left no way to ever publish a roster that used it.
 *
 * Used for both steps of publishing (lib/publication.ts): `voorlopig`
 * publishes, `definitief` makes a published roster final. Both mail
 * everyone their own shifts straight away, which the dialog says before
 * the button is pressed, and shows how that went afterwards.
 */

import { useState, useEffect } from 'react';
import { useBodyScrollLock } from '@/lib/useBodyScrollLock';
import { useDialogDismiss } from '@/lib/useDialogDismiss';
import { withBasePath } from '@/lib/basePath';
import { meldRoosterbureauVerstuurd } from '@/lib/roosterGewijzigd';
import { foutTekst } from '@/lib/foutTekst';
import { DatumVeld } from './DatumVeld';
import { localIsoDate } from '@/lib/localDate';

/**
 * What the planner does after a roster mail went out (1.6.0, the user's
 * wording). The app knows the verzendlijst reached the mailbox of the
 * Power Automate flow, not that the flow mailed everyone: the flow's own
 * sent items show that. `adres` is where the verzendlijst goes
 * (Mailinstellingen); without one the sentence names the flow. Once the flow
 * reports back (`meldtTerug`, 2.32.0) the app looks itself.
 */
export function mailControleZin(adres: string | null | undefined, meldtTerug = false): string {
  if (meldtTerug) return 'Of de mails echt zijn verstuurd, zie je binnen een uur bij Versturen.';
  const mailbox = adres?.trim() ? `de mailbox ${adres.trim()}` : 'de mailbox van de Power Automate-stroom';
  return `Controleer over 30 minuten of de e-mails zichtbaar zijn in de verzonden items van ${mailbox}.`;
}

interface ValidationCheck {
  slots_filled: boolean;
  no_hard_blocking: boolean;
  band_compliance: boolean;
  window_compliance: boolean;
}

interface CheckResult {
  valid: boolean;
  requiresConfirmation: boolean;
  issues: string[];
  warnings: string[];
  checks: ValidationCheck;
  /** Until when the date for definitief can be, and that in words (lib/definitiefDeadline.ts). */
  definitief_deadline: { laatste: string; uitleg: string };
  totals: {
    total_slots: number;
    assigned_slots: number;
    people_affected: number;
  };
}

type RosterMailResult =
  | { verstuurd: true; aantal: number }
  | { verstuurd: false; reden: 'NIET_INGESTELD' | 'MISLUKT'; melding: string };

/** lib/publication.ts RoosterbureauMailResult, as the finalize route sends it (2.10.0). */
type RoosterbureauMailResult = { verstuurd: true } | { verstuurd: false; reden: 'NIET_INGESTELD' | 'MISLUKT'; melding: string };

interface Props {
  periodId: string;
  /** Publish (voorlopig) or make the published roster definitief. */
  stap?: 'voorlopig' | 'definitief';
  isOpen: boolean;
  onClose: () => void;
  onSuccess?: () => void;
}

export function RosterPublicationDialog({ periodId, stap = 'voorlopig', isOpen, onClose, onSuccess }: Props) {
  const definitief = stap === 'definitief';
  const [validating, setValidating] = useState(true);
  const [checkResult, setCheckResult] = useState<CheckResult | null>(null);
  const [overridesConfirmed, setOverridesConfirmed] = useState(false);
  const [publishing, setPublishing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [mailKlaar, setMailKlaar] = useState<boolean | null>(null);
  // Definitief maken promised the roosterbureau a mail it could not get (2.103.0).
  const [geenRoosterbureau, setGeenRoosterbureau] = useState(false);
  const [resultaat, setResultaat] = useState<RosterMailResult | null>(null);
  // 2.10.0: after "Definitief maken", whether the roosterbureau got the roster (a mail with a line per dienst since 2.11.0).
  const [roosterbureau, setRoosterbureau] = useState<RoosterbureauMailResult | null>(null);
  const [verzendlijstAan, setVerzendlijstAan] = useState<string | null>(null);
  const [meldtTerug, setMeldtTerug] = useState(false);
  // 2.9.0: before the voorlopig roster goes out, the date it is made definitief (the staff's deadline for remarks).
  const [definitiefDeadline, setDefinitiefDeadline] = useState('');

  useEffect(() => {
    if (!isOpen) return;

    // Reset the checkbox on every open - a stale "confirmed" from a
    // previous visit to this dialog must not silently carry over to a
    // roster that has since changed underneath it.
    setOverridesConfirmed(false);
    setDefinitiefDeadline('');
    setResultaat(null);
    setMailKlaar(null);
    fetch(withBasePath('/api/planner/mail-settings'))
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (data?.success) {
          setGeenRoosterbureau(data.data.roosterbureau_ontbreekt === true);
          setMailKlaar(!!data.data.ingesteld && !data.data.tegengehouden && !data.data.uitgeschakeld);
          setVerzendlijstAan(data.data.verzendlijst_aan ?? null);
          setMeldtTerug(data.data.meldt_terug === true);
        }
      })
      .catch(() => {});

    const validateRoster = async () => {
      setValidating(true);
      setError(null);

      try {
        const res = await fetch(withBasePath(`/api/planner/period/${periodId}/publication-check`));
        if (!res.ok) throw new Error('Valideren van rooster mislukt');

        const data = await res.json();
        setCheckResult(data.data);
      } catch (err) {
        setError(foutTekst(err, 'Valideren van rooster mislukt'));
      } finally {
        setValidating(false);
      }
    };

    validateRoster();
  }, [periodId, isOpen]);

  const handlePublish = async () => {
    setPublishing(true);
    setError(null);

    try {
      // No publisher in the body: the route takes it from the session
      // (auth.userId) and ignores anything sent here. The literal
      // 'current-user' string this used to post was dead data behind a
      // stale "TODO: get from auth" that suggested auth was still missing.
      const res = await fetch(withBasePath(`/api/planner/period/${periodId}/${definitief ? 'finalize' : 'publish'}`), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...(checkResult?.requiresConfirmation ? { confirmOverrides: overridesConfirmed } : {}),
          ...(definitief ? {} : { definitief_deadline: definitiefDeadline }),
        }),
      });

      const data = await res.json();
      if (!res.ok) {
        throw new Error((typeof data.error === 'string' ? data.error : data.error?.message) || 'Publiceren van rooster mislukt');
      }

      // Stay open on the outcome: whether everyone got their mail is
      // something the planner needs to see.
      setResultaat(data.data?.mail ?? { verstuurd: true, aantal: 0 });
      setRoosterbureau(data.data?.roosterbureau ?? null);
      // Definitief now: the notice above the sections reads what the roosterbureau has (2.12.0).
      if (definitief) meldRoosterbureauVerstuurd(periodId);
      if (onSuccess) onSuccess();
    } catch (err) {
      setError(foutTekst(err, 'Publiceren van rooster mislukt'));
    } finally {
      setPublishing(false);
    }
  };

  useBodyScrollLock(isOpen);
  // Mirrors the Sluiten button below (disabled={publishing}).
  const dismissBackdrop = useDialogDismiss(isOpen, onClose, !publishing);

  if (!isOpen) return null;

  const hasIssues = !checkResult?.valid;
  const needsConfirmation = !!checkResult?.requiresConfirmation;
  // Voorlopig: not without the date for definitief, from today up to the period's start (the route says the same).
  const deadlineOk =
    definitief ||
    (/^\d{4}-\d{2}-\d{2}$/.test(definitiefDeadline) &&
      definitiefDeadline >= localIsoDate() &&
      definitiefDeadline <= (checkResult?.definitief_deadline.laatste ?? ''));
  const canPublish =
    !!checkResult && !hasIssues && (!needsConfirmation || overridesConfirmed) && deadlineOk;

  const bannerTone = hasIssues ? 'amber' : needsConfirmation ? 'amber' : 'green';
  const bannerTitle = hasIssues
    ? 'Problemen gevonden'
    : needsConfirmation
      ? 'Bewuste uitzonderingen gevonden'
      : definitief
        ? 'Klaar om definitief te maken'
        : 'Klaar om te publiceren';
  const titel = definitief ? 'Rooster definitief maken' : 'Rooster voorlopig publiceren';

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={titel}
      onClick={dismissBackdrop}
      className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-50 p-4"
    >
      <div className="bg-white rounded-lg shadow-xl max-w-md w-full max-h-full flex flex-col">
        {/* Header */}
        <div className="border-b p-6 flex-shrink-0">
          <h2 className="text-xl font-bold">{titel}</h2>
          <p className="text-sm text-neutral-600 mt-1">
            {definitief
              ? 'Doe dit als niemand meer fouten heeft gemeld. Correcties die je intussen hebt ingevoerd, zitten er al in.'
              : 'Iedereen krijgt het rooster eerst voorlopig, om het te controleren. Daarna maak je het zelf definitief.'}
          </p>
        </div>

        {/* Content */}
        <div className="p-6 overflow-y-auto min-h-0">
          {validating && (
            <div className="text-center py-8">
              <p className="text-neutral-600">Rooster valideren...</p>
            </div>
          )}

          {resultaat && (
            <div className="space-y-3" data-testid="publicatie-resultaat">
              <div className="p-4 rounded-lg bg-green-50 border border-green-200">
                <p className="font-semibold text-green-900">
                  {definitief ? 'Het rooster is definitief.' : 'Het rooster is voorlopig gepubliceerd.'}
                </p>
              </div>
              {resultaat.verstuurd ? (
                <p className="text-sm text-neutral-700">
                  {resultaat.aantal === 1 ? '1 persoon heeft' : `${resultaat.aantal} personen hebben`} een e-mail
                  gekregen met het eigen rooster. {mailControleZin(verzendlijstAan, meldtTerug)}
                </p>
              ) : (
                <div className="p-4 rounded-lg bg-amber-50 border border-amber-200">
                  <p className="text-sm text-amber-900">{resultaat.melding}</p>
                  <p className="text-sm text-amber-900 mt-1">
                    Iedereen ziet het rooster wel in de app, via de eigen link.
                  </p>
                </div>
              )}
              {/* Not set up is said once, above: the same reason for both mails. */}
              {roosterbureau?.verstuurd && (
                <p className="text-sm text-neutral-700" data-testid="roosterbureau-resultaat">
                  Het hele rooster is naar het roosterbureau gestuurd.
                </p>
              )}
              {roosterbureau && !roosterbureau.verstuurd && roosterbureau.reden === 'MISLUKT' && (
                <div className="p-4 rounded-lg bg-amber-50 border border-amber-200" data-testid="roosterbureau-resultaat">
                  <p className="text-sm text-amber-900">{roosterbureau.melding}</p>
                  <p className="text-sm text-amber-900 mt-1">
                    Stuur het later opnieuw met de knop Naar het roosterbureau sturen bij Versturen.
                  </p>
                </div>
              )}
            </div>
          )}

          {!resultaat && !validating && checkResult && (
            <div className="space-y-4">
              {/* Status */}
              <div
                className={`p-4 rounded-lg ${
                  bannerTone === 'green'
                    ? 'bg-green-50 border border-green-200'
                    : 'bg-amber-50 border border-amber-200'
                }`}
              >
                <div className="flex items-start gap-3">
                  <span className="text-2xl">{bannerTone === 'green' ? '✓' : '⚠️'}</span>
                  <div>
                    <h3
                      className={`font-semibold ${
                        bannerTone === 'green' ? 'text-green-900' : 'text-amber-900'
                      }`}
                    >
                      {bannerTitle}
                    </h3>
                    {checkResult.issues.length > 0 && (
                      <ul className="mt-2 space-y-1 text-sm text-amber-800">
                        {checkResult.issues.map((issue, i) => (
                          <li key={i}>• {issue}</li>
                        ))}
                      </ul>
                    )}
                  </div>
                </div>
              </div>

              {/* Deliberate overrides - separate from issues above, since
                  these do not block publishing on their own. */}
              {checkResult.warnings.length > 0 && (
                <div className="p-4 rounded-lg bg-amber-50 border border-amber-200">
                  <h3 className="font-semibold text-amber-900">Bewuste uitzonderingen</h3>
                  <p className="text-sm text-amber-800 mt-1">
                    Deze punten houden publiceren niet tegen. Het gaat om handmatige toewijzingen of ruilen
                    die een regel doorbreken. Of om iemand die buiten het streefbereik valt, omdat er niet
                    genoeg diensten of mensen waren. Controleer ze voordat je publiceert.
                  </p>
                  <ul className="mt-2 space-y-1 text-sm text-amber-800">
                    {checkResult.warnings.map((warning, i) => (
                      <li key={i}>• {warning}</li>
                    ))}
                  </ul>
                  <label className="flex items-start gap-2 mt-3 text-sm text-amber-900">
                    <input
                      type="checkbox"
                      checked={overridesConfirmed}
                      onChange={(e) => setOverridesConfirmed(e.target.checked)}
                      className="mt-0.5"
                    />
                    <span>Ik heb deze uitzonderingen gezien en bevestig dat ze bewust zijn.</span>
                  </label>
                </div>
              )}

              {/* Totals */}
              <div className="grid grid-cols-3 gap-3">
                <div className="text-center p-3 bg-neutral-50 rounded">
                  <p className="text-2xl font-bold text-neutral-900">
                    {checkResult.totals.assigned_slots}
                  </p>
                  <p className="text-xs text-neutral-600 mt-1">Diensten ingevuld</p>
                </div>
                <div className="text-center p-3 bg-neutral-50 rounded">
                  <p className="text-2xl font-bold text-neutral-900">
                    {checkResult.totals.total_slots}
                  </p>
                  <p className="text-xs text-neutral-600 mt-1">Diensten totaal</p>
                </div>
                <div className="text-center p-3 bg-neutral-50 rounded">
                  <p className="text-2xl font-bold text-neutral-900">
                    {checkResult.totals.people_affected}
                  </p>
                  <p className="text-xs text-neutral-600 mt-1">Personen</p>
                </div>
              </div>

              {/* Checks */}
              <div className="space-y-2">
                <h4 className="font-semibold text-sm">Controles:</h4>
                <div className="space-y-1">
                  <label className="flex items-center gap-2 text-sm">
                    <span className={checkResult.checks.slots_filled ? 'text-green-700' : 'text-red-700'}>
                      {checkResult.checks.slots_filled ? '✓' : '✗'}
                    </span>
                    Alle diensten ingevuld
                  </label>
                  <label className="flex items-center gap-2 text-sm">
                    <span className={checkResult.checks.no_hard_blocking ? 'text-green-700' : 'text-amber-700'}>
                      {checkResult.checks.no_hard_blocking ? '✓' : '⚠️'}
                    </span>
                    Geen overtredingen van blokkades
                  </label>
                  <label className="flex items-center gap-2 text-sm">
                    <span className={checkResult.checks.window_compliance ? 'text-green-700' : 'text-amber-700'}>
                      {checkResult.checks.window_compliance ? '✓' : '⚠️'}
                    </span>
                    Geen overtredingen van het venster
                  </label>
                  <label className="flex items-center gap-2 text-sm">
                    <span className={checkResult.checks.band_compliance ? 'text-green-700' : 'text-amber-700'}>
                      {checkResult.checks.band_compliance ? '✓' : '⚠️'}
                    </span>
                    Binnen bereik
                  </label>
                </div>
              </div>
            </div>
          )}

          {!resultaat && !validating && checkResult && !hasIssues && !definitief && (
            <div className="mt-4 space-y-1" data-testid="definitief-deadline">
              <label htmlFor="definitief-deadline" className="block text-sm font-semibold text-neutral-900">
                Datum waarop je het rooster definitief maakt
              </label>
              <DatumVeld
                id="definitief-deadline"
                value={definitiefDeadline}
                onChange={setDefinitiefDeadline}
                min={localIsoDate()}
                max={checkResult.definitief_deadline.laatste}
                className="w-44"
              />
              <p className="text-xs text-neutral-600">
                {checkResult.definitief_deadline.uitleg}{' '}
                Tot en met die dag kan iedereen opmerkingen en fouten doorgeven. Dat staat in de mail en in ieders rooster.
                Het rooster wordt niet vanzelf definitief: dat doe je zelf.
              </p>
            </div>
          )}

          {!resultaat && !validating && checkResult && !hasIssues && (
            <div className="mt-4 p-4 rounded-lg bg-blue-50 border border-blue-200" data-testid="mail-waarschuwing">
              {mailKlaar === false ? (
                <p className="text-sm text-blue-900">
                  Er gaat geen e-mail uit, omdat de mail nog niet werkt. Iedereen
                  ziet het rooster wel in de app.
                </p>
              ) : (
                <p className="text-sm text-blue-900">
                  <strong>Let op:</strong> iedereen krijgt meteen een e-mail met het eigen rooster
                  {definitief
                    ? ` en met wat er sinds het voorlopige rooster veranderd is. ${
                        geenRoosterbureau
                          ? 'Het roosterbureau krijgt niets: het e-mailadres ontbreekt. Vul dat eerst in bij Namen en adressen.'
                          : 'Het roosterbureau krijgt direct het hele rooster per e-mail, met elke dienst op een eigen regel.'
                      }`
                    : '.'}
                </p>
              )}
            </div>
          )}

          {error && (
            <div className="bg-red-50 border border-red-200 rounded p-4">
              <p className="text-sm text-red-800">{error}</p>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="border-t p-6 flex gap-3 flex-shrink-0">
          <button
            onClick={onClose}
            disabled={publishing}
            className="flex-1 px-4 py-2 rounded font-medium bg-neutral-200 text-neutral-900 hover:bg-neutral-300 disabled:bg-neutral-100 transition-colors"
          >
            Sluiten
          </button>
          {!resultaat && (
            <button
              onClick={handlePublish}
              disabled={publishing || validating || !canPublish}
              className="flex-1 px-4 py-2 rounded font-medium bg-green-700 text-white hover:bg-green-800 disabled:bg-neutral-400 transition-colors"
            >
              {publishing
                ? 'Bezig...'
                : `${definitief ? 'Definitief maken' : 'Voorlopig publiceren'}${mailKlaar === false ? '' : ' en mailen'}`}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
