/**
 * The switch between codenamen and names, in the database itself (2.99.0, lib/namen.ts decides when).
 *
 * Every screen, list and mail reads `codenaam`. While a dienst works with names that column holds the whole name
 * and `schuilnaam` keeps the codenaam; back again, the codenaam returns and schuilnaam is empty. Everything else
 * hangs on the person's id. Takes the database as an argument: it also runs when the database opens.
 */

import type Database from 'better-sqlite3';

export type NaamDienst = 'ACHTERWACHT' | 'AIOS';
const DIENSTEN: NaamDienst[] = ['ACHTERWACHT', 'AIOS'];

/** The setting that says a dienst works with names; its value is NAMEN. */
export const standSleutel = (dienst: NaamDienst) => `namen.stand.${dienst}`;

/**
 * A participant of this dienst. Their own dienst_type says so since 2.100.0, set when they are added and when a
 * membership is removed (lib/poolLeden.ts): somebody taken out of every pool stays findable, or their name could
 * neither be erased nor put back to a codenaam. Without one, their memberships do.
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
 * read, so a table added later takes part by itself. A name holds no quote or backslash (lib/persoonNaam.ts), so
 * inside JSON it is written the same.
 */
export function vervangNamen(db: Database.Database, paren: Array<{ van: string; naar: string }>): void {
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

/** Everyone of the dienst whose name is known and who still goes by a codenaam. Returns how many changed. */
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
      for (const m of mensen) zet.run(schermNaam(db, dienst, m.id, m.naam), m.codenaam, m.id);
      return mensen.length;
    })
    .immediate();
}

/**
 * Puts the codenaam back for these people: in the person, and in the place of their name everywhere else. A
 * codenaam somebody else took meanwhile (possible until 2.100.0) is replaced by a free one: the way back always works.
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

/** The codenamen back, also in the mails that wait and in what is kept of the mailings: from here on mail goes out readable. */
export function zetCodenamenTerug(db: Database.Database, dienst: NaamDienst): number {
  return db
    .transaction(() => {
      const mensen = db
        .prepare(`SELECT p.id, p.codenaam, p.schuilnaam FROM dienstrooster_person p WHERE ${VAN_DIENST_SQL} AND p.schuilnaam IS NOT NULL`)
        .all(dienst) as Array<{ id: string; codenaam: string; schuilnaam: string }>;
      zetCodenaamVoor(db, dienst, mensen);
      return mensen.length;
    })
    .immediate();
}

/**
 * When the database opens (db/client.ts): a version before 2.99.0 puts the codenamen back in a database with
 * names (2.33.0), so after a visit to it they go in again. A name that is taken meanwhile: that dienst keeps its
 * codenamen on the screen, its mail finds everyone by codenaam as well (lib/stroomBericht.ts).
 */
export function zetNamenBijStart(db: Database.Database): void {
  const tabel = db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'dienstrooster_app_setting'").get();
  if (!tabel) return;
  for (const dienst of DIENSTEN) {
    const stand = db.prepare('SELECT waarde FROM dienstrooster_app_setting WHERE sleutel = ?').get(standSleutel(dienst)) as { waarde: string } | undefined;
    if (stand?.waarde !== 'NAMEN') continue;
    try {
      zetNamen(db, dienst);
    } catch (error) {
      console.error(`[namen] de namen van ${dienst} konden niet worden teruggezet`, error);
    }
  }
}
