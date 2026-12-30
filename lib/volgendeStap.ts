/**
 * "Volgende stap" on the period page of the achterwacht (1.8.0, the planner's wish): one sentence with
 * what the planner does now, and where on the page that is. A signpost, never an action: the button
 * goes to the section or the button that does it. It says only what the app knows for sure, and
 * nothing when it does not (a concept is the wizard's, a status it does not know gets no line).
 *
 * The order is the planner's own: open, invitations, reminders until the deadline, close, generate,
 * fill what stayed empty, voorlopig, definitief.
 */
import { deadlineTekst } from './verzendlijst';
import { deadlinePassed } from './periodInputGate';
import { deadlineVoorbij } from './definitiefDeadline';
import { isoNaarInvoer } from './datumInvoer';
import { localIsoDate } from './localDate';

export type StapDoel = 'uitnodigingen' | 'herinneringen' | 'sluiten' | 'genereren' | 'lege-diensten' | 'na-vertrek' | 'publiceren' | 'definitief';

export interface PeriodeStand {
  status: string;
  deadline: string;
  uitgenodigd_op: string | null;
  gepubliceerd_op: string | null;
  definitief_op: string | null;
  submission_stats: { not_started: number; in_progress: number; confirmed: number };
  /** Empty diensten, null while not known yet. */
  lege_diensten: number | null;
  /** 2.27.0: those from today on. On a definitief roster only they still ask for something. */
  lege_diensten_komend?: number | null;
  /** 2.103.0: diensten from today on, on the name of somebody who does not take part that day (lib/dienstenNaVertrek.ts). */
  diensten_na_vertrek?: number;
  /** Whether the mail is set up, null while not known yet. */
  mail_ingesteld: boolean | null;
  /** 2.9.0: the date the planner means to make it definitief, the staff's deadline for remarks. */
  definitief_deadline?: string | null;
  /** 2.27.0: how many were added after the invitations and never got one (lib/periodProgress.ts). */
  zonder_uitnodiging?: number;
}

export interface VolgendeStap {
  tekst: string;
  doel: StapDoel | null;
  /** What the button says. */
  knop: string | null;
}

const KNOP: Record<StapDoel, string> = {
  uitnodigingen: 'Naar de uitnodigingen',
  herinneringen: 'Naar de herinneringen',
  sluiten: 'Naar Periode sluiten',
  genereren: 'Naar Rooster genereren',
  'lege-diensten': 'Naar Lege diensten aanvullen',
  'na-vertrek': 'Naar het rooster',
  publiceren: 'Naar Voorlopig publiceren',
  definitief: 'Naar Definitief maken',
};

const stap = (tekst: string, doel: StapDoel | null = null): VolgendeStap => ({ tekst, doel, knop: doel ? KNOP[doel] : null });

export function volgendeStap(p: PeriodeStand, nu: Date = new Date()): VolgendeStap | null {
  // 2.103.0: such a dienst looks filled and is not, so it goes before every other step of a roster. It said "Klaar".
  const weg = p.diensten_na_vertrek ?? 0;
  if (weg > 0 && (p.status === 'GEGENEREERD' || p.status === 'GEPUBLICEERD')) {
    return stap(
      weg === 1
        ? '1 dienst staat bij iemand die dan niet meedoet. Geef die aan iemand anders.'
        : `${weg} diensten staan bij iemand die dan niet meedoet. Geef ze aan iemand anders.`,
      'na-vertrek'
    );
  }
  switch (p.status) {
    case 'OPEN': {
      if (!p.uitgenodigd_op) {
        if (p.mail_ingesteld === false) return stap('De uitnodigingen kunnen pas weg als de mail werkt. Bij het onderdeel Versturen staat wat daarvoor nog nodig is.');
        return stap('Verstuur de uitnodigingen. Tot dan weet niemand dat de periode open is.', 'uitnodigingen');
      }
      if (deadlinePassed(p.deadline, nu)) return stap('De deadline is verstreken. Sluit de periode om het rooster te maken.', 'sluiten');
      const { not_started, in_progress, confirmed } = p.submission_stats;
      const totaal = not_started + in_progress + confirmed;
      const open = not_started + in_progress;
      const deadline = deadlineTekst(p.deadline);
      if (totaal > 0 && open === 0) {
        return stap(`Iedereen heeft bevestigd. Sluit de periode nu of wacht tot de deadline van ${deadline}.`, 'sluiten');
      }
      const nieuw = p.zonder_uitnodiging ?? 0;
      if (nieuw > 0 && p.mail_ingesteld !== false) {
        return stap(
          nieuw === 1
            ? '1 deelnemer is na de uitnodigingen toegevoegd en heeft er geen gehad. Stuur die een herinnering, daar staat de persoonlijke link in.'
            : `${nieuw} deelnemers zijn na de uitnodigingen toegevoegd en hebben er geen gehad. Stuur ze een herinnering, daar staat de persoonlijke link in.`,
          'herinneringen'
        );
      }
      const wie =
        open === 1 ? `1 van de ${totaal} deelnemers heeft de voorkeuren nog niet bevestigd.` : `${open} van de ${totaal} deelnemers hebben hun voorkeuren nog niet bevestigd.`;
      // Without mail no reminder can go out (its button is off): the line says so instead of pointing there.
      if (p.mail_ingesteld === false) return stap(`${wie} De deadline is ${deadline}. Herinneringen kunnen pas weg als de mail werkt. Bij het onderdeel Versturen staat wat daarvoor nog nodig is.`);
      return stap(`${wie} De deadline is ${deadline}. Stuur zo nodig een herinnering.`, 'herinneringen');
    }
    case 'GESLOTEN':
      return stap('De periode is gesloten. Maak nu het rooster.', 'genereren');
    case 'GEGENEREERD':
      if (p.lege_diensten === null) return stap('Het rooster is gemaakt. Kijk het na en publiceer het voorlopig.', 'publiceren');
      if (p.lege_diensten > 0) {
        const leeg = p.lege_diensten === 1 ? '1 dienst is nog leeg. Vul die eerst aan.' : `${p.lege_diensten} diensten zijn nog leeg. Vul ze eerst aan.`;
        // Publishing refuses a roster with an empty dienst (lib/publicationCheck.ts). Until 1.10.0 this line
        // offered "of publiceer het rooster met lege diensten", which the app then refused.
        return stap(`${leeg} Publiceren kan pas als elke dienst is ingevuld.`, 'lege-diensten');
      }
      return stap('Het rooster is klaar. Publiceer het voorlopig, zodat iedereen het kan nakijken.', 'publiceren');
    case 'GEPUBLICEERD':
      // 2.27.0: a dienst can lose its person after publishing ("Niemand toewijzen", someone leaving), and this said "Klaar".
      if (p.definitief_op) {
        const leeg = p.lege_diensten_komend ?? null;
        if (leeg === null) return stap('Het rooster is definitief. Ruilen regelen de deelnemers zelf in de app.');
        if (leeg > 0) {
          return stap(
            leeg === 1 ? 'Het rooster is definitief, maar 1 dienst heeft niemand. Vul die in.' : `Het rooster is definitief, maar ${leeg} diensten hebben niemand. Vul ze in.`,
            'lege-diensten'
          );
        }
        return stap('Klaar: er is niets meer te doen. Ruilen regelen de deelnemers zelf in de app.');
      }
      if (p.lege_diensten !== null && p.lege_diensten > 0) {
        const leeg = p.lege_diensten === 1 ? '1 dienst is leeg. Vul die eerst aan.' : `${p.lege_diensten} diensten zijn leeg. Vul ze eerst aan.`;
        return stap(`${leeg} Definitief maken kan pas als elke dienst is ingevuld.`, 'lege-diensten');
      }
      // 2.9.0: the date given when publishing. Passed: the planner makes it definitief, by hand; before it,
      // the date remarks are welcome until. The roster never becomes definitief by itself.
      if (p.definitief_deadline) {
        const datum = isoNaarInvoer(p.definitief_deadline);
        if (deadlineVoorbij(p.definitief_deadline, localIsoDate(nu))) {
          return stap(`De deadline voor opmerkingen (${datum}) is voorbij. Verwerk wat er binnenkwam en maak het rooster definitief.`, 'definitief');
        }
        return stap(`Voorlopig gepubliceerd. Opmerkingen kunnen tot en met ${datum}. Daarna maak je het rooster definitief.`, 'definitief');
      }
      return stap(
        `${p.gepubliceerd_op ? `Voorlopig gepubliceerd sinds ${deadlineTekst(p.gepubliceerd_op)}.` : 'Het rooster is voorlopig gepubliceerd.'} Komen er geen reacties meer, maak het rooster dan definitief.`,
        'definitief'
      );
    default:
      return null;
  }
}
