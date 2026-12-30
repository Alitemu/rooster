/**
 * What goes to the flow (2.99.0): the ready mails with the addresses, encrypted, so Gmail sees no name, no address
 * and no personal link. Nothing goes to it in another way (2.102.0). Shared by both diensten, which use one flow
 * and one key.
 *
 * The attachment is AES-256-GCM: {formaat, iv, gegevens}, gegevens being the ciphertext with the tag behind it and
 * the word in `formaat` as additional data. docs/power-automate/dienstrooster-ontsleutelen.ts opens it inside Excel,
 * lib/stroomBericht.test.ts holds the two together. Next to it, readable, only what the flow needs when it
 * cannot open it: `dienst`, the code of the mailing and where to report to.
 *
 * Its subject differs from the readable verzendlijst of the versions before 2.102.0, so an old flow with an Excel
 * list never picks it up.
 */

import crypto from 'crypto';
import { db } from '@/db/client';
import { metNamen, type NaamDienst } from './namen';
import { leesInstelling, zetInstelling } from './appSettings';
import { writeAuditLog } from './auditLog';
import { controleerAdres } from './persoonNaam';
import { decryptSetting, encryptSetting } from './settingsCrypto';

/** Must match the filter of the flow's trigger (docs/stroom-met-namen.md). */
export const VERSLEUTELD_SUBJECT = 'DIENSTROOSTER-VERSLEUTELD';
export const VERSLEUTELD_BESTAND = 'verzendlijst.versleuteld.json';
/** Must match FORMAAT in the Office Script. */
const FORMAAT = 'dienstrooster-versleuteld-1';

const SLEUTEL = 'stroom.sleutel';
const roosterbureauSleutel = (dienst: NaamDienst) => `namen.roosterbureau.${dienst}`;

/** The key, 64 hex characters, or null: none made yet, or the session secret changed and it cannot be read. */
export function stroomSleutel(): string | null {
  const opgeslagen = leesInstelling(SLEUTEL);
  return opgeslagen ? decryptSetting(opgeslagen) : null;
}

const GEEN_SLEUTEL = 'De sleutel van de stroom ontbreekt of is niet meer te lezen. De beheerder maakt een nieuwe bij Namen en adressen en zet die in de stroom.';

/**
 * Why this dienst cannot mail its people yet, whatever the Gmail account; null when it can (2.102.0). Everything that
 * goes to the flow asks this first, so no mail with a codenaam in it ever leaves.
 */
export function mailTegengehouden(dienst: NaamDienst): string | null {
  if (!metNamen(dienst)) {
    return 'Deze dienst heeft nog codenamen. Vul bij Namen en adressen van iedereen de naam en het e-mailadres in en bevestig de lijst. Tot die tijd verstuurt de app niets.';
  }
  return stroomSleutel() ? null : GEEN_SLEUTEL;
}

/** A new key. The one before stops working in the flow at once; the caller says so. */
export function maakStroomSleutel(actorId: string): string {
  const sleutel = crypto.randomBytes(32).toString('hex');
  const vernieuwd = leesInstelling(SLEUTEL) !== undefined;
  zetInstelling(SLEUTEL, encryptSetting(sleutel), actorId);
  // What waits for another try was encrypted with the key before (2.100.0, lib/verzending.ts).
  db.prepare('UPDATE dienstrooster_verzending SET opnieuw_json = NULL WHERE opnieuw_json IS NOT NULL').run();
  writeAuditLog({ actorId, entiteit: 'app_setting', entiteitId: SLEUTEL, actie: vernieuwd ? 'UPDATE' : 'CREATE', nieuw: { wijziging: vernieuwd ? 'sleutel van de stroom vernieuwd' : 'sleutel van de stroom gemaakt' } });
  return sleutel;
}

export function logSleutelGetoond(actorId: string): void {
  writeAuditLog({ actorId, entiteit: 'app_setting', entiteitId: SLEUTEL, actie: 'UPDATE', nieuw: { wijziging: 'sleutel van de stroom bekeken' } });
}

export function versleutel(tekst: string, sleutel: string): { formaat: string; iv: string; gegevens: string } {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', Buffer.from(sleutel, 'hex'), iv);
  cipher.setAAD(Buffer.from(FORMAAT, 'ascii'));
  const gegevens = Buffer.concat([cipher.update(tekst, 'utf8'), cipher.final(), cipher.getAuthTag()]);
  return { formaat: FORMAAT, iv: iv.toString('base64'), gegevens: gegevens.toString('base64') };
}

/** The address of the roosterbureau of a dienst; the flow used to find it in the Excel list. */
export function roosterbureauAdres(dienst: NaamDienst): string | null {
  return leesInstelling(roosterbureauSleutel(dienst)) ?? null;
}

export function bewaarRoosterbureauAdres(dienst: NaamDienst, ruw: unknown, actorId: string): { ok: true } | { ok: false; melding: string } {
  const leeg = typeof ruw === 'string' && ruw.trim() === '';
  const adres = leeg ? null : controleerAdres(ruw);
  if (adres && !adres.ok) return adres;
  zetInstelling(roosterbureauSleutel(dienst), adres?.email ?? null, actorId);
  writeAuditLog({ actorId, entiteit: 'app_setting', entiteitId: roosterbureauSleutel(dienst), actie: 'UPDATE', nieuw: { wijziging: 'adres van het roosterbureau gewijzigd', dienst } });
  return { ok: true };
}

/** What both diensten's verzendlijst have in common (lib/verzendlijst.ts, lib/aiosVerzendlijst.ts). */
export interface Lijst {
  dienst: NaamDienst;
  soort: string;
  automatisch: boolean;
  periode: string;
  verstuurd_op: string;
  berichten: Array<{ codenaam: string; onderwerp: string; tekst: string; cc?: string[] }>;
}

/** One ready mail in the decrypted attachment. `nr` is what the flow reports back: never a name. */
export interface StroomMail {
  nr: number;
  aan: string;
  cc: string;
  onderwerp: string;
  html: string;
}

/** The people of a mailing in the order of their numbers, as the administration keeps them (codenamen_json). */
export const mensenVan = (berichten: Array<{ codenaam: string }>) => [...new Set(berichten.map((b) => b.codenaam))];

const naarHtml = (tekst: string) =>
  tekst.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;').replace(/\r?\n/g, '<br>');

/**
 * The mails with names and addresses filled in. In a mail to a person their own name is their voornaam ("Beste
 * Anna"), everyone else's the whole name. A mail that waited in the queue since before the codenamen became names
 * still holds them, hence the look at schuilnaam. Who has no address is left out and named in `zonderAdres`.
 */
export function vulNamenIn(lijst: Lijst, planner: string | null): { mails: StroomMail[]; zonderAdres: string[] } {
  const zoek = db.prepare(
    `SELECT codenaam, voornaam, email FROM dienstrooster_person WHERE rol = 'DEELNEMER' AND (codenaam = ? OR schuilnaam = ?) ORDER BY codenaam = ? DESC LIMIT 1`
  );
  const wie = (c: string) => zoek.get(c, c, c) as { codenaam: string; voornaam: string | null; email: string | null } | undefined;
  const adres = (c: string): string | null => (c === 'Planner' ? planner : c === 'Roosterbureau' ? roosterbureauAdres(lijst.dienst) : (wie(c)?.email ?? null));
  const nummers = mensenVan(lijst.berichten);
  const mails: StroomMail[] = [];
  const zonderAdres = new Set<string>();
  for (const b of lijst.berichten) {
    const aan = adres(b.codenaam);
    if (!aan) {
      zonderAdres.add(b.codenaam);
      continue;
    }
    const vul = (tekst: string) =>
      tekst.replace(/\{\[([^\]]*)\]\}/g, (_, c: string) => {
        if (c === 'Planner' || c === 'Roosterbureau') return c.toLowerCase();
        const p = wie(c);
        return (c === b.codenaam && p?.voornaam) || p?.codenaam || c;
      });
    mails.push({
      nr: nummers.indexOf(b.codenaam),
      aan,
      cc: [...new Set((b.cc ?? []).map(adres))].filter((a) => a && a !== aan).join(';'),
      onderwerp: vul(b.onderwerp),
      html: naarHtml(vul(b.tekst)),
    });
  }
  return { mails, zonderAdres: [...zonderAdres] };
}

/** The mail around the attachment; the same whether it goes for the first time or again. */
export function omslag(json: string): { onderwerp: string; tekst: string; bestand: string; json: string } {
  return {
    onderwerp: VERSLEUTELD_SUBJECT,
    tekst: 'Versleutelde verzendlijst in de bijlage.\nDeze mail is automatisch verstuurd door Dienstrooster voor de Power Automate-stroom.',
    bestand: VERSLEUTELD_BESTAND,
    json,
  };
}

/** The same attachment with another code, so an old failure in the mailbox says nothing about this try (2.100.0). */
export const metNieuweCode = (json: string, code: string): string => JSON.stringify({ ...(JSON.parse(json) as object), terugmeld_code: code });

export type VersleuteldeMail = { ok: true; onderwerp: string; tekst: string; bestand: string; json: string; zonderAdres: string[] } | { ok: false; message: string };

/** The mail to the flow for one mailing, or why it cannot go out. */
export function versleuteldeMail(lijst: Lijst, planner: string | null, terugmelden: { code: string; aan: string } | null): VersleuteldeMail {
  const sleutel = stroomSleutel();
  if (!sleutel) return { ok: false, message: GEEN_SLEUTEL };
  const { mails, zonderAdres } = vulNamenIn(lijst, planner);
  // Without the name: whoever sends writes this in the server's log too (2.101.0).
  if (mails.length === 0) return { ok: false, message: 'Er is niets verstuurd, want het e-mailadres ontbreekt in de app. Vul het aan bij Namen en adressen.' };
  const inhoud = {
    dienst: lijst.dienst,
    soort: lijst.soort,
    periode: lijst.periode,
    automatisch: lijst.automatisch,
    aantal: mails.length,
    // Now, not when the list was made: the flow refuses what is older than two days (2.101.0), and a mail may have waited longer.
    verstuurd_op: new Date().toISOString(),
    berichten: mails,
  };
  return {
    ok: true,
    ...omslag(JSON.stringify({ ...versleutel(JSON.stringify(inhoud), sleutel), dienst: lijst.dienst, terugmeld_code: terugmelden?.code ?? '', terugmeld_aan: terugmelden?.aan ?? '' })),
    zonderAdres,
  };
}
