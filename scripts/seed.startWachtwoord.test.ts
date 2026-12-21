import { describe, it, expect } from 'vitest';
import { execFileSync } from 'child_process';
import fs from 'fs';
import path from 'path';
import Database from 'better-sqlite3';
import { verifyPassword } from '@/lib/auth';
import { DEFAULT_TEST_PASSWORD } from '@/lib/seedPassword';

/**
 * SEED_PLANNER_PASSWORD on a fresh database (2.25.2). A valid one becomes the beheerder's own password. One
 * that does not meet the rules used to be swapped for the public seed password with one line in the log,
 * while whoever set it believed the account opened with theirs. Now no account is made at all, and the next
 * start with a valid one makes it.
 */

const dir = path.resolve(__dirname, '..', '.test-data');
const file = path.join(dir, `seed-startwachtwoord-${process.pid}.test.db`);
const seed = (wachtwoord: string) =>
  execFileSync('npx', ['tsx', 'scripts/seed.ts', '--alleen-planner'], {
    cwd: path.resolve(__dirname, '..'),
    env: { ...process.env, DATABASE_URL: `file:${file}`, SEED_PLANNER_PASSWORD: wachtwoord },
    stdio: 'pipe',
  });
const accounts = () => {
  const db = new Database(file, { readonly: true });
  try {
    return db.prepare(`SELECT codenaam, wachtwoord_hash FROM dienstrooster_person WHERE rol IN ('ADMIN', 'PLANNER')`).all() as Array<{
      codenaam: string;
      wachtwoord_hash: string | null;
    }>;
  } finally {
    db.close();
  }
};

describe('seed.ts --alleen-planner with SEED_PLANNER_PASSWORD', () => {
  it('makes no account when the password does not meet the rules, and the beheerder with it once it does', async () => {
    fs.mkdirSync(dir, { recursive: true });
    for (const f of [file, `${file}-wal`, `${file}-shm`]) fs.rmSync(f, { force: true });
    try {
      let fout = '';
      try {
        seed('kort');
      } catch (e) {
        fout = String((e as { stderr?: Buffer }).stderr ?? '');
      }
      expect(fout).toContain('SEED_PLANNER_PASSWORD voldoet niet aan de eisen');
      expect(accounts()).toEqual([]);

      const eigen = 'Eigen-Wachtw00rd!';
      seed(eigen);
      const [admin, ...rest] = accounts();
      expect(rest).toEqual([]);
      expect(admin.codenaam).toBe('admin');
      expect(await verifyPassword(eigen, admin.wachtwoord_hash!)).toBe(true);
      expect(await verifyPassword(DEFAULT_TEST_PASSWORD, admin.wachtwoord_hash!)).toBe(false);
    } finally {
      for (const f of [file, `${file}-wal`, `${file}-shm`]) fs.rmSync(f, { force: true });
    }
  }, 120_000);
});
