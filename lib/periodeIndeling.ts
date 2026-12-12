/**
 * The new layout of the period page of the achterwacht (1.9.0, the planner's wish; the accordion stays
 * the default until 2.0.0): the sections as a list on the left in four groups, one shown at a time on
 * the right, the status on top as now. Each section has its own address, so the browser's back button
 * steps back and a link can point to one. On a phone the list comes first and a tap opens the section.
 *
 * Since 2.0.0 the new layout is the layout, for every planner and beheerder; the accordion was out of
 * sight then and is gone since 2.7.0 (the planner's wish). Below 1100 px the list is a menu behind a
 * button (1.10.0, the planner's wish), where two columns left the tables too little room.
 *
 * 1.12.0 (the planner's wish, after sketches on the real page): what stood above the sections (the
 * period's dates, deadline, streefbereik, status and its buttons, the notices) is a section of its own,
 * "Periode", on top of the list. On a laptop that block took the whole first screen and on a phone more.
 * The blue bar names the period and its status, the list stands all the way left under that bar, and on
 * a narrow screen its button is in the bar. Only Volgende stap stays above the section.
 *
 * 2.13.0 (the planner's choice out of six proposals): the period and its roster on top under no heading,
 * the work around them in three groups (Deelnemers, Instellen, Delen), and "Exporteren & communicatie"
 * split in Versturen and Downloads: one section held ten buttons of two kinds. Mailinstellingen left the
 * period: the beheerder has it on the start page, and the notice in "Periode" opens it when the mail is
 * not set. tests/e2e/indeling-behoud.e2e.ts checks that no button or text went missing.
 *
 * Pure: components/PlannerDashboard.tsx and components/PeriodeOnderdelen.tsx render it.
 */
import type { StapDoel } from './volgendeStap';
import { kanSaldoWijzigen } from './saldoWijzigen';
import { voorafNaam } from './vooraf';
import { telwoord } from './telwoord';

export type OnderdeelSleutel =
  | 'periode'
  | 'importcorrecties'
  | 'overloop'
  | 'vooraf'
  | 'personeel'
  | 'personeelbeheren'
  | 'versturen'
  | 'downloads'
  | 'links'
  | 'voorstellen'
  | 'rooster';

/** The period itself: first in the list, and the section of a button that changes the status (1.12.0). */
export const BOVENAAN: OnderdeelSleutel = 'periode';

/** On top of the list, under no heading: the period, its roster and the suggestions for it (2.13.0). */
export const BOVEN: readonly OnderdeelSleutel[] = [BOVENAAN, 'rooster', 'voorstellen'];

/** The groups under it (2.13.0). */
export const GROEPEN: ReadonlyArray<{ naam: string; onderdelen: readonly OnderdeelSleutel[] }> = [
  { naam: 'Deelnemers', onderdelen: ['personeel', 'personeelbeheren', 'links'] },
  { naam: 'Instellen', onderdelen: ['importcorrecties', 'overloop', 'vooraf'] },
  { naam: 'Delen', onderdelen: ['versturen', 'downloads'] },
];

/** The address of each section (?onderdeel=...), in Dutch words. */
export const ADRES: Record<OnderdeelSleutel, string> = {
  periode: 'periode',
  importcorrecties: 'import-en-correcties',
  overloop: 'eerdere-toewijzingen',
  vooraf: 'vooraf-invullen',
  personeel: 'status-voorkeuren',
  personeelbeheren: 'personeel-beheren',
  versturen: 'versturen',
  downloads: 'downloads',
  links: 'persoonlijke-links',
  voorstellen: 'herverdeling',
  rooster: 'dienstrooster',
};

/** Addresses of sections that were split or renamed: a bookmark still opens where it pointed (2.13.0). */
const OUD_ADRES: Record<string, OnderdeelSleutel> = { exporteren: 'versturen' };

export function sleutelUitAdres(adres: string | null): OnderdeelSleutel | null {
  if (!adres) return null;
  if (OUD_ADRES[adres]) return OUD_ADRES[adres];
  const gevonden = (Object.keys(ADRES) as OnderdeelSleutel[]).find((k) => ADRES[k] === adres);
  return gevonden ?? null;
}

/**
 * The section shown when none is chosen: where Volgende stap points (lib/volgendeStap.ts), so the page
 * opens where the work is. A step whose button changes the status (sluiten, genereren, publiceren,
 * definitief) shows what it is about: the preferences before closing, the roster after. Its button is in
 * the section "Periode" (1.12.0), one click away through Volgende stap: the planner looks before deciding.
 */
export function startOnderdeel(doel: StapDoel | null | undefined, status: string): OnderdeelSleutel {
  switch (doel) {
    case 'uitnodigingen':
    case 'herinneringen':
      return 'versturen';
    case 'lege-diensten':
      return 'vooraf';
    case 'sluiten':
      return 'personeel';
    case 'genereren':
    case 'publiceren':
    case 'definitief':
      return 'rooster';
    default:
      return status === 'GEGENEREERD' || status === 'GEPUBLICEERD' ? 'rooster' : 'personeel';
  }
}

/**
 * The section of a next step's button in the new layout: its own, or "Periode" for a button that changes
 * the status (those stood in the header and the action row above the sections until 1.12.0).
 */
export function onderdeelVanStap(eigen: OnderdeelSleutel | undefined): OnderdeelSleutel {
  return eigen ?? BOVENAAN;
}

/** The section on screen: the chosen one when it is there, else the start, else the first there is. */
export function actiefOnderdeel(gekozen: OnderdeelSleutel | null, start: OnderdeelSleutel, zichtbaar: ReadonlySet<OnderdeelSleutel>): OnderdeelSleutel {
  if (gekozen && zichtbaar.has(gekozen)) return gekozen;
  if (zichtbaar.has(start)) return start;
  for (const k of [...BOVEN, ...GROEPEN.flatMap((g) => g.onderdelen)]) if (zichtbaar.has(k)) return k;
  return start;
}

/** How far the roster is: nothing yet, partly by hand, or made by the solver. */
export type RoosterStand = 'LEEG' | 'HANDMATIG_DEELS' | 'AUTOMATISCH';

export function roosterStand(status: string, toewijzingen: number): RoosterStand {
  if (status === 'GEGENEREERD' || status === 'GEPUBLICEERD') return 'AUTOMATISCH';
  return toewijzingen > 0 ? 'HANDMATIG_DEELS' : 'LEEG';
}

export const ROOSTER_TITEL: Record<RoosterStand, string> = {
  LEEG: 'Dienstrooster (nog niet ingevuld)',
  HANDMATIG_DEELS: 'Dienstrooster (handmatig deels ingevuld)',
  AUTOMATISCH: 'Dienstrooster (automatisch ingevuld)',
};

/** What the list of sections is made of: the period's status and the few counts its summaries name. */
export interface OnderdelenInvoer {
  status: string;
  /** The status in words, as in the blue bar (lib/statusLabels.ts periodeStatusTekst). */
  statusTekst: string;
  /** Notices waiting in "Periode": mail not going out, large differences. */
  meldingen: number;
  /** Empty diensten, null while not known. */
  legeDiensten: number | null;
  totaalPersonen: number;
  stats: { confirmed: number; in_progress: number; not_started: number };
  beheerder: boolean;
  /** Suggestions for herverdeling, null while not known. */
  voorstellen: number | null;
  toewijzingen: number;
}

export type OnderdelenOverzicht = Record<OnderdeelSleutel, { titel: string; hint?: string; zichtbaar: boolean }>;

/**
 * Every section's title, summary and whether it is there (2.7.0: one place, for the period page and the
 * pages behind it, which show the same list since 2.7.0). Until then the period page worked it out itself.
 */
export function periodeOnderdelen(i: OnderdelenInvoer): OnderdelenOverzicht {
  const naStart = ['OPEN', 'GESLOTEN', 'GEGENEREERD', 'GEPUBLICEERD'].includes(i.status);
  return {
    periode: {
      titel: 'Periode',
      hint: `${i.statusTekst.toLowerCase()}${i.meldingen > 0 ? ` · ${telwoord(i.meldingen, 'melding', 'meldingen')}` : ''}`,
      zichtbaar: true,
    },
    importcorrecties: {
      titel: 'Import en correcties',
      hint: kanSaldoWijzigen(i.status) ? 'kan tot het genereren' : 'alleen vóór het genereren',
      zichtbaar: naStart,
    },
    overloop: { titel: 'Eerdere toewijzingen', zichtbaar: naStart },
    vooraf: {
      titel: voorafNaam(i.status),
      hint:
        i.legeDiensten === null
          ? undefined
          : i.legeDiensten === 0
            ? 'alles ingevuld'
            : `${i.legeDiensten} dienst${i.legeDiensten === 1 ? '' : 'en'} nog niet ingevuld`,
      zichtbaar: naStart,
    },
    personeel: {
      titel: 'Status voorkeuren',
      hint: `${telwoord(i.totaalPersonen, 'persoon', 'personen')} · ${i.stats.confirmed} bevestigd, ${i.stats.in_progress} bezig, ${i.stats.not_started} niet begonnen`,
      zichtbaar: true,
    },
    personeelbeheren: { titel: 'Personeel beheren', zichtbaar: true },
    versturen: {
      titel: 'Versturen',
      hint: 'uitnodigingen en herinneringen',
      zichtbaar: true,
    },
    downloads: {
      titel: 'Downloads',
      // Importing is the beheerder's, until the roster is generated (components/PreferencesImportDialog.tsx).
      hint: `statusrapport, voorkeuren, rooster, geschiedenis${i.beheerder && !['GEGENEREERD', 'GEPUBLICEERD'].includes(i.status) ? ', voorkeuren importeren' : ''}`,
      zichtbaar: true,
    },
    links: { titel: 'Persoonlijke links', hint: 'uitgegeven links en intrekken', zichtbaar: i.beheerder },
    voorstellen: {
      titel: 'Voorstellen voor herverdeling',
      hint: i.voorstellen ? `${i.voorstellen} voorstel${i.voorstellen === 1 ? '' : 'len'}` : undefined,
      zichtbaar: i.toewijzingen > 0 && i.voorstellen !== 0,
    },
    rooster: { titel: ROOSTER_TITEL[roosterStand(i.status, i.toewijzingen)], zichtbaar: naStart },
  };
}

/** The sections in the list: those there, Voorstellen only with something in it (it is mounted before that, to count). */
export function onderdelenInLijst(onderdelen: OnderdelenOverzicht, voorstellen: number | null): Set<OnderdeelSleutel> {
  return new Set(
    (Object.keys(onderdelen) as OnderdeelSleutel[]).filter((k) => onderdelen[k].zichtbaar && (k !== 'voorstellen' || Boolean(voorstellen)))
  );
}
