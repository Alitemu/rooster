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
const WACHTRIJ: Record<NaamDienst, string> = { ACHTERWACHT: 'dienstrooster_mail_queue', AIOS: 'dienstrooster_aios_mail_queue' };

/** The setting that says a dienst works with names; its value is NAMEN. */
export const standSleutel = (dienst: NaamDienst) => `namen.stand.${dienst}`;

/** A participant who is or was in a pool of this dienst. */
export const VAN_DIENST_SQL = `p.rol = 'DEELNEMER' AND EXISTS (
  SELECT 1 FROM dienstrooster_pool_membership pm JOIN dienstrooster_pool pl ON pl.id = pm.pool_id
  WHERE pm.person_id = p.id AND pl.type = ?)`;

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
      for (const m of mensen) zet.run(m.naam, m.codenaam, m.id);
      return mensen.length;
    })
    .immediate();
}

/** The codenamen back, also in the mails of this dienst that wait: from here on they go out readable. */
export function zetCodenamenTerug(db: Database.Database, dienst: NaamDienst): number {
  return db
    .transaction(() => {
      const mensen = db
        // The longest name first: "Anna de Vries" is gone from a mail before "Anna de Vr" could match inside it.
        .prepare(`SELECT p.id, p.codenaam, p.schuilnaam FROM dienstrooster_person p WHERE ${VAN_DIENST_SQL} AND p.schuilnaam IS NOT NULL ORDER BY length(p.codenaam) DESC`)
        .all(dienst) as Array<{ id: string; codenaam: string; schuilnaam: string }>;
      const inJson = (tekst: string) => JSON.stringify(tekst).slice(1, -1);
      const zet = db.prepare('UPDATE dienstrooster_person SET codenaam = ?, schuilnaam = NULL WHERE id = ?');
      const vervang = db.prepare(`UPDATE ${WACHTRIJ[dienst]} SET melding_json = replace(melding_json, ?, ?)`);
      for (const m of mensen) {
        zet.run(m.schuilnaam, m.id);
        vervang.run(inJson(m.codenaam), inJson(m.schuilnaam));
      }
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
