/**
 * Publishing the AIOS's roster (docs/aios-rooster.md, step 4d, K5): as the
 * achterwacht's, in two steps. Voorlopig: the period becomes GEPUBLICEERD,
 * what was published is kept (voorlopig_rooster_json) and every AIOS gets
 * their own diensten by mail to check. Definitief: by hand, never a timer;
 * every AIOS gets their final diensten with what changed for them since.
 * In between the planner corrects by hand, with a reason (lib/aiosHandmatig.ts).
 * "Publicatie intrekken" takes it back to gegenereerd: for a roster
 * published by mistake, and only until a dienst of it has been (2.27.0,
 * aiosDienstenGeweest): from there it could be made again or emptied, with
 * other names on diensten that were done.
 *
 * The check before each step: an empty dienst stops it (D2: the planner
 * fills it by hand first); a hard rule the roster breaks (a change by hand)
 * and a dienstpercentage above 25% (G6) are warnings, published only when
 * the planner confirms them.
 *
 * The AIOS's own copy of lib/publication.ts, not a change to it
 * (docs/development/diensten.md, "Copied, not changed"): the same columns
 * of schedule_period, its own mail through the AIOS's flow
 * (lib/aiosMail.ts), its own words. The mail goes after the commit: one
 * that can't be sent is reported back, never a reason to undo it. A
 * withdrawal is mailed too (2.32.0): to whom the roster was mailed, and to
 * the roosterbureau when it has the roster. Each step also puts a notice in
 * their Meldingen.
 *
 * Once definitief the roosterbureau gets the whole roster in a mail of its
 * own, a line per dienst (2.10.0, as text since 2.11.0,
 * mailAiosRoosterbureau): right after "Definitief maken" and by hand from
 * the period page.
 */

import { roosterVan } from '@/lib/aiosRoosterVan';
import { db } from '@/db/client';
import { AIOS_LINK_WAARSCHUWING, aiosContactZin, aiosNaamInMail, buildVerzendlijst, verzendlijstPersonen, type VerzendlijstBericht } from '@/lib/aiosVerzendlijst';
import { verstuurAiosVerzendlijst, aiosMailIngesteld, aiosContactAdres } from '@/lib/aiosMail';
import { AIOS_LINK_VERVANGT, aiosDeelnemers, aiosLinkGrens, aiosMailBasisUrl, aiosPersoonlijkeLink, type AiosUitnodigPeriode } from '@/lib/aiosUitnodigen';
import { laadAiosRooster, type AiosRooster } from '@/lib/aiosRooster';
import { AIOS_GENERATIE_LOOPT, aiosGeneratieLoopt } from '@/lib/aiosGenereren';
import { KWARTALEN_WOORD, PERCENTAGE_GRENS } from '@/lib/aiosFte';
import { writeAuditLog } from '@/lib/auditLog';
import { aiosPeriodeInOnderwerp, formatSwapDate, periodStatusLabel } from '@/lib/aiosTeksten';
import { BLOK_VORM_LABELS } from '@/lib/aiosDiensten';
import { DOORGEVEN_AAN, meldAiosRuilenIngetrokken, trekAlleOpenAiosRuilenIn, type IngetrokkenRuil } from '@/lib/aiosRuilen';
import { aiosRoosterTekst, type AiosRoosterTekst } from '@/lib/aiosRoosterTekst';
import { aiosIsDefinitief } from '@/lib/aiosDefinitief';
import { VORIG_KWARTAAL_CODE, vorigKwartaalOpen } from '@/lib/aiosPeriodVolgorde';
import { localIsoDate } from '@/lib/localDate';
import { aiosHuidigeIndeling, aiosRoosterbureauStand, legAiosHeleStandVast, wisAiosStand } from '@/lib/aiosRoosterbureauStand';
import { meldAios } from '@/lib/aiosMeldingen';
import { schrapAiosNaIntrekken } from '@/lib/aiosRuilMail';
import { aiosVoorlopigeMailOpen } from '@/lib/aiosVerzending';

export interface AiosGepubliceerd {
  person_id: string;
  dienst_id: string;
  datum: string;
  code: string;
}

const CODE_NAAM: Record<string, string> = {
  UD: 'uitloopdienst',
  DD: 'dagdienst',
  AD: 'avonddienst',
  ADW: 'avonddienst weekend',
  ND: 'nachtdienst',
};

const procent = (x: number) => `${(x * 100).toLocaleString('nl-NL', { maximumFractionDigits: 1 })}%`;
const datumKort = (d: string) =>
  new Date(`${d}T12:00:00`).toLocaleDateString('nl-NL', { weekday: 'short', day: 'numeric', month: 'short' });

/** Every dienst with its AIOS, by date. */
export function aiosMomentopname(periodId: string): AiosGepubliceerd[] {
  return db
    .prepare(
      `SELECT a.person_id, s.id AS dienst_id, s.datum, st.code
       FROM dienstrooster_assignment a
       JOIN dienstrooster_shift_slot s ON s.id = a.slot_id
       JOIN dienstrooster_shift_type st ON st.id = s.shift_type_id
       WHERE a.schedule_version_id = ?
       ORDER BY s.datum, st.start_tijd, a.person_id`
    )
    .all(periodId) as AiosGepubliceerd[];
}

function leesMomentopname(json: string | null): AiosGepubliceerd[] {
  if (!json) return [];
  try {
    const parsed = JSON.parse(json);
    return Array.isArray(parsed) ? (parsed as AiosGepubliceerd[]) : [];
  } catch {
    return [];
  }
}

export interface AiosPublicatieControle {
  // Stop it: empty diensten.
  problemen: string[];
  // Published only when confirmed.
  waarschuwingen: string[];
  // The part of waarschuwingen that breaks a hard rule: may be published on
  // purpose, but only after a warning that says so in those words (1.2.2).
  harde_regels: string[];
}

export function aiosPublicatieControle(rooster: AiosRooster): AiosPublicatieControle {
  const problemen =
    rooster.leeg > 0
      ? [`${rooster.leeg === 1 ? '1 dienst is' : `${rooster.leeg} diensten zijn`} nog leeg. Vul ${rooster.leeg === 1 ? 'die' : 'ze'} eerst met de hand.`]
      : [];
  const harde_regels = rooster.overtredingen.map(
    (o) => `${o.wie.join(' en ')}: ${o.tekst}${o.datums.length ? ` (${o.datums.map(datumKort).join(', ')})` : ''}`
  );
  const waarschuwingen = [
    ...harde_regels,
    ...rooster.laat_verlof.map(
      (v) => `${v.codenaam}: ingedeeld tijdens verlof dat te laat is opgegeven (${v.datums.map(datumKort).join(', ')}). Bij het genereren telde dat niet mee.`
    ),
    ...rooster.per_aios
      .filter((a) => a.dienstpercentage !== null && a.dienstpercentage > PERCENTAGE_GRENS)
      .map((a) => `${a.codenaam}: dienstpercentage ${procent(a.dienstpercentage!)}, boven 25%.`),
    // Over the last four quarters as well (G1; lib/aiosJaarPercentage.ts).
    ...rooster.per_aios
      .filter((a) => a.jaar_kwartalen > 1 && a.jaar_percentage !== null && a.jaar_percentage > PERCENTAGE_GRENS)
      .map(
        (a) => `${a.codenaam}: dienstpercentage over ${KWARTALEN_WOORD[a.jaar_kwartalen]} kwartalen samen ${procent(a.jaar_percentage!)}, boven 25%.`
      ),
  ];
  return { problemen, waarschuwingen, harde_regels };
}

export interface AiosPublicatieStand {
  status: string;
  gepubliceerd_op: string | null;
  definitief_op: string | null;
  mail_ingesteld: boolean;
  controle: AiosPublicatieControle;
  /** Who a withdrawal mails (2.32.0): the AIOS when the roster was mailed to them, the roosterbureau when it has it. */
  intrekken_mailt: { aios: boolean; roosterbureau: boolean };
  /** Gepubliceerd only: why the publication can't be taken back any more, or null when it can. */
  intrekken_dicht: string | null;
}

const INTREKKEN_DICHT = 'Intrekken kan niet meer, want er zijn al diensten geweest. Een losse dienst wijzig je met de hand in het rooster.';

/** A dienst of this roster has been. One today may not have started yet, so it does not count (as in lib/aiosRuilen.ts). */
function aiosDienstenGeweest(periodId: string): boolean {
  return Boolean(
    db
      .prepare(
        `SELECT 1 FROM dienstrooster_assignment a JOIN dienstrooster_shift_slot s ON s.id = a.slot_id
         WHERE a.schedule_version_id = ? AND s.datum < ? LIMIT 1`
      )
      .get(periodId, localIsoDate())
  );
}

function stand(periodId: string): { status: string; gepubliceerd_op: string | null; definitief_op: string | null; voorlopig_rooster_json: string | null } {
  return db
    .prepare('SELECT status, gepubliceerd_op, definitief_op, voorlopig_rooster_json FROM dienstrooster_schedule_period WHERE id = ?')
    .get(periodId) as { status: string; gepubliceerd_op: string | null; definitief_op: string | null; voorlopig_rooster_json: string | null };
}

export function aiosPublicatieStand(period: AiosUitnodigPeriode): AiosPublicatieStand {
  const s = stand(period.id);
  return {
    status: s.status,
    gepubliceerd_op: s.gepubliceerd_op,
    definitief_op: s.definitief_op,
    mail_ingesteld: aiosMailIngesteld(),
    controle: aiosPublicatieControle(laadAiosRooster(period)),
    intrekken_mailt: {
      aios: aiosMailIngesteld() && leesOntvangers(period.id)?.length !== 0,
      roosterbureau: aiosMailIngesteld() && s.definitief_op !== null && aiosRoosterbureauStand(period.id).bekend,
    },
    intrekken_dicht: s.status === 'GEPUBLICEERD' && aiosDienstenGeweest(period.id) ? INTREKKEN_DICHT : null,
  };
}

export type AiosMailUitslag = { verstuurd: true; aantal: number } | { verstuurd: false; melding: string };

/** `aantal`: the AIOS; `roosterbureau`: it was told too. */
export type AiosIngetrokkenMail = { verstuurd: true; aantal: number; roosterbureau: boolean } | { verstuurd: false; melding: string };

export type AiosRoosterbureauUitslag = { verstuurd: true } | { verstuurd: false; melding: string };

export type AiosPublicatieUitkomst =
  | { ok: true; mail: AiosMailUitslag; roosterbureau?: AiosRoosterbureauUitslag }
  | { ok: false; status: number; code: string; message: string; controle?: AiosPublicatieControle };

const nee = (status: number, code: string, message: string, controle?: AiosPublicatieControle): Extract<AiosPublicatieUitkomst, { ok: false }> => ({
  ok: false,
  status,
  code,
  message,
  ...(controle ? { controle } : {}),
});

/** The check's verdict: empty diensten stop it, warnings need the planner's yes. */
function controleer(period: AiosUitnodigPeriode, bevestigd: boolean): AiosPublicatieUitkomst | null {
  const controle = aiosPublicatieControle(laadAiosRooster(period));
  if (controle.problemen.length > 0) return nee(409, 'NOT_READY', controle.problemen.join(' '), controle);
  if (controle.waarschuwingen.length > 0 && !bevestigd) {
    return nee(409, 'WARNINGS', 'Het rooster heeft waarschuwingen. Bekijk ze en bevestig dat je toch wilt publiceren.', controle);
  }
  return null;
}

function dienstRegel(d: AiosGepubliceerd): string {
  return `- ${formatSwapDate(d.datum)}: ${CODE_NAAM[d.code] ?? 'dienst'}`;
}

function dienstenTekst(eigen: AiosGepubliceerd[], percentage: number | null): string {
  if (eigen.length === 0) return 'Je hebt in dit kwartaal geen diensten.';
  const aantal = eigen.length === 1 ? '1 dienst' : `${eigen.length} diensten`;
  const pct = percentage === null ? '' : `\n\nJe dienstpercentage dit kwartaal: ${procent(percentage)}.`;
  return `Je hebt ${aantal}:\n${eigen.map(dienstRegel).join('\n')}${pct}`;
}

/** The link and what goes with it, or nothing at all when there is no address to make links with (2.32.0). */
function linkTekst(link: string | null): string {
  return link ? `\n\nJe rooster in de app:\n${link}\n\n${AIOS_LINK_WAARSCHUWING}\n\n${AIOS_LINK_VERVANGT.ROOSTER}` : '';
}

/** `contact`: the AIOS planner's contactadres, so "laat het de planner weten" says where to (R-05, 1.7.0). */
export function aiosVoorlopigBericht(
  period: { naam: string },
  codenaam: string,
  eigen: AiosGepubliceerd[],
  percentage: number | null,
  link: string | null,
  contact: string | null = null
): VerzendlijstBericht {
  return {
    soort: 'ROOSTER_VOORLOPIG',
    codenaam,
    personen: verzendlijstPersonen(codenaam),
    onderwerp: `Voorlopig rooster ${aiosPeriodeInOnderwerp(period.naam)}`,
    tekst: `Beste ${aiosNaamInMail(codenaam)},

Het voorlopige rooster van de AIOS voor ${period.naam} staat klaar. ${dienstenTekst(eigen, percentage)}

Kijk je diensten goed na. Klopt er iets niet? Laat het de planner zo snel mogelijk weten${contact ? `: mail naar ${contact}` : ''}. Daarna wordt het rooster definitief. Je krijgt dan nog een bericht.${linkTekst(link)}`,
  };
}

/** What one AIOS gained and lost between the two versions. */
export function aiosWijzigingen(
  personId: string,
  voorlopig: AiosGepubliceerd[],
  definitief: AiosGepubliceerd[]
): { erbij: AiosGepubliceerd[]; eraf: AiosGepubliceerd[] } {
  const oud = voorlopig.filter((d) => d.person_id === personId);
  const nieuw = definitief.filter((d) => d.person_id === personId);
  const oudeIds = new Set(oud.map((d) => d.dienst_id));
  const nieuweIds = new Set(nieuw.map((d) => d.dienst_id));
  return { erbij: nieuw.filter((d) => !oudeIds.has(d.dienst_id)), eraf: oud.filter((d) => !nieuweIds.has(d.dienst_id)) };
}

export function aiosDefinitiefBericht(
  period: { naam: string },
  codenaam: string,
  eigen: AiosGepubliceerd[],
  percentage: number | null,
  wijzigingen: { erbij: AiosGepubliceerd[]; eraf: AiosGepubliceerd[] },
  link: string | null,
  contact: string | null = null
): VerzendlijstBericht {
  const gewijzigd = wijzigingen.erbij.length > 0 || wijzigingen.eraf.length > 0;
  const wat = gewijzigd
    ? [
        'Sinds het voorlopige rooster is voor jou iets veranderd.',
        ...(wijzigingen.erbij.length > 0 ? [`Erbij gekomen:\n${wijzigingen.erbij.map(dienstRegel).join('\n')}`] : []),
        ...(wijzigingen.eraf.length > 0 ? [`Vervallen:\n${wijzigingen.eraf.map(dienstRegel).join('\n')}`] : []),
      ].join('\n\n')
    : 'Voor jou is er niets veranderd sinds het voorlopige rooster.';
  return {
    soort: 'ROOSTER_DEFINITIEF',
    codenaam,
    personen: verzendlijstPersonen(codenaam),
    onderwerp: `Definitief rooster ${aiosPeriodeInOnderwerp(period.naam)}`,
    tekst: `Beste ${aiosNaamInMail(codenaam)},

Het rooster ${roosterVan(period.naam)} is nu definitief. ${dienstenTekst(eigen, percentage)}

${wat}

Wil je later toch een dienst ruilen? Dat kan via de app.${linkTekst(link)}

Heb je vragen? ${aiosContactZin(contact)}`,
  };
}

/** Mails every AIOS taking part their own diensten, voorlopig or definitief. */
async function mail(period: AiosUitnodigPeriode, soort: 'ROOSTER_VOORLOPIG' | 'ROOSTER_DEFINITIEF', voorlopig: AiosGepubliceerd[]): Promise<AiosMailUitslag> {
  if (!aiosMailIngesteld()) {
    return {
      verstuurd: false,
      melding: 'Er is geen e-mail verstuurd, omdat de mail voor de AIOS nog niet is ingesteld. Dat doe je bij de mailinstellingen van de AIOS.',
    };
  }
  const rooster = aiosMomentopname(period.id);
  const percentage = new Map(laadAiosRooster(period).per_aios.map((a) => [a.person_id, a.dienstpercentage]));
  const basis = aiosMailBasisUrl(period.id);
  const contact = aiosContactAdres();
  const grens = aiosLinkGrens();
  const berichten = db.transaction(() =>
    aiosDeelnemers(period).map((p) => {
      const eigen = rooster.filter((d) => d.person_id === p.id);
      const link = basis ? aiosPersoonlijkeLink(p.id, period.id, basis) : null;
      const pct = percentage.get(p.id) ?? null;
      return soort === 'ROOSTER_VOORLOPIG'
        ? aiosVoorlopigBericht(period, p.codenaam, eigen, pct, link, contact)
        : aiosDefinitiefBericht(period, p.codenaam, eigen, pct, aiosWijzigingen(p.id, voorlopig, rooster), link, contact);
    })
  )();
  if (berichten.length === 0) return { verstuurd: true, aantal: 0 };
  const uit = await verstuurAiosVerzendlijst(
    buildVerzendlijst({ soort, automatisch: false, periode: period.naam }, berichten),
    period.id,
    // Each one's older roster links lapse once the flow confirms their mail (2.33.0, lib/aiosVerzending.ts).
    basis ? { soort: 'ROOSTER', grens } : null
  );
  if (!uit.ok) return { verstuurd: false, melding: `De e-mail is niet verstuurd: ${uit.message}` };
  bewaarOntvangers(period.id, aiosDeelnemers(period).map((p) => p.id));
  return { verstuurd: true, aantal: uit.aantal };
}

/**
 * Who this publication was mailed to (rooster_ontvangers_json, 2.32.0), for a withdrawal later: empty from the
 * moment it is published, null for a roster published before 2.32.0, when it was not kept.
 */
function leesOntvangers(periodId: string): string[] | null {
  const json = (db.prepare('SELECT rooster_ontvangers_json AS json FROM dienstrooster_schedule_period WHERE id = ?').get(periodId) as { json: string | null }).json;
  return json === null ? null : (JSON.parse(json) as string[]);
}

function bewaarOntvangers(periodId: string, ids: string[]): void {
  const al = leesOntvangers(periodId);
  // Not kept from the start: then a list would only hold part of them.
  if (al === null) return;
  db.prepare('UPDATE dienstrooster_schedule_period SET rooster_ontvangers_json = ? WHERE id = ?').run(JSON.stringify([...new Set([...al, ...ids])]), periodId);
}

/** The same step in everyone's Meldingen (2.32.0), as the achterwacht has. Within the step's own transaction. */
function meldIedereen(period: AiosUitnodigPeriode, soort: 'ROOSTER_VOORLOPIG' | 'ROOSTER_DEFINITIEF' | 'ROOSTER_INGETROKKEN', onderwerp: string, tekst: string): void {
  for (const p of aiosDeelnemers(period)) meldAios(period.id, p.id, soort, onderwerp, tekst);
}

/** What a withdrawal means for the reader, in the mail and in the app (2.32.0, the planner's wording). */
export function aiosIngetrokkenTekst(periode: string, wasDefinitief: boolean): string {
  return wasDefinitief
    ? `Het definitieve rooster ${roosterVan(periode)} is ingetrokken. De planner past het aan. Je diensten uit dat rooster gelden nu niet meer.\n\n` +
        'Je krijgt bericht zodra het nieuwe rooster er is. Het kan zijn dat daarin maar een paar diensten anders zijn. Kijk je diensten dan toch allemaal na.'
    : `Het voorlopige rooster ${roosterVan(periode)} vervalt. Er volgt een nieuw rooster met een nieuwe dienstverdeling. ` +
        'Je diensten daarin kunnen heel anders zijn dan in het rooster dat je kreeg.\n\nJe krijgt bericht zodra het nieuwe rooster er is.';
}

export function aiosIngetrokkenBericht(period: { naam: string }, codenaam: string, wasDefinitief: boolean, contact: string | null): VerzendlijstBericht {
  return {
    soort: 'ROOSTER_INGETROKKEN',
    codenaam,
    personen: verzendlijstPersonen(codenaam),
    onderwerp: `${wasDefinitief ? 'Definitief' : 'Voorlopig'} rooster ${aiosPeriodeInOnderwerp(period.naam)} ingetrokken`,
    tekst: `Beste ${aiosNaamInMail(codenaam)},\n\n${aiosIngetrokkenTekst(period.naam, wasDefinitief)}\n\nHeb je vragen? ${aiosContactZin(contact)}`,
  };
}

/** The same for the roosterbureau, which got the whole definitieve roster. */
export function aiosIngetrokkenRoosterbureauBericht(period: { naam: string }): VerzendlijstBericht {
  return {
    soort: 'ROOSTER_INGETROKKEN',
    codenaam: DOORGEVEN_AAN,
    personen: [],
    onderwerp: `Definitief rooster ${aiosPeriodeInOnderwerp(period.naam)} ingetrokken`,
    tekst: `Het definitieve rooster ${roosterVan(period.naam)} is ingetrokken. Het rooster dat je kreeg, geldt niet meer.\n\nJe krijgt het hele rooster opnieuw zodra het weer definitief is.`,
  };
}

/** After a withdrawal: to whom the roster was mailed and to the roosterbureau when it has it. Null: nobody had it by mail. */
async function mailIngetrokken(period: AiosUitnodigPeriode, wasDefinitief: boolean, ontvangers: string[] | null): Promise<AiosIngetrokkenMail | null> {
  const roosterbureau = wasDefinitief && aiosRoosterbureauStand(period.id).bekend;
  if (ontvangers?.length === 0 && !roosterbureau) return null;
  if (!aiosMailIngesteld()) {
    return {
      verstuurd: false,
      melding: 'Er is geen e-mail verstuurd, omdat de mail voor de AIOS nog niet is ingesteld. Dat doe je bij de mailinstellingen van de AIOS.',
    };
  }
  const naam = db.prepare('SELECT codenaam FROM dienstrooster_person WHERE id = ?');
  const aan =
    ontvangers === null
      ? aiosDeelnemers(period).map((p) => p.codenaam)
      : ontvangers.map((id) => (naam.get(id) as { codenaam: string } | undefined)?.codenaam).filter((c): c is string => Boolean(c));
  const contact = aiosContactAdres();
  const berichten = [
    ...aan.map((c) => aiosIngetrokkenBericht(period, c, wasDefinitief, contact)),
    ...(roosterbureau ? [aiosIngetrokkenRoosterbureauBericht(period)] : []),
  ];
  if (berichten.length === 0) return null;
  const uit = await verstuurAiosVerzendlijst(buildVerzendlijst({ soort: 'ROOSTER_INGETROKKEN', automatisch: false, periode: period.naam }, berichten), period.id);
  if (!uit.ok) return { verstuurd: false, melding: `De e-mail dat het rooster is ingetrokken, is niet verstuurd: ${uit.message}` };
  // It has no roster any more: the next one goes whole.
  if (roosterbureau) wisAiosStand(period.id);
  return { verstuurd: true, aantal: aan.length, roosterbureau };
}

/**
 * The mail of the publication once more, for when it failed: the voorlopige
 * mail while the roster is voorlopig, the definitieve one when it is
 * definitief. Everyone gets it again; nothing else changes but the audit row.
 */
export async function mailAiosRoosterOpnieuw(period: AiosUitnodigPeriode, actorId: string): Promise<AiosPublicatieUitkomst> {
  const s = stand(period.id);
  if (s.status !== 'GEPUBLICEERD') {
    return nee(409, 'INVALID_STATUS', 'Alleen van een gepubliceerd rooster kan de mail opnieuw verstuurd worden.');
  }
  const definitief = Boolean(s.definitief_op);
  const uitslag = await mail(period, definitief ? 'ROOSTER_DEFINITIEF' : 'ROOSTER_VOORLOPIG', definitief ? leesMomentopname(s.voorlopig_rooster_json) : []);
  writeAuditLog({
    actorId,
    entiteit: 'period',
    entiteitId: period.id,
    actie: 'UPDATE',
    nieuw: {
      wijziging: 'roostermail AIOS opnieuw verstuurd',
      soort: definitief ? 'definitief' : 'voorlopig',
      verstuurd: uitslag.verstuurd,
      ...(uitslag.verstuurd ? { aantal: uitslag.aantal } : {}),
    },
  });
  return { ok: true, mail: uitslag };
}

/** Voorlopig publiceren: from gegenereerd, the check passed or its warnings confirmed. */
export async function publiceerAiosRooster(period: AiosUitnodigPeriode, bevestigd: boolean, actorId: string): Promise<AiosPublicatieUitkomst> {
  if (period.status !== 'GEGENEREERD') {
    return nee(409, 'INVALID_STATUS', `Publiceren kan als het rooster gemaakt is, niet in status "${periodStatusLabel(period.status)}".`);
  }
  if (aiosGeneratieLoopt(period.id)) return nee(409, 'GENERATION_RUNNING', AIOS_GENERATIE_LOOPT);
  // A quarter made before 2.27.0 may still wait for the one before it.
  const vorig = vorigKwartaalOpen(period);
  if (vorig) return nee(409, VORIG_KWARTAAL_CODE, vorig);
  const weigering = controleer(period, bevestigd);
  if (weigering) return weigering;
  const op = new Date().toISOString();
  const gedaan = db.transaction(() => {
    if (stand(period.id).status !== 'GEGENEREERD') return false;
    db.prepare(
      `UPDATE dienstrooster_schedule_period
       SET status = 'GEPUBLICEERD', gepubliceerd_op = ?, gepubliceerd_door_person_id = ?,
           definitief_op = NULL, definitief_door_person_id = NULL, voorlopig_rooster_json = ?,
           rooster_ontvangers_json = '[]', row_version = row_version + 1
       WHERE id = ?`
    ).run(op, actorId, JSON.stringify(aiosMomentopname(period.id)), period.id);
    meldIedereen(
      period,
      'ROOSTER_VOORLOPIG',
      `Het voorlopige rooster ${roosterVan(period.naam)} staat klaar`,
      `Het voorlopige rooster ${roosterVan(period.naam)} staat klaar. Je ziet je diensten bij Jouw rooster. Kijk ze goed na. Klopt er iets niet? Laat het de planner zo snel mogelijk weten.`
    );
    writeAuditLog({
      actorId,
      entiteit: 'period',
      entiteitId: period.id,
      actie: 'UPDATE',
      oud: { status: 'GEGENEREERD' },
      nieuw: { wijziging: 'rooster AIOS voorlopig gepubliceerd', status: 'GEPUBLICEERD', waarschuwingen_bevestigd: bevestigd },
    });
    return true;
  })();
  if (!gedaan) return nee(409, 'INVALID_STATUS', 'De periode is intussen gewijzigd. Laad de pagina opnieuw.');
  return { ok: true, mail: await mail(period, 'ROOSTER_VOORLOPIG', []) };
}

/** Definitief maken: a voorlopig published roster, the check again. */
export async function maakAiosDefinitief(period: AiosUitnodigPeriode, bevestigd: boolean, actorId: string): Promise<AiosPublicatieUitkomst> {
  const s = stand(period.id);
  if (s.status !== 'GEPUBLICEERD' || s.definitief_op) {
    return nee(409, 'INVALID_STATUS', s.definitief_op ? 'Het rooster is al definitief.' : 'Publiceer het rooster eerst voorlopig.');
  }
  // The planner's rule (2.32.0): first the voorlopig roster with everyone, then definitief.
  const ontvangers = leesOntvangers(period.id);
  const eerst = aiosMailIngesteld() ? aiosVoorlopigeMailOpen(period.id, ontvangers === null ? null : ontvangers.length > 0) : null;
  if (eerst) return nee(409, 'VOORLOPIG_NIET_GEMAILD', eerst);
  const weigering = controleer(period, bevestigd);
  if (weigering) return weigering;
  const op = new Date().toISOString();
  const gedaan = db.transaction(() => {
    const nu = stand(period.id);
    if (nu.status !== 'GEPUBLICEERD' || nu.definitief_op) return false;
    db.prepare(
      `UPDATE dienstrooster_schedule_period SET definitief_op = ?, definitief_door_person_id = ?, row_version = row_version + 1 WHERE id = ?`
    ).run(op, actorId, period.id);
    meldIedereen(
      period,
      'ROOSTER_DEFINITIEF',
      `Het rooster ${roosterVan(period.naam)} is definitief`,
      `Het rooster ${roosterVan(period.naam)} is nu definitief. Je ziet je diensten bij Jouw rooster. Wil je later toch een dienst ruilen? Dat kan daar ook.`
    );
    writeAuditLog({
      actorId,
      entiteit: 'period',
      entiteitId: period.id,
      actie: 'UPDATE',
      nieuw: { wijziging: 'rooster AIOS definitief gemaakt', waarschuwingen_bevestigd: bevestigd },
    });
    return true;
  })();
  if (!gedaan) return nee(409, 'INVALID_STATUS', 'De periode is intussen gewijzigd. Laad de pagina opnieuw.');
  const uitslag = await mail(period, 'ROOSTER_DEFINITIEF', leesMomentopname(s.voorlopig_rooster_json));
  return { ok: true, mail: uitslag, roosterbureau: await mailAiosRoosterbureau(period) };
}

/**
 * The mail to the codenaam Roosterbureau (2.10.0; as text since 2.11.0, the Excel attachment was dropped):
 * the definitieve roster, every dienst on a line of its own (lib/aiosRoosterTekst.ts). `personen` holds every
 * codenaam in it, so the flow puts the full names in (docs/verzendlijst-power-automate.md, stap 5).
 */
export function aiosRoosterbureauBericht(period: { naam: string; start_datum: string; eind_datum: string }, rooster: AiosRoosterTekst): VerzendlijstBericht {
  return {
    soort: 'ROOSTER_ROOSTERBUREAU',
    codenaam: DOORGEVEN_AAN,
    personen: verzendlijstPersonen(DOORGEVEN_AAN, rooster.codenamen).filter((c) => c !== DOORGEVEN_AAN),
    onderwerp: `Definitief rooster ${aiosPeriodeInOnderwerp(period.naam)}`,
    tekst: `Het rooster ${roosterVan(period.naam)} is definitief. Hieronder staat het hele rooster, van ${formatSwapDate(period.start_datum)} tot en met ${formatSwapDate(period.eind_datum)}: elke dienst op een eigen regel, met de tijden en wie hem heeft.

Krijg je later een nieuwe versie, dan vervangt die deze. Een ruil krijg je zoals altijd in een aparte mail.

${rooster.regels.join('\n')}`,
  };
}

/**
 * Sends the definitieve roster to the roosterbureau (2.10.0), in its own verzendlijst of soort
 * ROOSTER_ROOSTERBUREAU, through the AIOS's flow. Right after "Definitief maken", without a step of its own,
 * and again by hand; the caller sees to it that the roster is definitief.
 */
export async function mailAiosRoosterbureau(period: AiosUitnodigPeriode): Promise<AiosRoosterbureauUitslag> {
  if (!aiosMailIngesteld()) {
    return {
      verstuurd: false,
      melding: 'Het roosterbureau heeft het rooster niet gekregen, omdat de mail voor de AIOS nog niet is ingesteld. Dat doe je bij de mailinstellingen van de AIOS.',
    };
  }
  // What the mail says, read with its text: on success this is what the roosterbureau has (2.12.0).
  const indeling = aiosHuidigeIndeling(period.id);
  const uit = await verstuurAiosVerzendlijst(
    buildVerzendlijst({ soort: 'ROOSTER_ROOSTERBUREAU', automatisch: false, periode: period.naam }, [aiosRoosterbureauBericht(period, aiosRoosterTekst(period))]),
    period.id
  );
  if (uit.ok) legAiosHeleStandVast(period.id, indeling);
  return uit.ok ? { verstuurd: true } : { verstuurd: false, melding: `Het roosterbureau heeft het rooster niet gekregen: ${uit.message}` };
}

export type AiosRoosterbureauUitkomst =
  | { ok: true; roosterbureau: AiosRoosterbureauUitslag }
  | { ok: false; status: number; code: string; message: string };

/**
 * "Naar het roosterbureau sturen" (2.10.0): the definitieve roster once more, to the roosterbureau only,
 * after a correction by hand, when the mail of "Definitief maken" failed or for a roster made definitief
 * before 2.10.0. A voorlopig roster goes nowhere outside the app.
 */
export async function stuurAiosRoosterNaarRoosterbureau(period: AiosUitnodigPeriode, actorId: string): Promise<AiosRoosterbureauUitkomst> {
  if (!aiosIsDefinitief(period.id)) {
    return { ok: false, status: 409, code: 'NOT_FINAL', message: 'Het roosterbureau krijgt alleen een definitief rooster. Maak het rooster eerst definitief.' };
  }
  const roosterbureau = await mailAiosRoosterbureau(period);
  writeAuditLog({
    actorId,
    entiteit: 'period',
    entiteitId: period.id,
    actie: 'UPDATE',
    nieuw: { wijziging: 'rooster AIOS naar het roosterbureau verstuurd', verstuurd: roosterbureau.verstuurd },
  });
  return { ok: true, roosterbureau };
}

/** "Publicatie intrekken": back to gegenereerd, every dienst kept; publishing again starts voorlopig. */
export async function trekAiosPublicatieIn(
  period: AiosUitnodigPeriode,
  actorId: string
): Promise<{ ok: true; mail: AiosIngetrokkenMail | null } | Extract<AiosPublicatieUitkomst, { ok: false }>> {
  if (period.status !== 'GEPUBLICEERD') {
    return nee(409, 'INVALID_STATUS', `Intrekken kan alleen bij een gepubliceerd rooster, niet in status "${periodStatusLabel(period.status)}".`);
  }
  if (aiosDienstenGeweest(period.id)) return nee(409, 'DIENSTEN_GEWEEST', INTREKKEN_DICHT);
  const wasDefinitief = Boolean(stand(period.id).definitief_op);
  const ontvangers = leesOntvangers(period.id);
  let ingetrokken: IngetrokkenRuil[] = [];
  db.transaction(() => {
    db.prepare(
      `UPDATE dienstrooster_schedule_period
       SET status = 'GEGENEREERD', gepubliceerd_op = NULL, gepubliceerd_door_person_id = NULL,
           definitief_op = NULL, definitief_door_person_id = NULL, voorlopig_rooster_json = NULL,
           rooster_ontvangers_json = NULL, row_version = row_version + 1
       WHERE id = ?`
    ).run(period.id);
    meldIedereen(
      period,
      'ROOSTER_INGETROKKEN',
      `Het ${wasDefinitief ? 'definitieve' : 'voorlopige'} rooster ${roosterVan(period.naam)} is ingetrokken`,
      aiosIngetrokkenTekst(period.naam, wasDefinitief)
    );
    // Before the messages about the swaps that end now, which do go out.
    schrapAiosNaIntrekken(period.id);
    // Swaps only on a definitief roster: what was asked can't go through any more. Withdrawn, told after the commit.
    ingetrokken = trekAlleOpenAiosRuilenIn(period.id);
    writeAuditLog({
      actorId,
      entiteit: 'period',
      entiteitId: period.id,
      actie: 'UPDATE',
      oud: { status: 'GEPUBLICEERD' },
      nieuw: { wijziging: 'publicatie rooster AIOS ingetrokken', status: 'GEGENEREERD' },
    });
  })();
  meldAiosRuilenIngetrokken(period, ingetrokken);
  return { ok: true, mail: await mailIngetrokken(period, wasDefinitief, ontvangers) };
}

export interface AiosEigenRooster {
  voorlopig: boolean;
  diensten: Array<{
    dienst_id: string;
    datum: string;
    code: string;
    naam: string;
    start_tijd: string;
    eind_tijd: string;
    blok: string | null; // "nachtblok wo t/m vr"; null for a single dienst
    feestdag: string | null;
  }>;
  punten: number;
  dienstpercentage: number | null;
  // Over this quarter and the ones before it (lib/aiosJaarPercentage.ts); 1 is this one alone.
  jaar_percentage: number | null;
  jaar_kwartalen: number;
  /** Where to mail about the roster: the AIOS planner's contactadres, when the beheerder set one (R-05, 1.7.0). */
  contact_planner: string | null;
}

/** One AIOS's own diensten of a published quarter, with their points and dienstpercentage (G12). */
export function aiosEigenRooster(period: AiosUitnodigPeriode, personId: string): AiosEigenRooster {
  const rooster = laadAiosRooster(period);
  const mij = rooster.per_aios.find((a) => a.person_id === personId);
  return {
    voorlopig: stand(period.id).definitief_op === null,
    diensten: rooster.dagen.flatMap((d) =>
      d.diensten
        .filter((x) => x.aios?.id === personId)
        .map((x) => ({
          dienst_id: x.slot_id,
          datum: d.datum,
          code: x.code,
          naam: x.naam,
          start_tijd: x.start_tijd,
          eind_tijd: x.eind_tijd,
          blok: x.blok && x.blok.vorm !== 'LOS' ? `${x.blok.soort === 'AVOND' ? 'avondblok' : 'nachtblok'} ${BLOK_VORM_LABELS[x.blok.vorm]}` : null,
          feestdag: d.feestdag_naam,
        }))
    ),
    punten: mij?.punten ?? 0,
    dienstpercentage: mij?.dienstpercentage ?? null,
    jaar_percentage: mij?.jaar_percentage ?? null,
    jaar_kwartalen: mij?.jaar_kwartalen ?? 1,
    contact_planner: aiosContactAdres(),
  };
}
