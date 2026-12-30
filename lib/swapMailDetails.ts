import { naamInMail } from './verzendlijst';

/**
 * The swap itself, written out for a mail about it.
 *
 * The in-app notification says "Aangeboden: 2027-03-02 (avonddienst)" -
 * fine next to the request in the app, where the rest is on screen. A
 * mail is read on its own, so it says from the reader's own side what they
 * give up and what they get, with the day written out.
 *
 * A mail never names the other side of a swap that hasn't gone through:
 * the planner's flow turns every codenaam it is told about into a real name
 * (lib/verzendlijst.ts `personen`), and a request is anonymous by mail
 * until it is approved, so the colleague can say no without knowing to
 * whom. In the app the colleague sees the requester's codenaam; the requester
 * sees the colleague's once the swap is approved (2.27.0,
 * lib/swapCandidates.ts). Once approved (`goedgekeurd`) the mail names both, and the
 * planner and the roster office get the swap with both names
 * (swapDoorgevenBericht).
 */

const TELLER_LABELS: Record<string, string> = {
  AVOND: 'avonddienst',
  WEEKEND: 'weekenddienst',
  FEESTDAG: 'feestdagdienst',
};

export interface SwapShift {
  datum: string;
  teller: string;
}

/** "maandag 1 maart 2027". The date is a calendar day, so no timezone may shift it. */
export function formatSwapDate(datum: string): string {
  return new Intl.DateTimeFormat('nl-NL', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(new Date(`${datum}T00:00:00Z`));
}

/**
 * The in-app notice of a new swap request: the two days in words, as in the mail (1.1.5). It said
 * "Aangeboden: 2027-03-04 (avonddienst)".
 */
export function ruilverzoekDetails(aangeboden: SwapShift | undefined, gevraagd: SwapShift | undefined): string {
  const regel = (s: SwapShift | undefined) => (s ? `${formatSwapDate(s.datum)} (${TELLER_LABELS[s.teller] ?? s.teller})` : '');
  return `Aangeboden: ${regel(aangeboden)}\nGevraagd: ${regel(gevraagd)}`;
}

function shift(s: SwapShift): string {
  return `${TELLER_LABELS[s.teller] ?? 'dienst'} op ${formatSwapDate(s.datum)}`;
}

export function swapMailDetails(params: {
  /** Who reads this mail. */
  lezer: 'aanvrager' | 'collega';
  aanvrager: string;
  collega: string;
  /** The requester's own shift, which the colleague would take over. */
  aangeboden: SwapShift;
  /** The colleague's shift, which the requester would take over. */
  gevraagd: SwapShift;
  toelichting?: string | null;
  /** The reader would end up with two shifts close together. */
  kortOpElkaar?: boolean;
  /**
   * The swap did not go through (rejected, withdrawn or lapsed): nothing
   * changes, so it is described as what was asked.
   */
  afgewezen?: boolean;
  redenAfwijzing?: string | null;
  /** The swap went through: name both sides. Whether the roosterbureau knows comes under it (lib/meldingMail.ts). */
  goedgekeurd?: boolean;
}): string {
  const aanvrager = params.lezer === 'aanvrager';
  let regels: string[];
  if (params.afgewezen) {
    regels = [
      aanvrager
        ? `Je vroeg je ${shift(params.aangeboden)} te ruilen tegen een ${shift(params.gevraagd)}.`
        : `Je werd gevraagd je ${shift(params.gevraagd)} te ruilen tegen een ${shift(params.aangeboden)}.`,
      'Je rooster blijft zoals het was.',
    ];
  } else if (params.goedgekeurd) {
    const [geeft, krijgt, ander] = aanvrager
      ? [params.aangeboden, params.gevraagd, params.collega]
      : [params.gevraagd, params.aangeboden, params.aanvrager];
    regels = [
      `Jij geeft: je ${shift(geeft)} aan ${ander}`,
      `Jij krijgt: de ${shift(krijgt)} van ${ander}`,
    ];
  } else if (aanvrager) {
    regels = [`Jij geeft: je ${shift(params.aangeboden)}`, `Jij krijgt: een ${shift(params.gevraagd)}`];
  } else {
    regels = [`Jij geeft: je ${shift(params.gevraagd)}`, `Jij krijgt: een ${shift(params.aangeboden)}`];
  }

  const toelichting = params.toelichting?.trim();
  if (toelichting) {
    regels.push('', aanvrager ? `Je toelichting: ${toelichting}` : `Toelichting: ${toelichting}`);
  }
  if (params.kortOpElkaar) {
    regels.push('', 'Let op: na deze ruil heb je twee diensten kort op elkaar.');
  }
  const reden = params.redenAfwijzing?.trim();
  if (reden) regels.push('', `Reden: ${reden}`);
  return regels.join('\n');
}

/**
 * The confirmation of an approved swap goes to one codenaam, the
 * Roosterbureau, with the two who swapped and the Planner in the CC
 * (DOORGEVEN_CC_PLANNER; the two are CC'd by their codenaam). Not
 * participants: the planner adds a row for each of the two fixed codenamen
 * to the flow's sheet, with the roster office's and the planner's address.
 * The app puts no address in a verzendlijst itself, so a forged one can only
 * ever reach people in that sheet.
 */
export const DOORGEVEN_AAN = 'Roosterbureau';
export const DOORGEVEN_CC_PLANNER = 'Planner';

/** In the outcome of an approved swap: their mail left, or it still waits (lib/meldingMail.ts doorgegevenZin). */
export const DOORGEGEVEN = 'Het Roosterbureau en de planner zijn hiervan op de hoogte gebracht.';
export const NOG_NIET_DOORGEGEVEN = 'Het Roosterbureau en de planner hebben hierover nog geen mail gekregen. De app verstuurt die zodra dat kan.';
/** The planner is only in the CC with a contactadres (2.104.0). Without one the mail says nothing about the planner. */
export const DOORGEGEVEN_BUREAU = 'Het Roosterbureau is hiervan op de hoogte gebracht.';
export const NOG_NIET_DOORGEGEVEN_BUREAU = 'Het Roosterbureau heeft hierover nog geen mail gekregen. De app verstuurt die zodra dat kan.';

/**
 * For the planner and the roster office: who does which shift now.
 * Names only the two who swapped (`personen`), so the flow writes both
 * out in full.
 */
export function swapDoorgevenBericht(params: {
  periode: string;
  aanvrager: string;
  collega: string;
  aangeboden: SwapShift;
  gevraagd: SwapShift;
}): { onderwerp: string; tekst: string } {
  // Marked for the flow (2.12.0, lib/verzendlijst.ts naamInMail): this text is only ever a mail.
  const aanvrager = naamInMail(params.aanvrager);
  const collega = naamInMail(params.collega);
  return {
    onderwerp: `Ruil goedgekeurd: ${aanvrager} en ${collega}`,
    tekst: [
      `Er is een ruil goedgekeurd in Dienstrooster, periode ${params.periode}.`,
      '',
      `${aanvrager} neemt de ${shift(params.gevraagd)} over van ${collega}.`,
      `${collega} neemt de ${shift(params.aangeboden)} over van ${aanvrager}.`,
      '',
      'Het rooster in Dienstrooster is al aangepast.',
    ].join('\n'),
  };
}
