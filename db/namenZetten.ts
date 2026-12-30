/**
 * Putting the names in the place of the codenamen, in the database itself (2.99.0, lib/namen.ts decides when).
 *
 * Every screen, list and mail reads `codenaam`. That column holds the whole name, and `schuilnaam` keeps the codenaam:
 * it comes back when somebody's name is erased, and a version before 2.99.0 puts it back too (2.33.0). Everything
 * else hangs on the person's id. Takes the database as an argument: it also runs when the database opens.
 */

import type Database from 'better-sqlite3';

export type NaamDienst = 'ACHTERWACHT' | 'AIOS';
const DIENSTEN: NaamDienst[] = ['ACHTERWACHT', 'AIOS'];

/** The setting that says a dienst works with names: its value is NAMEN. Anything else: its codenamen still have to become names. */
export const standSleutel = (dienst: NaamDienst) => `namen.stand.${dienst}`;

/**
 * A participant of this dienst. Their own dienst_type says so since 2.100.0, set when they are added and when a
 * membership is removed (lib/poolLeden.ts): somebody taken out of every pool stays findable, or their name could
 * never be erased. Without one, their memberships do.
 */
export const VAN_DIENST_SQL = `p.rol = 'DEELNEMER' AND COALESCE(p.dienst_type, (
  SELECT pl.type FROM dienstrooster_pool_membership pm JOIN dienstrooster_pool pl ON pl.id = pm.pool_id
  WHERE pm.person_id = p.id LIMIT 1)) = ?`;

const veilig = (tekst: string) => tekst.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const LETTER = '[\\p{L}\\p{N}_-]';

/**
 * Puts another name in the place of a name in everything the app keeps besides the person: mailings and what
 * became of them, waiting mails, notifications, the logboek, typed texts (2.100.0). As a whole name only, and
 * never inside a longer name of somebody else ("Anna de Vries" in "Marie Anna de Vries"). Every text column is
 * read, so a table added later takes part by itself, except the tables in `behalve`. A name holds no quote or backslash (lib/persoonNaam.ts), so
 * inside JSON it is written the same.
 */
export function vervangNamen(db: Database.Database, paren: Array<{ van: string; naar: string }>, behalve: string[] = []): void {
  // A name that is somebody's now stays: the other dienst may have an Anna de Vries of its own (2.101.0).
  const vanIemand = db.prepare('SELECT 1 FROM dienstrooster_person WHERE codenaam = ?');
  const echt = paren.filter((p) => p.van !== '' && p.van !== p.naar && !vanIemand.get(p.van));
  if (echt.length === 0) return;
  const naar = new Map(echt.map((p) => [p.van, p.naar]));
  const langer = (db.prepare(`SELECT codenaam, voornaam || ' ' || achternaam AS naam FROM dienstrooster_person`).all() as Array<{ codenaam: string; naam: string | null }>)
    .flatMap((r) => [r.codenaam, r.naam ?? ''])
    .filter((n) => !naar.has(n) && echt.some((p) => n.includes(p.van)));
  const namen = [...naar.keys(), ...langer].sort((a, b) => b.length - a.length);
  const patroon = new RegExp(`(?<!${LETTER})(?:${namen.map(veilig).join('|')})(?!${LETTER})`, 'gu');
  const tabellen = db
    .prepare(`SELECT name FROM sqlite_master WHERE type = 'table' AND name LIKE 'dienstrooster_%' AND name <> 'dienstrooster_person'`)
    .all() as Array<{ name: string }>;
  for (const { name: tabel } of tabellen) {
    if (behalve.includes(tabel)) continue;
    const kolommen = (db.prepare(`PRAGMA table_info(${tabel})`).all() as Array<{ name: string; type: string }>).filter((k) => k.type.toUpperCase() === 'TEXT');
    for (const { name: kolom } of kolommen) {
      const rijen = db
        .prepare(`SELECT rowid AS rij, ${kolom} AS tekst FROM ${tabel} WHERE ${echt.map(() => `instr(${kolom}, ?) > 0`).join(' OR ')}`)
        .all(...echt.map((p) => p.van)) as Array<{ rij: number; tekst: string }>;
      const zet = db.prepare(`UPDATE ${tabel} SET ${kolom} = ? WHERE rowid = ?`);
      for (const r of rijen) {
        const nieuw = r.tekst.replace(patroon, (n) => naar.get(n) ?? n);
        if (nieuw !== r.tekst) zet.run(nieuw, r.rij);
      }
    }
  }
}

/** The next free codenaam (staf31, aios07): never one somebody has, or gets back later. */
export function vrijeCodenaam(db: Database.Database, dienst: NaamDienst): string {
  const voor = dienst === 'AIOS' ? 'aios' : 'staf';
  const alle = db.prepare('SELECT codenaam, schuilnaam FROM dienstrooster_person').all() as Array<{ codenaam: string; schuilnaam: string | null }>;
  const nummers = alle.flatMap((r) => [r.codenaam, r.schuilnaam ?? '']).map((n) => Number(n.match(new RegExp(`^${voor}(\\d{1,6})$`, 'i'))?.[1] ?? 0));
  return `${voor}${String(Math.max(0, ...nummers) + 1).padStart(2, '0')}`;
}

const ACHTERVOEGSEL: Record<NaamDienst, string> = { ACHTERWACHT: ' (staf)', AIOS: ' (AIOS)' };

/**
 * How a name reads on the screens of its dienst (2.101.0). Names are somebody's own per dienst, but `codenaam` is
 * unique over both: an AIOS who becomes staff is two people here (lib/dienstAccess.ts). Whoever gets the name second
 * has their dienst behind it. Mail to the person says their voornaam either way. A name twice in one dienst stays
 * as it is, and the database refuses it.
 */
export function schermNaam(db: Database.Database, dienst: NaamDienst, personId: string, naam: string): string {
  const ander = db
    .prepare(`SELECT ${VAN_DIENST_SQL} AS eigen FROM dienstrooster_person p WHERE p.codenaam = ? COLLATE NOCASE AND p.id <> ?`)
    .get(dienst, naam, personId) as { eigen: number } | undefined;
  return ander && !ander.eigen ? naam + ACHTERVOEGSEL[dienst] : naam;
}

/**
 * Everyone of the dienst whose name is known and who still goes by a codenaam, also in the texts that are kept: a
 * melding of last week names the same people (2.102.0). Not in the logboek: names do not pile up there. Returns how
 * many changed.
 */
export function zetNamen(db: Database.Database, dienst: NaamDienst): number {
  return db
    .transaction(() => {
      const mensen = db
        .prepare(
          `SELECT p.id, p.codenaam, p.voornaam || ' ' || p.achternaam AS naam FROM dienstrooster_person p
           WHERE ${VAN_DIENST_SQL} AND p.voornaam IS NOT NULL AND p.achternaam IS NOT NULL AND p.schuilnaam IS NULL`
        )
        .all(dienst) as Array<{ id: string; codenaam: string; naam: string }>;
      const zet = db.prepare('UPDATE dienstrooster_person SET codenaam = ?, schuilnaam = ? WHERE id = ?');
      const paren = mensen.map((m) => {
        const naar = schermNaam(db, dienst, m.id, m.naam);
        zet.run(naar, m.codenaam, m.id);
        return { van: m.codenaam, naar };
      });
      vervangNamen(db, paren, ['dienstrooster_audit_log']);
      return mensen.length;
    })
    .immediate();
}

/**
 * Puts the codenaam back for these people, whose name is erased (lib/namenWissen.ts): in the person, and in the place
 * of their name everywhere else. A codenaam somebody else took meanwhile (possible until 2.100.0) is replaced by a free one.
 */
export function zetCodenaamVoor(db: Database.Database, dienst: NaamDienst, mensen: Array<{ id: string; codenaam: string; schuilnaam: string }>): void {
  const bezet = db.prepare('SELECT 1 FROM dienstrooster_person WHERE codenaam = ? COLLATE NOCASE AND id <> ?');
  const zet = db.prepare('UPDATE dienstrooster_person SET codenaam = ?, schuilnaam = NULL WHERE id = ?');
  const paren = mensen.map((m) => {
    const naar = bezet.get(m.schuilnaam, m.id) ? vrijeCodenaam(db, dienst) : m.schuilnaam;
    zet.run(naar, m.id);
    return { van: m.codenaam, naar };
  });
  vervangNamen(db, paren);
}

/** Where somebody whose memberships are gone still shows which dienst was theirs: the table, and how it leads to a pool. */
const SPOREN: Array<[tabel: string, via: string]> = [
  ['dienstrooster_ledger_entry', 'pl.id = x.pool_id'],
  ['dienstrooster_submission', 'pl.id = (SELECT pool_id FROM dienstrooster_schedule_period WHERE id = x.schedule_period_id)'],
  ['dienstrooster_assignment', 'pl.id = (SELECT pool_id FROM dienstrooster_schedule_period WHERE id = x.schedule_version_id)'],
  ['dienstrooster_availability', 'pl.id = (SELECT p.pool_id FROM dienstrooster_shift_slot s JOIN dienstrooster_schedule_period p ON p.id = s.period_id WHERE s.id = x.slot_id)'],
  ['dienstrooster_person_access_link', 'pl.id = (SELECT pool_id FROM dienstrooster_schedule_period WHERE id = x.geldt_voor_periode_id)'],
];

/**
 * Writes down whose dienst a participant is whose memberships were all removed by a version before 2.100.0, which
 * did not keep it (2.102.0). Without it they are in no list: nobody could give them a name, and adding them again
 * made a new person without their saldo.
 */
export function legDienstVastVanVroeger(db: Database.Database): void {
  const wie = `p.rol = 'DEELNEMER' AND p.dienst_type IS NULL AND NOT EXISTS (SELECT 1 FROM dienstrooster_pool_membership m WHERE m.person_id = p.id)`;
  if (!db.prepare(`SELECT 1 FROM dienstrooster_person p WHERE ${wie} LIMIT 1`).get()) return;
  for (const [tabel, via] of SPOREN) {
    if (!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(tabel)) continue;
    db.prepare(
      `UPDATE dienstrooster_person AS p SET dienst_type = (SELECT pl.type FROM ${tabel} x JOIN dienstrooster_pool pl ON ${via} WHERE x.person_id = p.id LIMIT 1) WHERE ${wie}`
    ).run();
  }
}

/**
 * When the database opens (db/client.ts).
 * - A dienst that works with names: a version before 2.99.0 puts the codenamen back (2.33.0), so after a visit to it
 *   the names go in again. A name that is taken meanwhile: that dienst keeps its codenamen on the screen, its mail
 *   finds everyone by codenaam as well (lib/stroomBericht.ts).
 * - A dienst that never had a participant works with names from the start (2.102.0): a new installation.
 * - Any other dienst comes from before the names. The planner fills them in and confirms the list (lib/namen.ts
 *   zetOm); until then it mails nothing.
 */
export function zetNamenBijStart(db: Database.Database): void {
  const tabel = db.prepare("SELECT COUNT(*) AS n FROM sqlite_master WHERE type = 'table' AND name IN ('dienstrooster_app_setting', 'dienstrooster_pool_membership')").get() as { n: number };
  if (tabel.n < 2) return;
  legDienstVastVanVroeger(db);
  for (const dienst of DIENSTEN) {
    const stand = db.prepare('SELECT waarde FROM dienstrooster_app_setting WHERE sleutel = ?').get(standSleutel(dienst)) as { waarde: string } | undefined;
    if (stand?.waarde !== 'NAMEN') {
      if (db.prepare(`SELECT 1 FROM dienstrooster_person p WHERE ${VAN_DIENST_SQL} LIMIT 1`).get(dienst)) continue;
      db.prepare(
        `INSERT INTO dienstrooster_app_setting (sleutel, waarde, gewijzigd_op) VALUES (?, 'NAMEN', ?)
         ON CONFLICT(sleutel) DO UPDATE SET waarde = excluded.waarde, gewijzigd_op = excluded.gewijzigd_op`
      ).run(standSleutel(dienst), new Date().toISOString());
    }
    try {
      zetNamen(db, dienst);
    } catch (error) {
      console.error(`[namen] de namen van ${dienst} konden niet worden teruggezet`, error);
    }
  }
}
