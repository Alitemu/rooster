/** A pool with people whose name and address are known, for the tests of 2.99.0 (lib/namen.ts). */
import { db } from '@/db/client';
import { standSleutel, type NaamDienst } from '@/db/namenZetten';

export interface Mens {
  id: string;
  codenaam: string;
}

export interface NamenWereld {
  pool: string;
  periode: string;
  mens(codenaam: string, naam?: { voornaam?: string; achternaam?: string; email?: string }, tot?: string): Mens;
  ruimOp(): void;
}

const NU = '2026-01-01T00:00:00.000Z';

export function namenWereld(dienst: NaamDienst): NamenWereld {
  const ruleset = crypto.randomUUID();
  const pool = crypto.randomUUID();
  const periode = crypto.randomUUID();
  const mensen: string[] = [];
  // Codenamen still, as after an update from before the names: a database without anybody starts with names.
  db.prepare(`DELETE FROM dienstrooster_app_setting WHERE sleutel LIKE 'namen.stand.%'`).run();
  db.prepare(`INSERT INTO dienstrooster_ruleset (id, naam, config_json, aangemaakt_op) VALUES (?, 'R', '{}', ?)`).run(ruleset, NU);
  db.prepare(`INSERT INTO dienstrooster_pool (id, naam, type, ruleset_id, aangemaakt_op) VALUES (?, 'Namenpool', ?, ?, ?)`).run(pool, dienst, ruleset, NU);
  db.prepare(
    `INSERT INTO dienstrooster_schedule_period (id, pool_id, naam, start_datum, eind_datum, deadline, status, basis_url, uitgenodigd_op, aangemaakt_op)
     VALUES (?, ?, 'Voorjaar 2099', '2099-03-02', '2099-04-26', '2099-02-01T17:00', 'OPEN', 'https://rooster.test', ?, ?)`
  ).run(periode, pool, NU, NU);
  if (dienst === 'AIOS') db.prepare(`INSERT INTO dienstrooster_aios_periode (period_id, uitgenodigd_op, basis_url) VALUES (?, ?, 'https://rooster.test')`).run(periode, NU);
  return {
    pool,
    periode,
    mens(codenaam, naam = {}, tot = '2099-12-31') {
      const id = crypto.randomUUID();
      mensen.push(id);
      db.prepare(`INSERT INTO dienstrooster_person (id, codenaam, rol, voornaam, achternaam, email, aangemaakt_op) VALUES (?, ?, 'DEELNEMER', ?, ?, ?, ?)`).run(
        id, codenaam, naam.voornaam ?? null, naam.achternaam ?? null, naam.email ?? null, NU
      );
      db.prepare(`INSERT INTO dienstrooster_pool_membership (id, person_id, pool_id, geldig_vanaf, geldig_tot) VALUES (?, ?, ?, '2020-01-01', ?)`).run(crypto.randomUUID(), id, pool, tot);
      return { id, codenaam };
    },
    ruimOp() {
      db.pragma('foreign_keys = OFF');
      try {
        const leden = (db.prepare('SELECT DISTINCT person_id FROM dienstrooster_pool_membership WHERE pool_id = ?').all(pool) as Array<{ person_id: string }>).map((r) => r.person_id);
        for (const id of new Set([...mensen, ...leden])) {
          db.prepare('DELETE FROM dienstrooster_person_access_link WHERE person_id = ?').run(id);
          db.prepare('DELETE FROM dienstrooster_pool_membership WHERE person_id = ?').run(id);
          db.prepare('DELETE FROM dienstrooster_person WHERE id = ?').run(id);
        }
        db.prepare('DELETE FROM dienstrooster_verzending WHERE period_id = ?').run(periode);
        db.prepare('DELETE FROM dienstrooster_mail_queue WHERE period_id = ?').run(periode);
        db.prepare('DELETE FROM dienstrooster_aios_mail_queue WHERE period_id = ?').run(periode);
        db.prepare('DELETE FROM dienstrooster_aios_periode WHERE period_id = ?').run(periode);
        db.prepare('DELETE FROM dienstrooster_schedule_period WHERE id = ?').run(periode);
        db.prepare('DELETE FROM dienstrooster_pool WHERE id = ?').run(pool);
        db.prepare('DELETE FROM dienstrooster_ruleset WHERE id = ?').run(ruleset);
        db.prepare(`DELETE FROM dienstrooster_app_setting WHERE sleutel LIKE 'namen.%' OR sleutel LIKE 'stroom.%' OR sleutel LIKE '%terugmelding.eerste_op'`).run();
      } finally {
        db.pragma('foreign_keys = ON');
      }
    },
  };
}

export const zetStand = (dienst: NaamDienst, stand: 'NAMEN' | 'CODENAMEN') =>
  db.prepare(`INSERT INTO dienstrooster_app_setting (sleutel, waarde, gewijzigd_op) VALUES (?, ?, ?) ON CONFLICT(sleutel) DO UPDATE SET waarde = excluded.waarde`).run(standSleutel(dienst), stand, NU);

export const persoonRij = (id: string) =>
  db.prepare('SELECT codenaam, schuilnaam, voornaam, achternaam, email FROM dienstrooster_person WHERE id = ?').get(id) as Record<string, string | null>;
