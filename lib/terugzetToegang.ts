/**
 * Who can get in after a backup is put back (2.27.0).
 *
 * A backup holds the links, passwords and accounts of its own moment. Put
 * back as it was, it opened every door closed since: a link the planner had
 * withdrawn, an account the beheerder had switched off, a password changed
 * because someone else knew it, a session that was ended. Nobody thinks of
 * that while getting last week's roster back.
 *
 * So the roster comes from the backup and the doors stay as they are now:
 * - an account that is in both keeps its password, its role and whether it is
 *   on from now;
 * - an account the beheerder removed since comes back switched off (only the
 *   logboek still knows it);
 * - a link withdrawn by hand stays withdrawn. One that was only replaced by a
 *   newer link works again: the newer one is not in the backup, and its owner
 *   would have none at all. Unless a link of theirs for that period was
 *   withdrawn by hand after that, which was meant for the older ones too;
 * - every session ends, also of who is only in the backup: the number in a
 *   cookie (lib/sessionVersion.ts) says nothing about another database.
 *
 * What is only in the backup is as it is there. On a new server nothing
 * matches, and everyone gets back in with the password of then.
 *
 * lib/dbBackupTerugzetten.ts applies this to the file before it goes into the
 * live database, so there is no moment in which an old link works. Whoever
 * puts a file in place by hand gets everything of then (README).
 */

import type Database from 'better-sqlite3';

interface Account {
  id: string;
  rol: string;
  actief: number;
  wachtwoord_hash: string | null;
  wachtwoord_moet_wijzigen: number;
  sessie_versie: number;
}

export interface Toegang {
  accounts: Account[];
  /** The ids of the accounts the beheerder removed. */
  verwijderd: string[];
  /** The links that must not work, with when they were withdrawn. */
  dicht: Array<{ id: string; ingetrokken_op: string }>;
}

/** The doors as they are now, from the live database. */
export function leesToegang(nu: Database.Database): Toegang {
  return {
    accounts: nu.prepare('SELECT id, rol, actief, wachtwoord_hash, wachtwoord_moet_wijzigen, sessie_versie FROM dienstrooster_person').all() as Account[],
    verwijderd: (
      nu
        .prepare(
          `SELECT DISTINCT entiteit_id AS id FROM dienstrooster_audit_log
           WHERE entiteit = 'person' AND actie = 'DELETE' AND entiteit_id NOT IN (SELECT id FROM dienstrooster_person)`
        )
        .all() as Array<{ id: string }>
    ).map((r) => r.id),
    dicht: nu
      .prepare(
        `SELECT l.id, l.ingetrokken_op FROM dienstrooster_person_access_link l
         WHERE l.ingetrokken_op IS NOT NULL
           AND (l.vervangen_op IS NULL
                OR EXISTS (SELECT 1 FROM dienstrooster_person_access_link hand
                           WHERE hand.person_id = l.person_id AND hand.geldt_voor_periode_id IS l.geldt_voor_periode_id
                             AND hand.vervangen_op IS NULL AND hand.ingetrokken_op >= l.vervangen_op))`
      )
      .all() as Toegang['dicht'],
  };
}

/** Puts them on the database out of the backup. Says how many links and accounts it closed again. */
export function zetToegang(kandidaat: Database.Database, nu: Toegang): { links: number; accounts: number } {
  return kandidaat.transaction(() => {
    kandidaat.prepare('UPDATE dienstrooster_person SET sessie_versie = sessie_versie + 1').run();
    let accounts = 0;
    const stondAan = kandidaat.prepare('SELECT 1 FROM dienstrooster_person WHERE id = ? AND actief = 1');
    const alsNu = kandidaat.prepare(
      `UPDATE dienstrooster_person
       SET rol = ?, actief = ?, wachtwoord_hash = ?, wachtwoord_moet_wijzigen = ?, sessie_versie = MAX(sessie_versie, ? + 1)
       WHERE id = ?`
    );
    for (const a of nu.accounts) {
      if (!a.actief && stondAan.get(a.id)) accounts++;
      alsNu.run(a.rol, a.actief, a.wachtwoord_hash, a.wachtwoord_moet_wijzigen, a.sessie_versie, a.id);
    }
    const uit = kandidaat.prepare('UPDATE dienstrooster_person SET actief = 0 WHERE id = ? AND actief = 1');
    for (const id of nu.verwijderd) accounts += uit.run(id).changes;

    let links = 0;
    const intrekken = kandidaat.prepare('UPDATE dienstrooster_person_access_link SET ingetrokken_op = ? WHERE id = ? AND ingetrokken_op IS NULL');
    for (const l of nu.dicht) links += intrekken.run(l.ingetrokken_op, l.id).changes;
    return { links, accounts };
  })();
}
