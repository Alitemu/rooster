/**
 * Whether the flow really mailed everyone of a mailing of the AIOS (2.31.0). Until then the app only
 * knew that the verzendlijst reached the flow's mailbox.
 *
 * Every mailing by the planner, and every automatic reminder, gets a code of its own in the verzendlijst
 * (`terugmeld_code`). The flow mails it back with the outcome per codenaam to the Gmail account, and the app
 * looks there itself (lib/terugmeldPostvak.ts): half an hour after the mailing, half an hour after that, and
 * then every hour until a day has passed. Nothing there the second time: a warning goes to
 * the flow's own mailbox, which people read too, once.
 * Since 2.32.0 (the planner's wish) also the mails about swaps and changes, which go to one or two people, and
 * since 2.33.0 the older links of a person lapse once the flow says that person was mailed.
 * When the script in the flow failed, nothing went out: the app sends the same mailing again, at most MAX_OPNIEUW
 * times (2.100.0), and keeps looking for a day, because somebody may run the flow again by hand.
 * Only after a first report ever came in, because a flow that does not know the code yet would otherwise
 * make every mailing a warning. The AIOS's copy of lib/verzending.ts
 * (docs/development/diensten.md, "Copied, not changed").
 */

import { db } from '@/db/client';
import { generateAccessToken, hashToken } from '@/lib/auth';
import { metNieuweCode, omslag } from '@/lib/stroomBericht';
import { localIsoMinute } from '@/lib/localDate';
import { isoNaarInvoer } from '@/lib/datumInvoer';
import { leesTerugmeldingen, postvakIngesteld, scriptOpnieuw, stroomFout, stuurWaarschuwing } from '@/lib/terugmeldPostvak';
import { laatOudereAiosLinksVervallen, type AiosLinkSoort, type AiosNieuweLinks } from '@/lib/aiosUitnodigen';
import type { Verzendlijst, VerzendlijstSoort } from '@/lib/aiosVerzendlijst';

const DIENST = 'AIOS';
const DIENST_TEKST = 'AIOS';
/** When the first mailing with a report went out: from then on a missing one is worth a warning. */
const EERSTE = 'aios.terugmelding.eerste_op';

const MINUUT = 60_000;
/** The first two looks, each this long after what came before; the warning goes after the second. */
export const CONTROLE_NA_MS = 30 * MINUUT;
export const CONTROLES_VOOR_WAARSCHUWING = 2;
/** A flow that was behind may still report: looked for this often after the warning, until this long after the mailing. */
const DAARNA_MS = 60 * MINUUT;
const STOP_NA_MS = 24 * 60 * MINUUT;
/** The first two looks also come when the server was off for longer than that day; after this long, no more. */
const OPGEVEN_NA_MS = 14 * 24 * 60 * MINUUT;
/** How often the app itself sends a mailing again after the script in the flow failed. */
export const MAX_OPNIEUW = 2;
/** With the flow off every swap would be a warning of its own: about these mails at most one in this time. */
const LOS_WAARSCHUWEN_MS = 12 * 60 * MINUUT;

/** Per codenaam, as the flow writes it: 1 sent, 0 sending failed, 2 no usable address in the sheet. */
type Uitkomst = '0' | '1' | '2';
type Uitslag = Record<string, Uitkomst>;

const SOORT_TEKST: Partial<Record<VerzendlijstSoort, string>> = {
  UITNODIGING: 'Uitnodigingen',
  HERINNERING: 'Herinneringen',
  LAATSTE_HERINNERING: 'Laatste herinneringen',
  ROOSTER_VOORLOPIG: 'Voorlopig rooster',
  ROOSTER_DEFINITIEF: 'Definitief rooster',
  ROOSTER_INGETROKKEN: 'Bericht dat het rooster is ingetrokken',
  ROOSTER_ROOSTERBUREAU: 'Rooster naar het roosterbureau',
  DEADLINE_GEWIJZIGD: 'Bericht over de nieuwe deadline',
  RUILVERZOEK: 'Ruilverzoek',
  RUIL_BEVESTIGING: 'Bevestiging van een ruilverzoek',
  RUIL_UITKOMST: 'Uitkomst van een ruilverzoek',
  RUIL_INGETROKKEN: 'Ingetrokken ruilverzoek',
  RUIL_HERINNERING: 'Herinnering aan een ruilverzoek',
  RUIL_HERINNERING_BEVESTIGING: 'Bericht dat er een herinnering is gestuurd',
  RUIL_DOORGEVEN: 'Ruil naar het roosterbureau',
  LINK_AANVRAAG: 'Aangevraagde persoonlijke link',
  ROOSTER_WIJZIGING: 'Wijziging in het rooster',
};

/** Mails the app sends by itself to one person: about a swap or a change. */
const LOS = new Set<VerzendlijstSoort>([
  'LINK_AANVRAAG',
  'RUILVERZOEK',
  'RUIL_BEVESTIGING',
  'RUIL_UITKOMST',
  'RUIL_INGETROKKEN',
  'RUIL_HERINNERING',
  'RUIL_HERINNERING_BEVESTIGING',
  'RUIL_DOORGEVEN',
  'ROOSTER_WIJZIGING',
]);

interface Rij {
  id: string;
  period_id: string;
  code_hash: string;
  soort: VerzendlijstSoort;
  automatisch: number;
  codenamen_json: string;
  verstuurd_op: string;
  gemeld_op: string | null;
  uitslag_json: string | null;
  afgehandeld_op: string | null;
  controles: number;
  laatste_controle_op: string | null;
  gewaarschuwd_op: string | null;
  fout: string | null;
  opnieuw_json: string | null;
  pogingen: number;
  link_soort: AiosLinkSoort | null;
  link_grens: number | null;
}

/** Records a mailing that is about to go and gives the code the flow reports back with. */
export function beginAiosVerzending(periodId: string, lijst: Verzendlijst, links: AiosNieuweLinks | null = null, now: Date = new Date()): { id: string; code: string } {
  const id = crypto.randomUUID();
  const code = generateAccessToken();
  const codenamen = [...new Set(lijst.berichten.map((b) => b.codenaam))];
  db.prepare(
    `INSERT INTO dienstrooster_verzending (id, period_id, dienst, code_hash, soort, automatisch, codenamen_json, verstuurd_op, link_soort, link_grens)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(id, periodId, DIENST, hashToken(code), lijst.soort, lijst.automatisch ? 1 : 0, JSON.stringify(codenamen), now.toISOString(), links?.soort ?? null, links?.grens ?? null);
  return { id, code };
}

/** It did not go out after all: nothing to wait for. */
export function vergeetAiosVerzending(id: string): void {
  db.prepare('DELETE FROM dienstrooster_verzending WHERE id = ?').run(id);
}

/** Kept until the flow confirmed it, to send it again when the script fails (2.100.0). Encrypted, as it went out, without the code: a retry gets its own. */
export function bewaarAiosVoorOpnieuw(id: string, json: string): void {
  db.prepare('UPDATE dienstrooster_verzending SET opnieuw_json = ? WHERE id = ?').run(metNieuweCode(json, ''), id);
}

/** These people were left out of the mailing: the app has no address for them (2.99.0, lib/stroomBericht.ts). */
export function zetAiosZonderAdres(id: string, codenamen: string[]): void {
  if (codenamen.length === 0) return;
  db.prepare('UPDATE dienstrooster_verzending SET uitslag_json = ? WHERE id = ?').run(JSON.stringify(Object.fromEntries(codenamen.map((c) => [c, '2']))), id);
}

/**
 * "1staf01,0staf02" as the flow writes it, each codenaam URL-encoded, or "1#0,0#1" with the numbers of an
 * encrypted mailing (2.99.0). Only people of this mailing count. Pure.
 */
export function leesAiosUitslag(tekst: string, codenamen: string[]): Uitslag {
  const verwacht = new Set(codenamen);
  const uit: Uitslag = {};
  for (const deel of tekst.split(',')) {
    const uitkomst = deel[0];
    if (uitkomst !== '0' && uitkomst !== '1' && uitkomst !== '2') continue;
    let naam: string;
    try {
      naam = /^#\d+$/.test(deel.slice(1)) ? (codenamen[Number(deel.slice(2))] ?? '') : decodeURIComponent(deel.slice(1));
    } catch {
      continue;
    }
    // Twice in one report: the one that went wrong counts.
    if (verwacht.has(naam) && (uit[naam] === undefined || uit[naam] === '1')) uit[naam] = uitkomst;
  }
  return uit;
}

export interface AiosVerzending {
  id: string;
  soort: string;
  automatisch: boolean;
  /** A mail by itself to one person, not a mailing to everyone. */
  los: boolean;
  verstuurd_op: string;
  aantal: number;
  gemeld: boolean;
  verstuurd: number;
  mislukt: string[];
  niet_in_lijst: string[];
  /** What stopped the whole mailing in the flow (2.99.0), in Dutch; null when it did send. */
  fout: string | null;
  /** How often the app sent it again after the script in the flow failed (2.100.0). */
  pogingen: number;
  /** It failed, and the app will send it again by itself. */
  probeert_opnieuw: boolean;
  /** In the mailing, but not in the flow's report. */
  zonder_uitkomst: string[];
  /**
   * Without a report. GESTUURD: the flow never reported, or not yet when this one went, so nothing is expected.
   * NOG: the app still looks. NIET: it looked twice.
   */
  zonder_melding: 'GESTUURD' | 'NOG' | 'NIET' | null;
  /** Something for the planner to look at: not everyone was mailed, or the report stays away. */
  aandacht: boolean;
}

function blijftUit(rij: Rij, eersteOp: string | null): boolean {
  return rij.gemeld_op === null && rij.controles >= CONTROLES_VOOR_WAARSCHUWING && eersteOp !== null && rij.verstuurd_op >= eersteOp;
}

const gaatOpnieuw = (rij: Rij) => rij.fout !== null && rij.opnieuw_json !== null && rij.pogingen < MAX_OPNIEUW && rij.afgehandeld_op === null;

function lees(rij: Rij, eersteOp: string | null): AiosVerzending {
  const codenamen = JSON.parse(rij.codenamen_json) as string[];
  const uitslag = rij.uitslag_json ? (JSON.parse(rij.uitslag_json) as Uitslag) : {};
  const gemeld = rij.gemeld_op !== null;
  const met = (u: Uitkomst | undefined) => (gemeld ? codenamen.filter((c) => uitslag[c] === u) : []);
  const verstuurd = met('1').length;
  return {
    id: rij.id,
    soort: SOORT_TEKST[rij.soort] ?? 'Mail',
    automatisch: rij.automatisch === 1,
    los: LOS.has(rij.soort),
    verstuurd_op: rij.verstuurd_op,
    aantal: codenamen.length,
    gemeld,
    verstuurd,
    mislukt: met('0'),
    niet_in_lijst: met('2'),
    fout: rij.fout,
    pogingen: rij.pogingen,
    probeert_opnieuw: gaatOpnieuw(rij),
    zonder_uitkomst: met(undefined),
    zonder_melding: gemeld ? null : eersteOp === null || rij.verstuurd_op < eersteOp ? 'GESTUURD' : rij.controles < CONTROLES_VOOR_WAARSCHUWING ? 'NOG' : 'NIET',
    aandacht: rij.afgehandeld_op === null && (gemeld ? verstuurd < codenamen.length : blijftUit(rij, eersteOp)),
  };
}

function eersteTerugmelding(): string | null {
  return (db.prepare('SELECT waarde FROM dienstrooster_app_setting WHERE sleutel = ?').get(EERSTE) as { waarde: string } | undefined)?.waarde ?? null;
}

/** Whether the flow reports back at all: until the first time, the planner checks the sent items by hand. */
export function aiosStroomMeldtTerug(): boolean {
  return eersteTerugmelding() !== null;
}

/**
 * Why the roster cannot become definitief yet (2.32.0, the planner's rule): the mail with the voorlopig roster
 * did not reach everyone. Null when it did, when the planner looked into it, when no mail can go out, or when
 * the flow does not report back yet. `gemaild`: whether that mail went to the flow; null for a roster published before 2.32.0, when that was not kept.
 */
export function aiosVoorlopigeMailOpen(periodId: string, gemaild: boolean | null): string | null {
  if (gemaild === false) {
    return 'De mail met het voorlopige rooster is niet verstuurd. Verstuur die eerst met Rooster opnieuw mailen. Daarna kun je het rooster definitief maken.';
  }
  const laatste = aiosVerzendingen(periodId).find((v) => v.soort === SOORT_TEKST.ROOSTER_VOORLOPIG);
  if (laatste?.zonder_melding === 'NOG') {
    return 'De stroom heeft nog niet bevestigd dat de mail met het voorlopige rooster is verstuurd. Dat duurt meestal niet langer dan een uur. Probeer het daarna opnieuw.';
  }
  if (laatste?.aandacht) {
    return 'De mail met het voorlopige rooster is niet bij iedereen aangekomen. Los dat eerst op. Bovenaan deze pagina staat om wie het gaat. Is het opgelost? Klik daar dan op Ik heb het gecontroleerd.';
  }
  return null;
}

/** The mailings of a period, newest first. */
export function aiosVerzendingen(periodId: string): AiosVerzending[] {
  const eerste = eersteTerugmelding();
  const rijen = db
    .prepare('SELECT * FROM dienstrooster_verzending WHERE period_id = ? AND dienst = ? ORDER BY verstuurd_op DESC, rowid DESC')
    .all(periodId, DIENST) as Rij[];
  return rijen.map((r) => lees(r, eerste));
}

/**
 * Records a report. False when it is not of a mailing of this dienst, or says nothing about its people. The
 * same report again changes nothing. A flow that ran twice can only add: who was mailed stays mailed.
 */
export function meldAiosTerug(code: string, tekst: string, now: Date = new Date()): boolean {
  return db.transaction((): boolean => {
    const rij = db.prepare('SELECT * FROM dienstrooster_verzending WHERE code_hash = ? AND dienst = ?').get(hashToken(code), DIENST) as Rij | undefined;
    if (!rij) return false;
    const codenamen = JSON.parse(rij.codenamen_json) as string[];
    const fout = stroomFout(tekst);
    // The mailbox is read again and again: an old failure says nothing once the flow ran again and did report.
    if (fout && rij.gemeld_op !== null && rij.fout === null) return true;
    // Nothing went out: everyone the app did send an address for was missed.
    const nieuw: Uitslag = fout ? Object.fromEntries(codenamen.map((c) => [c, '0' as const])) : leesAiosUitslag(tekst, codenamen);
    if (Object.keys(nieuw).length === 0) return false;
    const samen: Uitslag = rij.uitslag_json ? (JSON.parse(rij.uitslag_json) as Uitslag) : {};
    const oud = JSON.stringify(samen);
    for (const [naam, uitkomst] of Object.entries(nieuw)) if (samen[naam] !== '1' && !(fout && samen[naam] === '2')) samen[naam] = uitkomst;
    if (JSON.stringify(samen) !== oud || rij.gemeld_op === null || fout !== rij.fout) {
      // The new link reached these people: the ones before it lapse (2.33.0). A name that is gone keeps its links.
      if (rij.link_soort && rij.link_grens !== null) {
        const wie = db.prepare('SELECT id FROM dienstrooster_person WHERE codenaam = ? OR schuilnaam = ? ORDER BY codenaam = ? DESC LIMIT 1');
        for (const [naam, uitkomst] of Object.entries(samen)) {
          const persoon = uitkomst === '1' ? (wie.get(naam, naam, naam) as { id: string } | undefined) : undefined;
          if (persoon) laatOudereAiosLinksVervallen(persoon.id, rij.period_id, rij.link_soort, rij.link_grens, now.toISOString());
        }
      }
      // Other news than what the planner looked at: worth a new look.
      db.prepare(
        'UPDATE dienstrooster_verzending SET gemeld_op = ?, uitslag_json = ?, fout = ?, afgehandeld_op = NULL, opnieuw_json = CASE WHEN ? THEN opnieuw_json END WHERE id = ?'
      ).run(now.toISOString(), JSON.stringify(samen), fout, scriptOpnieuw(tekst) ? 1 : 0, rij.id);
      db.prepare('INSERT INTO dienstrooster_app_setting (sleutel, waarde, gewijzigd_op) VALUES (?, ?, ?) ON CONFLICT(sleutel) DO NOTHING').run(EERSTE, rij.verstuurd_op, now.toISOString());
    }
    return true;
  })();
}

/** The planner looked into it: no warning any more. False when it is not a mailing of this period. */
export function markeerAiosGecontroleerd(periodId: string, id: string, now: Date = new Date()): boolean {
  return (
    db
      .prepare('UPDATE dienstrooster_verzending SET afgehandeld_op = ? WHERE id = ? AND period_id = ? AND dienst = ?')
      .run(now.toISOString(), id, periodId, DIENST).changes > 0
  );
}

/** Whether it is time to look for the report of this mailing. Pure. */
export function aiosControleNodig(rij: Pick<Rij, 'verstuurd_op' | 'controles' | 'laatste_controle_op'>, now: Date): boolean {
  const eerste = rij.controles < CONTROLES_VOOR_WAARSCHUWING;
  if (now.getTime() - Date.parse(rij.verstuurd_op) > (eerste ? OPGEVEN_NA_MS : STOP_NA_MS)) return false;
  const wacht = eerste ? CONTROLE_NA_MS : DAARNA_MS;
  return now.getTime() - Date.parse(rij.laatste_controle_op ?? rij.verstuurd_op) >= wacht;
}

const wachtend = () =>
  db
    .prepare(
      `SELECT v.*, sp.naam AS periode FROM dienstrooster_verzending v JOIN dienstrooster_schedule_period sp ON sp.id = v.period_id
       WHERE v.dienst = ? AND (v.gemeld_op IS NULL OR v.fout IS NOT NULL) AND sp.verwijderd_op IS NULL ORDER BY v.verstuurd_op`
    )
    .all(DIENST) as Array<Rij & { periode: string }>;

/**
 * Looks in the mailbox when it is time for a mailing (instrumentation-node.ts, every few minutes), and mails
 * a warning about what is still not confirmed after the second look. That mail failing: again at the next look.
 */
export async function controleerAiosVerzendingen(now: Date = new Date()): Promise<{ bevestigd: number; gewaarschuwd: number }> {
  db.prepare('UPDATE dienstrooster_verzending SET opnieuw_json = NULL WHERE dienst = ? AND opnieuw_json IS NOT NULL AND verstuurd_op < ?').run(
    DIENST, new Date(now.getTime() - STOP_NA_MS).toISOString()
  );
  const aanDeBeurt = wachtend().filter((r) => aiosControleNodig(r, now));
  if (aanDeBeurt.length === 0 || !postvakIngesteld()) return { bevestigd: 0, gewaarschuwd: 0 };

  const postvak = await leesTerugmeldingen(new Date(aanDeBeurt[0].verstuurd_op), now);
  if (postvak.ok) for (const t of postvak.terugmeldingen) meldAiosTerug(t.code, t.uitslag, now);
  const ids = new Set(aanDeBeurt.map((r) => r.id));
  for (const id of ids) {
    db.prepare('UPDATE dienstrooster_verzending SET controles = controles + 1, laatste_controle_op = ? WHERE id = ?').run(now.toISOString(), id);
  }

  // Only when the mailbox could be read: a second run in the flow that did succeed must be known first.
  if (postvak.ok) await stuurOpnieuw(ids, now);

  const over = wachtend().filter((r) => ids.has(r.id) && r.gemeld_op === null);
  const eerste = eersteTerugmelding();
  const melden = over.filter((r) => r.gewaarschuwd_op === null && r.afgehandeld_op === null && blijftUit(r, eerste));
  const uitkomst = { bevestigd: ids.size - over.length, gewaarschuwd: 0 };
  if (melden.length === 0) return uitkomst;
  // Only mails to one person: not one warning after another. They come along with the next.
  if (melden.every((r) => LOS.has(r.soort)) && now.getTime() - laatsteWaarschuwing() < LOS_WAARSCHUWEN_MS) return uitkomst;
  // Imported when needed: lib/aiosMail.ts imports this module.
  const aan = (await import('@/lib/aiosMail')).aiosStroomAdres();
  if (!aan || !(await stuurWaarschuwing(aan, 'Dienstrooster AIOS: verzending niet bevestigd', waarschuwing(melden, postvak.ok ? null : postvak.message)))) return uitkomst;
  for (const r of melden) db.prepare('UPDATE dienstrooster_verzending SET gewaarschuwd_op = ? WHERE id = ?').run(now.toISOString(), r.id);
  return { ...uitkomst, gewaarschuwd: melden.length };
}

/** Mails about an open request; once it was answered or withdrawn they would only confuse. */
const OVER_VERZOEK = new Set<VerzendlijstSoort>(['RUILVERZOEK', 'RUIL_BEVESTIGING', 'RUIL_HERINNERING', 'RUIL_HERINNERING_BEVESTIGING']);

/** Voorlopig, definitief or withdrawn: only the last of these is still true. */
const STAND_VAN_ROOSTER = new Set<VerzendlijstSoort>(['ROOSTER_VOORLOPIG', 'ROOSTER_DEFINITIEF', 'ROOSTER_INGETROKKEN']);

/** Whether something that went out later makes this mailing out of date, or is the same one sent again by hand. */
function achterhaald(rij: Rij): boolean {
  const later = db
    .prepare('SELECT soort, codenamen_json FROM dienstrooster_verzending WHERE period_id = ? AND dienst = ? AND rowid > (SELECT rowid FROM dienstrooster_verzending WHERE id = ?)')
    .all(rij.period_id, DIENST, rij.id) as Array<{ soort: VerzendlijstSoort; codenamen_json: string }>;
  const mijn = new Set(JSON.parse(rij.codenamen_json) as string[]);
  return later.some((l) => {
    const zijn = new Set(JSON.parse(l.codenamen_json) as string[]);
    // The same one again counts only when it reached everyone of this one: a mail to one person leaves the rest without.
    if (l.soort === rij.soort) return (!LOS.has(rij.soort) || rij.soort === 'LINK_AANVRAAG') && [...mijn].every((c) => zijn.has(c));
    if (l.soort === 'ROOSTER_INGETROKKEN') return rij.soort.startsWith('ROOSTER_') || rij.soort.startsWith('RUIL');
    if (STAND_VAN_ROOSTER.has(l.soort) && STAND_VAN_ROOSTER.has(rij.soort)) return true;
    if (![...mijn].some((c) => zijn.has(c))) return false;
    return OVER_VERZOEK.has(rij.soort) && (l.soort === 'RUIL_INGETROKKEN' || l.soort === 'RUIL_UITKOMST');
  });
}

/**
 * Sends the mailings again whose script failed (2.100.0), oldest first. Recorded before it goes: should the server
 * stop halfway, nobody gets a mail twice. When Gmail refuses, everything stays as it was until the next look.
 */
async function stuurOpnieuw(ids: Set<string>, now: Date): Promise<void> {
  const rijen = (db.prepare('SELECT * FROM dienstrooster_verzending WHERE dienst = ? AND fout IS NOT NULL ORDER BY verstuurd_op, rowid').all(DIENST) as Rij[]).filter(
    (r) => ids.has(r.id) && gaatOpnieuw(r)
  );
  for (const rij of rijen) {
    if (achterhaald(rij)) {
      db.prepare('UPDATE dienstrooster_verzending SET opnieuw_json = NULL WHERE id = ?').run(rij.id);
      continue;
    }
    const zet = db.prepare(
      'UPDATE dienstrooster_verzending SET code_hash = ?, gemeld_op = ?, uitslag_json = ?, fout = ?, controles = ?, laatste_controle_op = ?, pogingen = ? WHERE id = ?'
    );
    const code = generateAccessToken();
    const zonderAdres = Object.entries(JSON.parse(rij.uitslag_json ?? '{}') as Uitslag).filter(([, u]) => u === '2');
    zet.run(hashToken(code), null, JSON.stringify(Object.fromEntries(zonderAdres)), null, 0, now.toISOString(), rij.pogingen + 1, rij.id);
    // Imported when needed: the module that sends imports this one.
    const { stuurAiosVersleuteld } = await import('./aiosMail');
    const uit = await stuurAiosVersleuteld(omslag(metNieuweCode(rij.opnieuw_json!, code)));
    if (uit.ok) continue;
    zet.run(rij.code_hash, rij.gemeld_op, rij.uitslag_json, rij.fout, rij.controles, rij.laatste_controle_op, rij.pogingen, rij.id);
    return;
  }
}

function laatsteWaarschuwing(): number {
  const op = (db.prepare('SELECT MAX(gewaarschuwd_op) AS op FROM dienstrooster_verzending WHERE dienst = ?').get(DIENST) as { op: string | null }).op;
  return op ? Date.parse(op) : -Infinity;
}

/** The warning. No codenamen: which mailing it is, is enough. */
function waarschuwing(rijen: Array<Rij & { periode: string }>, postvakFout: string | null): string {
  const regels = rijen.map((r) => {
    const v = lees(r, null);
    const op = localIsoMinute(new Date(r.verstuurd_op));
    return `- ${DIENST_TEKST}: ${v.soort} voor ${r.periode}, ${v.aantal} ${v.aantal === 1 ? 'mail' : 'mails'}, verstuurd op ${isoNaarInvoer(op.slice(0, 10))} om ${op.slice(11)}`;
  });
  return `De stroom in Power Automate heeft niet bevestigd dat deze mails zijn verstuurd:

${regels.join('\n')}

${
    postvakFout
      ? `Let op: de app kon het postvak niet lezen. Misschien is de bevestiging er dus wel. ${postvakFout}`
      : 'De app keek twee keer, met een half uur ertussen. Er was geen bevestiging.'
  }

Wat je kunt doen:
1. Kijk of het rapport van de stroom in dit postvak staat. Daarin staat wie de mail kreeg.
2. Staat het er niet, kijk dan in Power Automate of de stroom aan staat en of de laatste uitvoering is mislukt.
3. Verstuur de mails pas opnieuw als je zeker weet dat ze niet zijn aangekomen. Anders krijgt iedereen ze twee keer.

De app blijft tot een dag na het versturen elk uur kijken. Komt de bevestiging alsnog, dan staat dat vanzelf in de app.`;
}
