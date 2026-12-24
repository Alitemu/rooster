/**
 * The way back from a version with real names (2.33.0, for the 2.99.0 that follows). That version puts someone's
 * name in `codenaam` and keeps the codenaam of before in a column of its own, `schuilnaam`. This version mails the
 * verzendlijst readable through Gmail, so on such a database it puts every codenaam back before anything can go
 * out: in the person's row and in the mails that still wait. A database without that column is left alone.
 *
 * Called when the database opens (db/client.ts), before the app or a script reads it. It throws when it cannot
 * finish: an app that does not start is better than names in a readable mail.
 */

import type Database from 'better-sqlite3';

const WACHTRIJEN = ['dienstrooster_mail_queue', 'dienstrooster_aios_mail_queue'];

/** Returns how many people got their codenaam back. */
export function zetCodenamenTerug(db: Database.Database): number {
  const kolommen = (db.prepare('PRAGMA table_info(dienstrooster_person)').all() as Array<{ name: string }>).map((c) => c.name);
  if (!kolommen.includes('schuilnaam')) return 0;
  const zoek = db.prepare(
    // The longest name first: "Anna de Vries" is gone from a mail before "Anna de Vr" could match inside it.
    `SELECT id, codenaam, schuilnaam FROM dienstrooster_person
     WHERE schuilnaam IS NOT NULL ORDER BY length(codenaam) DESC`
  );
  if (zoek.all().length === 0) return 0;
  return db
    .transaction(() => {
      const mensen = zoek.all() as Array<{ id: string; codenaam: string; schuilnaam: string }>;
      const zet = db.prepare('UPDATE dienstrooster_person SET codenaam = ? WHERE id = ?');
      // Out of the way first: one person's codenaam may be another's name for as long as this takes.
      for (const m of mensen) zet.run(`terug ${m.id}`, m.id);
      for (const m of mensen) zet.run(m.schuilnaam, m.id);
      // Done with it: a codenaam changed in this version stays changed at the next start.
      db.prepare('UPDATE dienstrooster_person SET schuilnaam = NULL').run();
      const inJson = (tekst: string) => JSON.stringify(tekst).slice(1, -1);
      for (const tabel of WACHTRIJEN) {
        const vervang = db.prepare(`UPDATE ${tabel} SET melding_json = replace(melding_json, ?, ?)`);
        for (const m of mensen) vervang.run(inJson(m.codenaam), inJson(m.schuilnaam));
      }
      return mensen.length;
    })
    .immediate();
}
