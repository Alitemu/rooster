'use client';

/**
 * Personal Roster View Component
 *
 * Displays assigned shifts after publication/deadline.
 * Shows balance in human-readable words.
 * Highlights soft-blocked days (prefer-not) that were assigned.
 * Mobile-responsive: a line per dienst, per week.
 * Behind every dienst still to come on a definitief roster a button "Dienst
 * ruilen" opens the swap request with that dienst chosen (2.11.0); the section
 * below only shows the requests ("Ruilverzoeken bekijken").
 */

import { useState, useEffect, useCallback } from 'react';
import { parseISO } from '@/lib/holidays';
import { withBasePath } from '@/lib/basePath';
import { SwapRequestDialog } from './SwapRequestDialog';
import { DeelnemerTab, DeelnemerTabs } from '@/components/DeelnemerTabs';
import { SwapManagementPanel } from './SwapManagementPanel';
import { PreferencesCalendar } from './PreferencesCalendar';
import { ParttimePatternEditor, type ParttimePattern } from './ParttimePatternEditor';
import { AbsenceManager, type Absence } from './AbsenceManager';
import { telwoord } from '@/lib/telwoord';
import { bereikInWoorden } from '@/lib/bereikInWoorden';
import { aantalWachtend, lopendeRuilen, LOPEND_TEKST, wachtHint, type RuilVerzoekLopend } from '@/lib/ruilWachtend';
import { localIsoDate } from '@/lib/localDate';
import { ruilKnop } from '@/lib/ruilKnop';
import { isoNaarInvoer } from '@/lib/datumInvoer';

interface AssignedShift {
  datum: string;
  iso_jaar: number;
  iso_week: number;
  teller: string; // AVOND, WEEKEND, FEESTDAG
}

interface BalanceDisplay {
  counter: string; // Evening, Weekend, Holiday
  assigned: number;
  target_min: number;
  target_max: number;
  message: string; // e.g., "1 fewer evening shifts" or "8 or 9 evening shifts"
  overname?: string | null; // taken over or given by agreement (lib/overnameKeuze.ts)
  fellow?: boolean; // a fellow's weekend (lib/fellows.ts): no target
}

interface SoftBlockViolation {
  datum: string;
  teller: string;
  date_str: string;
}

interface Props {
  personId: string;
  periodId: string;
  assignedShifts: AssignedShift[];
  balances: BalanceDisplay[];
  softBlockViolations?: SoftBlockViolation[];
  // A hard block (ABSOLUUT) the planner knowingly overrode by hand - a
  // materially different situation from softBlockViolations (LIEVER_NIET,
  // never a hard rule to begin with), so shown as its own, more urgent
  // notice rather than folded into the same list.
  blockedOverrideViolations?: SoftBlockViolation[];
  /** Reload the roster itself - an approved swap moves shifts. */
  onRosterChanged?: () => void;
  /** Swapping only on a definitief roster: a voorlopig one says why not, and where to report what is wrong. */
  definitief?: boolean;
}

interface WeekGroup {
  isoJaar: number;
  isoWeek: number;
  shifts: string[];
}

export function PersonalRosterView({
  personId,
  periodId,
  assignedShifts,
  balances,
  softBlockViolations = [],
  blockedOverrideViolations = [],
  onRosterChanged,
  definitief = true,
}: Props) {
  // The preferences tab only reads (2.17.0): nothing to report back.
  const geenWijziging = useCallback(() => {}, []);
  // Deeltijd and afwezigheid, read only in the same tab (2.18.0): what blocked days, next to the calendar.
  const [deeltijd, setDeeltijd] = useState<ParttimePattern[] | null>(null);
  const [afwezig, setAfwezig] = useState<Absence[] | null>(null);
  useEffect(() => {
    fetch(withBasePath(`/api/person/${personId}/parttime-patterns`))
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => setDeeltijd(data?.data ?? null))
      .catch(() => setDeeltijd(null));
    fetch(withBasePath(`/api/person/${personId}/absences?period_id=${periodId}`))
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => setAfwezig(data?.data ?? null))
      .catch(() => setAfwezig(null));
  }, [personId, periodId]);
  // The planner's contact address, set by the beheerder: where to report a mistake in a voorlopig roster,
  // and where to go with a question about any roster (audit per role R-05, 1.7.0: it was read only for a
  // voorlopig one, while "Vragen over je rooster?" named no address at all).
  const [contactPlanner, setContactPlanner] = useState<string | null>(null);
  useEffect(() => {
    fetch(withBasePath(`/api/person/${personId}/swap-contacts`))
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => data?.success && setContactPlanner(data.data.planner ?? null))
      .catch(() => {});
  }, [personId]);
  const plannerAdres = contactPlanner ? (
    <>
      {' ('}
      <a className="underline font-medium break-all" href={`mailto:${contactPlanner}`}>
        {contactPlanner}
      </a>
      {')'}
    </>
  ) : null;
  const [weekView, setWeekView] = useState<Map<string, WeekGroup>>(new Map());
  // The dienst whose "Dienst ruilen" was pressed: the dialog opens with it chosen (2.11.0).
  const [ruilDienst, setRuilDienst] = useState<{ datum: string; teller: string } | null>(null);
  // 'vertraagd': created, but the mail to the colleague follows later.
  const [swapSuccessMessage, setSwapSuccessMessage] = useState<'ok' | 'vertraagd' | null>(null);
  // The row whose "Dienst ruilen" was pressed last (2.12.0): the confirmation shows there, where the eye is, not at
  // the top of the card out of sight. Its live region is on the page from the click on, before the words come.
  const [bevestigRij, setBevestigRij] = useState<string | null>(null);
  const [swapListRefreshKey, setSwapListRefreshKey] = useState(0);
  // A colleague's request that waits for an answer (1.5.0): the header of "Ruilverzoeken bekijken" says so,
  // so it is not out of sight with nothing pointing at it. Read here as well, so the header says it before the
  // list has loaded; the list then reports every change (onWachtend below).
  // The same list marks the diensten in an open request (2.12.0, lib/ruilWachtend.ts lopendeRuilen).
  const [verzoeken, setVerzoeken] = useState<RuilVerzoekLopend[]>([]);
  const wachtend = aantalWachtend(verzoeken, personId);
  const lopend = lopendeRuilen(verzoeken, personId);
  useEffect(() => {
    if (!definitief) return;
    let actueel = true;
    fetch(withBasePath(`/api/person/${personId}/swap-requests?period_id=${periodId}`))
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (!actueel || !data?.success) return;
        setVerzoeken(data.data.swap_requests as RuilVerzoekLopend[]);
      })
      .catch(() => {});
    return () => {
      actueel = false;
    };
  }, [definitief, personId, periodId]);

  // Group shifts by ISO week - keyed on (iso_jaar, iso_week) together, not
  // iso_week alone: a period spanning a year boundary (e.g. October to
  // March) reuses week numbers 1-12 from the new year right after week
  // 40-52 of the old one, so week alone can't tell two different weeks
  // apart or sort them correctly (a plain numeric sort put January before
  // December).
  useEffect(() => {
    const grouped = new Map<string, WeekGroup>();

    for (const shift of assignedShifts) {
      const key = `${shift.iso_jaar}-${shift.iso_week}`;
      if (!grouped.has(key)) {
        grouped.set(key, { isoJaar: shift.iso_jaar, isoWeek: shift.iso_week, shifts: [] });
      }
      grouped.get(key)!.shifts.push(`${shift.datum}/${shift.teller}`);
    }

    setWeekView(grouped);
  }, [assignedShifts]);

  // A dienst today or later can be swapped, only on a definitief roster; one already past gets the button grey (lib/ruilKnop.ts).
  const vandaag = localIsoDate();
  const knopVoor = (datum: string) => ruilKnop(datum, definitief, vandaag);

  // Map counter type to display name
  const counterDisplayName: Record<string, string> = {
    AVOND: 'Avond',
    WEEKEND: 'Weekend',
    FEESTDAG: 'Feestdag',
  };

  const counterPluralLower: Record<string, string> = {
    AVOND: 'avonddiensten',
    WEEKEND: 'weekenddiensten',
    FEESTDAG: 'feestdagdiensten',
  };

  const counterSingularLower: Record<string, string> = {
    AVOND: 'avonddienst',
    WEEKEND: 'weekenddienst',
    FEESTDAG: 'feestdagdienst',
  };

  // The range in the planner's words (lib/bereikInWoorden.ts, 2.1.0): "ongeveer 3 avonddiensten" stood next
  // to "2 avonddiensten toegewezen" and read as a shortfall (audit per role 2.0.2, R2-01).
  const targetLabel = (balance: BalanceDisplay): string =>
    bereikInWoorden(
      balance.target_min,
      balance.target_max,
      counterSingularLower[balance.counter] || balance.counter.toLowerCase(),
      counterPluralLower[balance.counter] || balance.counter.toLowerCase()
    );

  const softBlockSet = new Set(
    softBlockViolations.map((v) => `${v.datum}/${v.teller}`)
  );
  const blockedOverrideSet = new Set(
    blockedOverrideViolations.map((v) => `${v.datum}/${v.teller}`)
  );

  return (
    // Three tabs (2.15.0; foldable sections from 0.110.0 until then): the roster, the swapping and, since 2.17.0,
    // the preferences to read, as the AIOS's page has them (the planner's wish). The roster chosen from the start
    // (2.1.0, R2-02): the page and the mail say "kijk je diensten goed na".
    <DeelnemerTabs
      begin="rooster"
      tabs={[
        { sleutel: 'rooster', titel: 'Jouw rooster' },
        { sleutel: 'ruilen', titel: 'Ruilverzoeken bekijken', hint: wachtHint(wachtend) },
        { sleutel: 'voorkeuren', titel: 'Voorkeuren' },
      ]}
    >
    <DeelnemerTab sleutel="rooster" testId="deelnemer-sectie-rooster" printOpen>
    <div className="space-y-8">
      {/* Header */}
      <div>
        <p className="text-neutral-600">
          Toegewezen diensten voor deze periode, op basis van je voorkeuren en beschikbaarheid
        </p>
      </div>

      {/* Balance summary */}
      <div className="card p-6 space-y-4">
        <h3 className="font-bold text-lg">Overzicht saldo</h3>
        <div className="space-y-3">
          {balances.map((balance) => (
            <div key={balance.counter} className="flex items-start gap-4 pb-3 border-b last:border-b-0">
              <div className="font-semibold text-neutral-800 w-24">
                {counterDisplayName[balance.counter] || balance.counter}
              </div>
              <div className="flex-1">
                <p className="text-neutral-900 font-medium mb-1">
                  {balance.message}
                </p>
                <p className="text-xs text-neutral-600">
                  {balance.fellow
                    ? 'n.v.t. (fellow)'
                    : balance.target_max <= 0
                      ? `Je hoeft deze periode geen ${counterPluralLower[balance.counter] || balance.counter.toLowerCase()} te doen.`
                      : `Je streefbereik is ${targetLabel(balance)}.`}
                </p>
                {balance.overname && <p className="text-xs text-neutral-600">{balance.overname}.</p>}
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* Overruled hard-block warning - shown before the softer "liever
          niet" notice below since this is the more urgent of the two: it
          was supposed to be impossible, and the planner made a deliberate
          exception (see manual-assign's BLOCKED_OVERRIDE/PARTTIME_OVERRIDE). */}
      {blockedOverrideViolations.length > 0 && (
        <div className="card p-4 bg-red-50 border-2 border-red-300">
          <div className="flex gap-3">
            <span className="text-xl">🚫</span>
            <div>
              <p className="font-semibold text-red-900">
                Ingedeeld op een dag die je had geblokkeerd
              </p>
              <p className="text-sm text-red-800 mt-1">
                De planner heeft je bewust ingedeeld op{' '}
                {telwoord(blockedOverrideViolations.length, 'dag', 'dagen')} die je had geblokkeerd. Neem contact op met de planner
                {plannerAdres} als dit niet klopt.
              </p>
              <ul className="text-sm text-red-800 mt-2 space-y-1">
                {blockedOverrideViolations.slice(0, 5).map((v) => (
                  <li key={`${v.datum}-${v.teller}`}>
                    • {v.date_str} ({counterDisplayName[v.teller]})
                  </li>
                ))}
                {blockedOverrideViolations.length > 5 && (
                  <li>• ... en {blockedOverrideViolations.length - 5} meer</li>
                )}
              </ul>
            </div>
          </div>
        </div>
      )}

      {/* Soft-block violations warning */}
      {softBlockViolations.length > 0 && (
        <div className="card p-4 bg-amber-50 border border-amber-200">
          <div className="flex gap-3">
            <span className="text-xl">⚠️</span>
            <div>
              <p className="font-semibold text-amber-900">
                Ingedeeld op dagen met voorkeur "liever niet"
              </p>
              <p className="text-sm text-amber-800 mt-1">
                Je bent ingedeeld op {telwoord(softBlockViolations.length, 'dag', 'dagen')} die je hebt
                gemarkeerd als "liever niet":
              </p>
              <ul className="text-sm text-amber-800 mt-2 space-y-1">
                {softBlockViolations.slice(0, 5).map((v) => (
                  <li key={`${v.datum}-${v.teller}`}>
                    • {v.date_str} ({counterDisplayName[v.teller]})
                  </li>
                ))}
                {softBlockViolations.length > 5 && (
                  <li>• ... en {softBlockViolations.length - 5} meer</li>
                )}
              </ul>
            </div>
          </div>
        </div>
      )}

      {/* Shifts by week: a line per dienst (2.11.0), with "Dienst ruilen" behind it. Seven tiny cells a week
          had no room for a button at 375 pixels. */}
      <div className="card p-4 sm:p-6">
        <h3 className="font-bold text-lg mb-4">Diensten per week</h3>
        {/* max-w: on a wide screen "Dienst ruilen" stays near its dienst, not at the far edge of the card (2.12.0). */}
        <div className="space-y-4 max-w-2xl">
          {Array.from(weekView.values())
            .sort((a, b) => a.isoJaar * 100 + a.isoWeek - (b.isoJaar * 100 + b.isoWeek))
            .map((group) => (
              <div key={`${group.isoJaar}-${group.isoWeek}`} className="border-b pb-4 last:border-b-0">
                <h4 className="font-semibold text-neutral-800 mb-2">Week {group.isoWeek}</h4>
                <ul className="space-y-2" data-testid="mijn-diensten">
                  {group.shifts.map((shift) => {
                    const [datum, teller] = shift.split('/');
                    const date = parseISO(datum);
                    const dayName = ['Zo', 'Ma', 'Di', 'Wo', 'Do', 'Vr', 'Za'][date.getDay()];
                    const maand = ['jan', 'feb', 'mrt', 'apr', 'mei', 'jun', 'jul', 'aug', 'sep', 'okt', 'nov', 'dec'][
                      date.getMonth()
                    ];
                    const isBlockedOverride = blockedOverrideSet.has(shift);
                    const isSoftBlocked = softBlockSet.has(shift);
                    const ruil = lopend.get(shift);

                    return (
                      <li
                        key={shift}
                        data-datum={datum}
                        className={`rounded px-3 py-2 text-sm ${
                          isBlockedOverride
                            ? 'bg-red-100 border-2 border-red-400'
                            : isSoftBlocked
                              ? 'bg-amber-100 border border-amber-300'
                              : 'bg-blue-50 border border-blue-300'
                        }`}
                      >
                        {/* One line: the dienst with its button beside it (2.12.1: a row that could wrap put the button
                            under the date at 375 pixels). The confirmation goes under the line, not in it. */}
                        <div className="flex items-center justify-between gap-2">
                        <span className="min-w-0">
                          <span className="font-bold text-neutral-900">
                            {dayName} {date.getDate()} {maand}
                          </span>{' '}
                          <span className="text-neutral-800">{counterSingularLower[teller] ?? teller.toLowerCase()}</span>
                          {/* In words too, not in colour alone: on paper and for whoever cannot tell the colours apart. */}
                          {isBlockedOverride && <span className="block text-xs text-red-900">Geblokkeerde dag, toch ingedeeld</span>}
                          {!isBlockedOverride && isSoftBlocked && <span className="block text-xs text-amber-900">Liever niet</span>}
                          {/* An open request on this dienst (2.12.0): in words, so the row says it without the list. */}
                          {ruil && (
                            <span className="block text-xs font-medium text-neutral-900" data-testid="ruil-lopend" data-soort={ruil}>
                              ⇄ {LOPEND_TEKST[ruil]}
                            </span>
                          )}
                        </span>
                        {knopVoor(datum) === 'RUILEN' && (
                          <button
                            type="button"
                            onClick={() => {
                              setSwapSuccessMessage(null);
                              setBevestigRij(shift);
                              setRuilDienst({ datum, teller });
                            }}
                            aria-label={`Dienst ruilen: ${isoNaarInvoer(datum)}, ${counterSingularLower[teller] ?? teller.toLowerCase()}`}
                            className="shrink-0 px-3 py-1.5 rounded font-medium bg-blue-600 text-white hover:bg-blue-700 transition-colors print:hidden"
                          >
                            Dienst ruilen
                          </button>
                        )}
                        {/* Past: the same button, grey and unusable, with the reason under it in words (2.12.0). */}
                        {knopVoor(datum) === 'GEWEEST' && (
                          <span className="shrink-0 flex flex-col items-end gap-0.5 print:hidden" data-testid="ruilen-geweest">
                            <button
                              type="button"
                              disabled
                              aria-label={`Dienst ruilen: ${isoNaarInvoer(datum)}, ${counterSingularLower[teller] ?? teller.toLowerCase()}, kan niet meer: al geweest`}
                              className="px-3 py-1.5 rounded font-medium bg-neutral-200 text-neutral-500 border border-dashed border-neutral-400 cursor-not-allowed"
                            >
                              Dienst ruilen
                            </button>
                            <span className="text-xs text-neutral-600">Al geweest</span>
                          </span>
                        )}
                        </div>
                        {/* Not on paper (2.12.1): a confirmation is for the screen, it is no part of the roster. */}
                        {bevestigRij === shift && (
                          <div role="status" className="print:hidden" data-testid="ruil-bevestiging">
                            {swapSuccessMessage && (
                              <div className="mt-2 bg-green-50 border border-green-200 rounded-lg p-3 text-sm text-green-800">
                                Ruilverzoek aangemaakt. Je ziet het bij Ruilverzoeken bekijken.
                                {swapSuccessMessage === 'vertraagd' && (
                                  <p className="mt-1 text-amber-900">
                                    Er kan op dit moment geen mail verstuurd worden. Je collega ziet het verzoek wel in de app.
                                    De mail gaat alsnog zodra het versturen weer werkt.
                                  </p>
                                )}
                              </div>
                            )}
                          </div>
                        )}
                      </li>
                    );
                  })}
                </ul>
              </div>
            ))}
        </div>
      </div>

      {/* Help text */}
      <div className="bg-neutral-50 p-4 rounded text-sm text-neutral-600 space-y-2">
        <p data-testid="vragen-rooster">
          Vragen over je rooster? Neem contact op met de planner{plannerAdres}.
        </p>
      </div>
    </div>
    </DeelnemerTab>

    <DeelnemerTab sleutel="ruilen" testId="deelnemer-sectie-ruilen" nietOpPapier>
    {/* Only the requests (2.11.0): a new one starts at "Dienst ruilen" behind a dienst in Jouw rooster. Not on
        paper: a printed roster is for reading, the buttons do nothing there. */}
    <div className="space-y-4 print:hidden">
      {!definitief ? (
        <p className="text-sm text-neutral-800" data-testid="ruilen-voorlopig">
          Ruilen kan pas als het rooster definitief is. Klopt er iets niet in je voorlopige rooster? Meld dat bij de planner
          {contactPlanner ? (
            <>
              {': mail naar '}
              <a className="underline font-medium break-all" href={`mailto:${contactPlanner}`}>
                {contactPlanner}
              </a>
              .
            </>
          ) : (
            '.'
          )}
        </p>
      ) : (
        <>
          <p className="text-sm text-neutral-600">
            Een dienst ruilen? Klik bij Jouw rooster op Dienst ruilen achter die dienst.
          </p>
          <SwapManagementPanel
            personId={personId}
            periodId={periodId}
            refreshKey={swapListRefreshKey}
            onSwapsChanged={onRosterChanged}
            onVerzoeken={setVerzoeken}
          />
        </>
      )}
    </div>
    </DeelnemerTab>

    <DeelnemerTab sleutel="voorkeuren" testId="deelnemer-sectie-voorkeuren">
    {/* What was entered, to read only (2.17.0): the roster is published, so the routes refuse a change anyway
        (lib/periodInputGate.ts); the calendar shows no buttons that would only fail. */}
    <div className="space-y-3" data-testid="voorkeuren-alleen-lezen">
      <p className="text-sm text-neutral-700">
        Dit heb je voor deze periode ingevuld. Wijzigen kan niet meer, want het rooster is gepubliceerd.
      </p>
      <PreferencesCalendar
        personId={personId}
        periodId={periodId}
        readOnly
        onPreferencesChange={geenWijziging}
        onCoverageUpdate={geenWijziging}
      />
      {deeltijd && (
        <div data-testid="deeltijd-alleen-lezen">
          <ParttimePatternEditor personId={personId} patterns={deeltijd} defaultVanaf="" defaultTot="" readOnly onPatternsChange={geenWijziging} />
        </div>
      )}
      {afwezig && (
        <div data-testid="afwezigheid-alleen-lezen">
          <AbsenceManager personId={personId} periodId={periodId} absences={afwezig} readOnly onAbsencesChange={geenWijziging} />
        </div>
      )}
    </div>
    </DeelnemerTab>

      {/* Swap Request Dialog */}
      <SwapRequestDialog
        personId={personId}
        periodId={periodId}
        isOpen={ruilDienst !== null}
        voorgekozen={ruilDienst}
        onClose={() => setRuilDienst(null)}
        onSuccess={({ mailVertraagd, aangeboden }) => {
          setRuilDienst(null);
          // Another dienst chosen in the dialog than the one whose button opened it: the confirmation goes there.
          if (aangeboden) setBevestigRij(`${aangeboden.datum}/${aangeboden.teller}`);
          setSwapListRefreshKey((k) => k + 1);
          setSwapSuccessMessage(mailVertraagd ? 'vertraagd' : 'ok');
          // Longer when there is more to read.
          setTimeout(() => setSwapSuccessMessage(null), mailVertraagd ? 15000 : 5000);
        }}
      />
    </DeelnemerTabs>
  );
}
