/**
 * Seed script for Dienstrooster
 * Creates 31 pseudonymous staff members with sample data
 *
 * Usage: npm run seed
 */

import Database from 'better-sqlite3';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { v4 as uuid } from 'uuid';
import { hashToken, hashPassword, validatePasswordStrength, generateAccessToken } from '../lib/auth';
import { generateSlotsForPeriod } from '../lib/slotGeneration';
import { createSetupToken } from '../lib/setupToken';
import { verschuifDagen, verschuif } from './demoKalender.mjs';
// The planner account gets this password set directly by the seed, on
// explicit request - a known password checked into git that's trivial to
// type on a phone during testing, no /planner/login "first run" form or
// separate .env file needed. It still goes through the exact same
// validatePasswordStrength/hashPassword lib/auth.ts uses for that form -
// only the source of the password changed, not the strength rule.
//
// The value lives in its own module because the startup check in
// instrumentation-node.ts warns while an account still has it, and has to
// compare against exactly the same string - a second copy would drift, and
// the half that drifts is the warning.
import { DEFAULT_TEST_PASSWORD } from '../lib/seedPassword';
import { markStafRenamed, renamePersoonToStaf, stafCodenaam } from '../lib/startParticipants';
import { ensureAiosPool } from '../lib/aiosPool';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

/**
 * Resolve which password the freshly-created planner account gets: the
 * gitignored SEED_PLANNER_PASSWORD override if one is set and valid,
 * otherwise the git-committed default above.
 *
 * This must happen here, at creation time, rather than relying on
 * scripts/claim-password.ts to apply the override afterwards -
 * docker-entrypoint.sh runs this seed before that script, and this insert
 * always sets a non-NULL wachtwoord_hash, so claim-password's "only touch
 * an account with wachtwoord_hash IS NULL" guard would always find the
 * account already claimed and silently skip, making the documented
 * .env.example override permanently ineffective.
 */
async function resolvePlannerPassword(): Promise<{ hash: string; usedOverride: boolean }> {
  const override = process.env.SEED_PLANNER_PASSWORD;
  if (!override) return { hash: await hashPassword(DEFAULT_TEST_PASSWORD), usedOverride: false };

  const errors = validatePasswordStrength(override);
  if (errors.length > 0) {
    // No account with the public seed password instead (2.25.2): whoever set this believes the account
    // opens with theirs, and the one warning about the other is easy to miss in the log. Nothing is
    // created, so the database stays without an account and the next start, with a valid one, makes it.
    // This only runs on a database without staff accounts: an existing installation never gets here.
    throw new Error(
      `SEED_PLANNER_PASSWORD voldoet niet aan de eisen (${errors.join(', ')}). Er is geen account aangemaakt. ` +
        'Pas het wachtwoord in .env aan en voer docker compose up -d uit.'
    );
  }

  return { hash: await hashPassword(override), usedOverride: true };
}

/**
 * Resolve the database the same way db/client.ts does.
 *
 * This used to be hardcoded to <repo>/rooster.db, which is right locally
 * and silently wrong in Docker: compose runs the app against
 * DATABASE_URL=file:/data/rooster.db, so `docker compose exec web npm run
 * seed` filled /app/rooster.db while the running app kept reading the
 * still-empty volume - an app with no data and no error to explain it.
 */
function resolveDbPath(): string {
  const raw = process.env.DATABASE_URL || 'file:./rooster.db';
  let filePath = raw;
  if (filePath.startsWith('file:')) {
    filePath = filePath.slice(5);
    if (filePath.startsWith('//')) filePath = filePath.slice(2);
  }
  if (path.isAbsolute(filePath)) return filePath;
  // Relative paths are relative to the repo root, not to wherever the
  // script happens to be invoked from.
  return path.resolve(__dirname, '..', filePath);
}

const dbPath = resolveDbPath();

console.log(`Seeding database at: ${dbPath}`);

const db = new Database(dbPath);

// Enable WAL mode
db.pragma('journal_mode = WAL');

/**
 * Create tables (mirror schema.ts).
 *
 * `id TEXT PRIMARY KEY NOT NULL` is not redundant, however much it reads
 * like it. SQLite only rejects a NULL primary key for an INTEGER PRIMARY
 * KEY; for every other type it accepts one, a documented quirk kept for
 * backwards compatibility. Without the explicit NOT NULL these tables
 * accepted a row with no id at all - and since SEED_ON_START defaults to
 * true, this file, not db/migrations, is what builds the schema on a real
 * deployment. scripts/schema-drift.mjs compares the two.
 */
async function createTables() {
  db.exec(`
    CREATE TABLE IF NOT EXISTS dienstrooster_person (
      id TEXT PRIMARY KEY NOT NULL,
      codenaam TEXT NOT NULL UNIQUE,
      rol TEXT NOT NULL CHECK(rol IN ('ADMIN', 'PLANNER', 'DEELNEMER')),
      actief INTEGER NOT NULL DEFAULT 1,
      wachtwoord_hash TEXT,
      totp_secret TEXT,
      sessie_versie INTEGER NOT NULL DEFAULT 1,
      aangemaakt_op TEXT NOT NULL,
      wachtwoord_moet_wijzigen INTEGER NOT NULL DEFAULT 0,
      dienst_type TEXT,
      voornaam TEXT,
      achternaam TEXT,
      email TEXT,
      schuilnaam TEXT
    );

    CREATE TABLE IF NOT EXISTS dienstrooster_person_access_link (
      id TEXT PRIMARY KEY NOT NULL,
      person_id TEXT NOT NULL REFERENCES dienstrooster_person(id),
      token_hash TEXT NOT NULL UNIQUE,
      geldt_voor_periode_id TEXT REFERENCES dienstrooster_schedule_period(id),
      aangemaakt_op TEXT NOT NULL,
      ingetrokken_op TEXT,
      laatst_gebruikt_op TEXT,
      soort TEXT NOT NULL DEFAULT 'ROOSTER',
      vervangen_op TEXT
    );

    CREATE INDEX IF NOT EXISTS person_access_link_person_idx
      ON dienstrooster_person_access_link(person_id);

    CREATE TABLE IF NOT EXISTS dienstrooster_pool (
      id TEXT PRIMARY KEY NOT NULL,
      naam TEXT NOT NULL,
      type TEXT NOT NULL DEFAULT 'ACHTERWACHT'
        CHECK(type IN ('ACHTERWACHT', 'NEURO', 'KINDER', 'INTERVENTIE', 'AIOS')),
      ruleset_id TEXT NOT NULL REFERENCES dienstrooster_ruleset(id),
      verdeelmodus TEXT NOT NULL DEFAULT 'GELIJK'
        CHECK(verdeelmodus IN ('GELIJK', 'NAAR_RATO')),
      actief INTEGER NOT NULL DEFAULT 1,
      aangemaakt_op TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS dienstrooster_ruleset (
      id TEXT PRIMARY KEY NOT NULL,
      naam TEXT NOT NULL,
      config_json TEXT NOT NULL,
      versie INTEGER NOT NULL DEFAULT 1,
      aangemaakt_op TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS dienstrooster_pool_membership (
      id TEXT PRIMARY KEY NOT NULL,
      person_id TEXT NOT NULL REFERENCES dienstrooster_person(id),
      pool_id TEXT NOT NULL REFERENCES dienstrooster_pool(id),
      deelnamefactor REAL NOT NULL DEFAULT 1.0,
      geldig_vanaf TEXT NOT NULL,
      geldig_tot TEXT NOT NULL
    );

    CREATE UNIQUE INDEX IF NOT EXISTS pool_membership_uniq
      ON dienstrooster_pool_membership(person_id, pool_id, geldig_vanaf, geldig_tot);

    CREATE TABLE IF NOT EXISTS dienstrooster_schedule_period (
      id TEXT PRIMARY KEY NOT NULL,
      pool_id TEXT NOT NULL REFERENCES dienstrooster_pool(id),
      naam TEXT NOT NULL,
      start_datum TEXT NOT NULL,
      eind_datum TEXT NOT NULL,
      deadline TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'CONCEPT'
        CHECK(status IN ('CONCEPT', 'OPEN', 'GESLOTEN', 'GEGENEREERD', 'GEPUBLICEERD')),
      bevroren_ruleset_json TEXT,
      overloop_bevestigd_op TEXT,
      gepubliceerd_op TEXT,
      gepubliceerd_door_person_id TEXT REFERENCES dienstrooster_person(id),
      row_version INTEGER NOT NULL DEFAULT 1,
      aangemaakt_op TEXT NOT NULL,
      verwijderd_op TEXT,
      auto_herinneren INTEGER NOT NULL DEFAULT 1,
      basis_url TEXT,
      uitgenodigd_op TEXT,
      definitief_op TEXT,
      definitief_door_person_id TEXT REFERENCES dienstrooster_person(id),
      voorlopig_rooster_json TEXT,
      definitief_deadline TEXT,
      voorlopig_gemaild_op TEXT,
      deadline_herinnering_op TEXT,
      rooster_ontvangers_json TEXT,
      vooraf_vastgelegd_op TEXT
    );

    CREATE TABLE IF NOT EXISTS dienstrooster_period_excluded_day (
      id TEXT PRIMARY KEY NOT NULL,
      period_id TEXT NOT NULL REFERENCES dienstrooster_schedule_period(id),
      datum TEXT NOT NULL,
      reden TEXT NOT NULL,
      bron_period_id TEXT REFERENCES dienstrooster_schedule_period(id)
    );

    CREATE UNIQUE INDEX IF NOT EXISTS period_excluded_day_uniq
      ON dienstrooster_period_excluded_day(period_id, datum);

    CREATE TABLE IF NOT EXISTS dienstrooster_prior_assignment (
      id TEXT PRIMARY KEY NOT NULL,
      period_id TEXT NOT NULL REFERENCES dienstrooster_schedule_period(id),
      datum TEXT NOT NULL,
      iso_jaar INTEGER NOT NULL,
      iso_week INTEGER NOT NULL,
      person_id TEXT REFERENCES dienstrooster_person(id),
      teller TEXT NOT NULL CHECK(teller IN ('AVOND', 'WEEKEND', 'FEESTDAG')),
      bron TEXT NOT NULL CHECK(bron IN ('AFGELEID', 'HANDMATIG', 'ONBEKEND')),
      bron_period_id TEXT REFERENCES dienstrooster_schedule_period(id),
      aangemaakt_door TEXT NOT NULL REFERENCES dienstrooster_person(id),
      aangemaakt_op TEXT NOT NULL
    );

    CREATE UNIQUE INDEX IF NOT EXISTS prior_assignment_uniq
      ON dienstrooster_prior_assignment(period_id, datum, teller);

    CREATE TABLE IF NOT EXISTS dienstrooster_shift_type (
      id TEXT PRIMARY KEY NOT NULL,
      pool_id TEXT NOT NULL REFERENCES dienstrooster_pool(id),
      naam TEXT NOT NULL,
      teller TEXT NOT NULL CHECK(teller IN ('AVOND', 'WEEKEND', 'FEESTDAG')),
      start_tijd TEXT,
      eind_tijd TEXT,
      code TEXT,
      soort TEXT CHECK(soort IN ('UITLOOP', 'DAG', 'AVOND', 'NACHT')),
      punten REAL
    );

    CREATE TABLE IF NOT EXISTS dienstrooster_shift_slot (
      id TEXT PRIMARY KEY NOT NULL,
      period_id TEXT NOT NULL REFERENCES dienstrooster_schedule_period(id),
      shift_type_id TEXT NOT NULL REFERENCES dienstrooster_shift_type(id),
      datum TEXT NOT NULL,
      iso_jaar INTEGER NOT NULL,
      iso_week INTEGER NOT NULL,
      weekend_id TEXT,
      is_feestdag INTEGER NOT NULL DEFAULT 0,
      feestdag_naam TEXT,
      feestdag_groep TEXT
        CHECK(feestdag_groep IN ('NIEUWJAAR', 'PASEN', 'KONINGSDAG', 'BEVRIJDINGSDAG', 'HEMELVAART', 'PINKSTEREN', 'KERST')),
      benodigd_aantal_personen INTEGER NOT NULL DEFAULT 1,
      shift_block_id TEXT
    );

    CREATE INDEX IF NOT EXISTS slot_period_idx ON dienstrooster_shift_slot(period_id);
    CREATE INDEX IF NOT EXISTS slot_datum_idx ON dienstrooster_shift_slot(datum);

    CREATE TABLE IF NOT EXISTS dienstrooster_shift_block (
      id TEXT PRIMARY KEY NOT NULL,
      period_id TEXT NOT NULL REFERENCES dienstrooster_schedule_period(id),
      soort TEXT NOT NULL CHECK(soort IN ('AVOND', 'NACHT')),
      vorm TEXT NOT NULL CHECK(vorm IN ('ZO_DI', 'WO_VR', 'ZA', 'LOS')),
      start_datum TEXT NOT NULL,
      eind_datum TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS shift_block_period_idx ON dienstrooster_shift_block(period_id);

    CREATE TABLE IF NOT EXISTS dienstrooster_ledger_entry (
      id TEXT PRIMARY KEY NOT NULL,
      person_id TEXT NOT NULL REFERENCES dienstrooster_person(id),
      pool_id TEXT NOT NULL REFERENCES dienstrooster_pool(id),
      teller TEXT NOT NULL CHECK(teller IN ('AVOND', 'WEEKEND', 'FEESTDAG')),
      geldt_voor_periode_id TEXT NOT NULL REFERENCES dienstrooster_schedule_period(id),
      datum TEXT,
      delta INTEGER NOT NULL,
      reden TEXT NOT NULL,
      categorie TEXT NOT NULL CHECK(categorie IN ('CARRY_OVER', 'CORRECTIE', 'BEGINSALDO')),
      aangemaakt_door TEXT NOT NULL REFERENCES dienstrooster_person(id),
      aangemaakt_op TEXT NOT NULL,
      overname_id TEXT
    );

    CREATE INDEX IF NOT EXISTS ledger_person_period_idx
      ON dienstrooster_ledger_entry(person_id, geldt_voor_periode_id);

    CREATE TABLE IF NOT EXISTS dienstrooster_holiday_history (
      id TEXT PRIMARY KEY NOT NULL,
      person_id TEXT NOT NULL REFERENCES dienstrooster_person(id),
      feestdag_groep TEXT NOT NULL
        CHECK(feestdag_groep IN ('NIEUWJAAR', 'PASEN', 'KONINGSDAG', 'BEVRIJDINGSDAG', 'HEMELVAART', 'PINKSTEREN', 'KERST')),
      jaar INTEGER NOT NULL,
      bron TEXT NOT NULL
        CHECK(bron IN ('SYSTEEM', 'IMPORT', 'HANDMATIG'))
    );

    CREATE UNIQUE INDEX IF NOT EXISTS holiday_history_uniq
      ON dienstrooster_holiday_history(person_id, feestdag_groep, jaar);

    CREATE TABLE IF NOT EXISTS dienstrooster_notification_template (
      id TEXT PRIMARY KEY NOT NULL,
      sleutel TEXT NOT NULL UNIQUE CHECK(sleutel IN (
        'PERIOD_OPENED', 'PARTTIME_CHECK', 'REMINDER', 'FINAL_WARNING',
        'DEADLINE_PASSED', 'BLOCK_OVERRIDDEN', 'SCHEDULE_PUBLISHED',
        'SWAP_REQUESTED', 'SWAP_RESULT', 'CORRECTION_BOOKED'
      )),
      onderwerp TEXT NOT NULL,
      body_md TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS dienstrooster_reminder_schedule (
      id TEXT PRIMARY KEY NOT NULL,
      period_id TEXT NOT NULL REFERENCES dienstrooster_schedule_period(id),
      dagen_voor_deadline INTEGER NOT NULL,
      actief INTEGER NOT NULL DEFAULT 1
    );

    CREATE TABLE IF NOT EXISTS dienstrooster_reminder_run (
      id TEXT PRIMARY KEY NOT NULL,
      period_id TEXT NOT NULL REFERENCES dienstrooster_schedule_period(id),
      dagen_voor_deadline INTEGER NOT NULL,
      deadline TEXT NOT NULL,
      moment TEXT NOT NULL,
      uitkomst TEXT NOT NULL CHECK(uitkomst IN ('VERSTUURD', 'OVERGESLAGEN')),
      aantal_niet_begonnen INTEGER NOT NULL DEFAULT 0,
      aantal_bezig INTEGER NOT NULL DEFAULT 0,
      aangemaakt_op TEXT NOT NULL
    );
    CREATE UNIQUE INDEX IF NOT EXISTS reminder_run_moment_uniq
      ON dienstrooster_reminder_run(period_id, dagen_voor_deadline, deadline);

    CREATE TABLE IF NOT EXISTS dienstrooster_notification_log (
      id TEXT PRIMARY KEY NOT NULL,
      person_id TEXT NOT NULL REFERENCES dienstrooster_person(id),
      period_id TEXT REFERENCES dienstrooster_schedule_period(id),
      type TEXT NOT NULL CHECK(type IN (
        'PERIOD_OPENED', 'PARTTIME_CHECK', 'REMINDER', 'FINAL_WARNING',
        'DEADLINE_PASSED', 'BLOCK_OVERRIDDEN', 'SCHEDULE_PUBLISHED',
        'SWAP_REQUESTED', 'SWAP_RESULT', 'CORRECTION_BOOKED'
      )),
      opgesteld_op TEXT NOT NULL,
      gemaild_op TEXT,
      geexporteerd_op TEXT,
      afgevinkt_op TEXT,
      resultaat TEXT,
      foutmelding TEXT
    );

    CREATE TABLE IF NOT EXISTS dienstrooster_import_run (
      id TEXT PRIMARY KEY NOT NULL,
      soort TEXT NOT NULL CHECK(soort IN ('BEGINSALDI', 'FEESTDAG_HISTORIE')),
      bestandsnaam TEXT NOT NULL,
      aantal_regels INTEGER NOT NULL,
      aantal_fouten INTEGER NOT NULL,
      uitgevoerd_door TEXT NOT NULL REFERENCES dienstrooster_person(id),
      uitgevoerd_op TEXT NOT NULL,
      resultaat_json TEXT
    );

    CREATE TABLE IF NOT EXISTS dienstrooster_audit_log (
      id TEXT PRIMARY KEY NOT NULL,
      actor_id TEXT NOT NULL REFERENCES dienstrooster_person(id),
      entiteit TEXT NOT NULL,
      entiteit_id TEXT NOT NULL,
      actie TEXT NOT NULL
        CHECK(actie IN ('CREATE', 'UPDATE', 'DELETE', 'PUBLISH', 'IMPORT', 'GENERATE_ROSTER', 'MANUAL_ASSIGN', 'CANCEL', 'REJECT', 'APPROVE')),
      oud_json TEXT,
      nieuw_json TEXT,
      tijdstip TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS audit_actor_idx ON dienstrooster_audit_log(actor_id);
    CREATE INDEX IF NOT EXISTS audit_entiteit_idx ON dienstrooster_audit_log(entiteit, entiteit_id);

    CREATE TABLE IF NOT EXISTS dienstrooster_pending_undo (
      id TEXT PRIMARY KEY NOT NULL,
      scope TEXT NOT NULL CHECK(scope IN ('PERIOD_ASSIGNMENT', 'POOL_MEMBERSHIP')),
      scope_id TEXT NOT NULL,
      action_type TEXT NOT NULL CHECK(action_type IN ('ASSIGN', 'REASSIGN', 'REMOVE', 'MEMBERSHIP_DELETE')),
      payload_json TEXT NOT NULL,
      label TEXT NOT NULL,
      onderdeel TEXT NOT NULL DEFAULT 'ROOSTER',
      actor_id TEXT NOT NULL REFERENCES dienstrooster_person(id),
      aangemaakt_op TEXT NOT NULL
    );

    CREATE UNIQUE INDEX IF NOT EXISTS pending_undo_scope_id_uniq ON dienstrooster_pending_undo(scope_id);

    CREATE TABLE IF NOT EXISTS dienstrooster_mail_queue (
      id TEXT PRIMARY KEY NOT NULL,
      period_id TEXT NOT NULL REFERENCES dienstrooster_schedule_period(id),
      swap_id TEXT,
      soort TEXT NOT NULL,
      melding_json TEXT NOT NULL,
      pogingen INTEGER NOT NULL DEFAULT 0,
      laatste_poging_op TEXT,
      aangemaakt_op TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS dienstrooster_roosterbureau_stand (
      period_id TEXT NOT NULL REFERENCES dienstrooster_schedule_period(id),
      slot_id TEXT NOT NULL,
      person_id TEXT,
      verstuurd_op TEXT NOT NULL
    );

    CREATE UNIQUE INDEX IF NOT EXISTS roosterbureau_stand_uniq ON dienstrooster_roosterbureau_stand(period_id, slot_id);

    CREATE TABLE IF NOT EXISTS dienstrooster_overname (
      id TEXT PRIMARY KEY NOT NULL,
      period_id TEXT NOT NULL REFERENCES dienstrooster_schedule_period(id),
      slot_id TEXT NOT NULL REFERENCES dienstrooster_shift_slot(id),
      volgnummer INTEGER NOT NULL,
      van_person_id TEXT NOT NULL REFERENCES dienstrooster_person(id),
      naar_person_id TEXT REFERENCES dienstrooster_person(id),
      soort TEXT NOT NULL,
      delta_van INTEGER NOT NULL DEFAULT 0,
      delta_naar INTEGER NOT NULL DEFAULT 0,
      verrekend_in_periode_id TEXT REFERENCES dienstrooster_schedule_period(id),
      aangemaakt_door TEXT NOT NULL REFERENCES dienstrooster_person(id),
      aangemaakt_op TEXT NOT NULL
    );

    CREATE UNIQUE INDEX IF NOT EXISTS overname_uniq ON dienstrooster_overname(slot_id, volgnummer);
    CREATE INDEX IF NOT EXISTS overname_period_idx ON dienstrooster_overname(period_id);

    CREATE TABLE IF NOT EXISTS dienstrooster_verzending (
      id TEXT PRIMARY KEY NOT NULL,
      period_id TEXT NOT NULL REFERENCES dienstrooster_schedule_period(id) ON DELETE CASCADE,
      dienst TEXT NOT NULL,
      code_hash TEXT NOT NULL,
      soort TEXT NOT NULL,
      automatisch INTEGER NOT NULL,
      codenamen_json TEXT NOT NULL,
      verstuurd_op TEXT NOT NULL,
      gemeld_op TEXT,
      uitslag_json TEXT,
      afgehandeld_op TEXT,
      controles INTEGER NOT NULL DEFAULT 0,
      laatste_controle_op TEXT,
      gewaarschuwd_op TEXT,
      link_soort TEXT,
      link_grens INTEGER,
      fout TEXT,
      opnieuw_json TEXT,
      pogingen INTEGER NOT NULL DEFAULT 0
    );

    CREATE UNIQUE INDEX IF NOT EXISTS verzending_code_uniq ON dienstrooster_verzending(code_hash);
    CREATE INDEX IF NOT EXISTS verzending_period_idx ON dienstrooster_verzending(period_id);

    CREATE TABLE IF NOT EXISTS dienstrooster_vooraf (
      period_id TEXT NOT NULL REFERENCES dienstrooster_schedule_period(id),
      slot_id TEXT NOT NULL,
      person_id TEXT NOT NULL REFERENCES dienstrooster_person(id),
      bron TEXT NOT NULL,
      vastgelegd_op TEXT NOT NULL
    );

    CREATE UNIQUE INDEX IF NOT EXISTS vooraf_uniq ON dienstrooster_vooraf(period_id, slot_id);

    CREATE TABLE IF NOT EXISTS dienstrooster_aios_mail_queue (
      id TEXT PRIMARY KEY NOT NULL,
      period_id TEXT NOT NULL REFERENCES dienstrooster_schedule_period(id),
      ruil_id TEXT,
      soort TEXT NOT NULL,
      melding_json TEXT NOT NULL,
      pogingen INTEGER NOT NULL DEFAULT 0,
      laatste_poging_op TEXT,
      aangemaakt_op TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS dienstrooster_app_setting (
      sleutel TEXT PRIMARY KEY NOT NULL,
      waarde TEXT NOT NULL,
      gewijzigd_op TEXT NOT NULL,
      gewijzigd_door TEXT REFERENCES dienstrooster_person(id)
    );

    CREATE TABLE IF NOT EXISTS dienstrooster_parttime_pattern (
      id TEXT PRIMARY KEY NOT NULL,
      person_id TEXT NOT NULL REFERENCES dienstrooster_person(id),
      weekdag TEXT NOT NULL CHECK(weekdag IN ('MA', 'DI', 'WO', 'DO', 'VR', 'ZA', 'ZO')),
      frequentie TEXT NOT NULL CHECK(frequentie IN ('ELKE_WEEK', 'EVEN_WEKEN', 'ONEVEN_WEKEN')),
      geldig_vanaf TEXT NOT NULL,
      geldig_tot TEXT NOT NULL,
      aangemaakt_door TEXT NOT NULL REFERENCES dienstrooster_person(id),
      aangemaakt_op TEXT NOT NULL
    );

    -- Present in db/schema.ts and in the real migration, but missing here,
    -- so a duplicate part-time pattern quietly succeeded locally while
    -- returning 500 against a migration-built (production) database. Dev
    -- and production have to enforce the same constraints or bugs like
    -- that stay invisible until deploy.
    CREATE UNIQUE INDEX IF NOT EXISTS parttime_pattern_uniq
      ON dienstrooster_parttime_pattern(person_id, weekdag, geldig_vanaf, geldig_tot);

    CREATE TABLE IF NOT EXISTS dienstrooster_absence (
      id TEXT PRIMARY KEY NOT NULL,
      person_id TEXT NOT NULL REFERENCES dienstrooster_person(id),
      van_datum TEXT NOT NULL,
      tot_datum TEXT NOT NULL,
      soort TEXT NOT NULL
        CHECK(soort IN ('VAKANTIE', 'CONGRES', 'ONDERWIJS', 'OVERIG', 'NIET_IN_DIENST')),
      notitie TEXT,
      aangemaakt_door TEXT NOT NULL REFERENCES dienstrooster_person(id),
      aangemaakt_op TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS dienstrooster_availability (
      id TEXT PRIMARY KEY NOT NULL,
      person_id TEXT NOT NULL REFERENCES dienstrooster_person(id),
      slot_id TEXT NOT NULL REFERENCES dienstrooster_shift_slot(id),
      blocking_level TEXT CHECK(blocking_level IN ('ABSOLUUT', 'LIEVER_NIET', 'VOORKEUR')),
      source TEXT NOT NULL CHECK(source IN ('MANUAL', 'PARTTIME', 'ABSENCE')),
      bron_pattern_id TEXT REFERENCES dienstrooster_parttime_pattern(id),
      bron_absence_id TEXT REFERENCES dienstrooster_absence(id),
      fellow_blok INTEGER NOT NULL DEFAULT 0,
      aangemaakt_op TEXT NOT NULL
    );

    CREATE UNIQUE INDEX IF NOT EXISTS availability_uniq
      ON dienstrooster_availability(person_id, slot_id);
    CREATE INDEX IF NOT EXISTS availability_slot_idx
      ON dienstrooster_availability(slot_id);

    CREATE TABLE IF NOT EXISTS dienstrooster_aios_wens (
      id TEXT PRIMARY KEY NOT NULL,
      period_id TEXT NOT NULL REFERENCES dienstrooster_schedule_period(id) ON DELETE CASCADE,
      person_id TEXT NOT NULL REFERENCES dienstrooster_person(id) ON DELETE CASCADE,
      vier_avonden INTEGER NOT NULL DEFAULT 0,
      vier_nachten INTEGER NOT NULL DEFAULT 0,
      twee_dagdiensten INTEGER NOT NULL DEFAULT 0,
      inwerken_van TEXT,
      inwerken_tot TEXT,
      onderbreking_van TEXT,
      onderbreking_tot TEXT,
      opmerking TEXT,
      gewijzigd_op TEXT NOT NULL
    );
    CREATE UNIQUE INDEX IF NOT EXISTS aios_wens_uniq
      ON dienstrooster_aios_wens(period_id, person_id);

    CREATE TABLE IF NOT EXISTS dienstrooster_aios_periode (
      period_id TEXT PRIMARY KEY NOT NULL REFERENCES dienstrooster_schedule_period(id) ON DELETE CASCADE,
      uitgenodigd_op TEXT,
      basis_url TEXT,
      auto_herinneren INTEGER NOT NULL DEFAULT 1,
      oudjaar_aantal INTEGER NOT NULL DEFAULT 2,
      voortgangstoets TEXT
    );

    CREATE TABLE IF NOT EXISTS dienstrooster_aios_blokkeuze (
      id TEXT PRIMARY KEY NOT NULL,
      period_id TEXT NOT NULL REFERENCES dienstrooster_schedule_period(id) ON DELETE CASCADE,
      blok_id TEXT NOT NULL REFERENCES dienstrooster_shift_block(id) ON DELETE CASCADE,
      opknippen INTEGER NOT NULL,
      gekozen_op TEXT NOT NULL
    );
    CREATE UNIQUE INDEX IF NOT EXISTS aios_blokkeuze_uniq
      ON dienstrooster_aios_blokkeuze(period_id, blok_id);

    CREATE TABLE IF NOT EXISTS dienstrooster_aios_doel (
      id TEXT PRIMARY KEY NOT NULL,
      period_id TEXT NOT NULL REFERENCES dienstrooster_schedule_period(id) ON DELETE CASCADE,
      person_id TEXT NOT NULL REFERENCES dienstrooster_person(id) ON DELETE CASCADE,
      doel_punten REAL NOT NULL,
      doel_feestdagen REAL NOT NULL,
      doel_nachten REAL,
      doel_dagen REAL,
      doel_weekendavonden REAL,
      doel_weekavonden REAL,
      doel_uitloopdiensten REAL
    );
    CREATE UNIQUE INDEX IF NOT EXISTS aios_doel_uniq
      ON dienstrooster_aios_doel(period_id, person_id);

    CREATE TABLE IF NOT EXISTS dienstrooster_aios_generatie (
      period_id TEXT PRIMARY KEY NOT NULL REFERENCES dienstrooster_schedule_period(id) ON DELETE CASCADE,
      gemaakt_op TEXT NOT NULL,
      solver_status TEXT NOT NULL,
      gevuld INTEGER NOT NULL,
      tijd_seconden REAL NOT NULL,
      leeg_json TEXT NOT NULL,
      opgeknipt_json TEXT
    );

    CREATE TABLE IF NOT EXISTS dienstrooster_period_factor (
      id TEXT PRIMARY KEY NOT NULL,
      period_id TEXT NOT NULL REFERENCES dienstrooster_schedule_period(id) ON DELETE CASCADE,
      person_id TEXT NOT NULL REFERENCES dienstrooster_person(id) ON DELETE CASCADE,
      factor REAL NOT NULL,
      dekking REAL,
      bereik_json TEXT
    );
    CREATE UNIQUE INDEX IF NOT EXISTS period_factor_uniq
      ON dienstrooster_period_factor(period_id, person_id);

    CREATE TABLE IF NOT EXISTS dienstrooster_aios_reden (
      id TEXT PRIMARY KEY NOT NULL,
      period_id TEXT NOT NULL REFERENCES dienstrooster_schedule_period(id) ON DELETE CASCADE,
      person_id TEXT NOT NULL REFERENCES dienstrooster_person(id) ON DELETE CASCADE,
      datum TEXT NOT NULL,
      tekst TEXT NOT NULL,
      gewijzigd_op TEXT NOT NULL
    );
    CREATE UNIQUE INDEX IF NOT EXISTS aios_reden_uniq
      ON dienstrooster_aios_reden(period_id, person_id, datum);

    CREATE TABLE IF NOT EXISTS dienstrooster_aios_beginstand (
      id TEXT PRIMARY KEY NOT NULL,
      pool_id TEXT NOT NULL REFERENCES dienstrooster_pool(id) ON DELETE CASCADE,
      person_id TEXT NOT NULL REFERENCES dienstrooster_person(id) ON DELETE CASCADE,
      nachten INTEGER NOT NULL,
      avonden INTEGER NOT NULL,
      avonden_weekend INTEGER NOT NULL,
      dagdiensten INTEGER NOT NULL,
      uitloopdiensten INTEGER NOT NULL,
      feestdagdiensten INTEGER NOT NULL,
      fte REAL NOT NULL,
      maanden REAL NOT NULL,
      ingelezen_op TEXT NOT NULL
    );
    CREATE UNIQUE INDEX IF NOT EXISTS aios_beginstand_uniq
      ON dienstrooster_aios_beginstand(pool_id, person_id);

    CREATE TABLE IF NOT EXISTS dienstrooster_aios_ruil (
      id TEXT PRIMARY KEY NOT NULL,
      period_id TEXT NOT NULL REFERENCES dienstrooster_schedule_period(id) ON DELETE CASCADE,
      aanvrager_id TEXT NOT NULL REFERENCES dienstrooster_person(id) ON DELETE CASCADE,
      respondent_id TEXT NOT NULL REFERENCES dienstrooster_person(id) ON DELETE CASCADE,
      aangeboden_json TEXT NOT NULL,
      gevraagd_json TEXT NOT NULL,
      status TEXT NOT NULL,
      toelichting TEXT,
      reden_afwijzing TEXT,
      aangemaakt_op TEXT NOT NULL,
      beantwoord_op TEXT,
      gezien_op TEXT,
      laatste_herinnering_op TEXT,
      laatste_herinnering_door TEXT,
      CONSTRAINT aios_ruil_status_check CHECK(status IN ('IN_BEHANDELING', 'GOEDGEKEURD', 'AFGEWEZEN', 'INGETROKKEN', 'VERVALLEN'))
    );
    CREATE INDEX IF NOT EXISTS aios_ruil_periode_idx ON dienstrooster_aios_ruil(period_id);

    CREATE TABLE IF NOT EXISTS dienstrooster_period_fellow (
      id TEXT PRIMARY KEY NOT NULL,
      period_id TEXT NOT NULL REFERENCES dienstrooster_schedule_period(id),
      person_id TEXT NOT NULL REFERENCES dienstrooster_person(id),
      aangemaakt_op TEXT NOT NULL
    );
    CREATE UNIQUE INDEX IF NOT EXISTS period_fellow_uniq
      ON dienstrooster_period_fellow(period_id, person_id);

    CREATE TABLE IF NOT EXISTS dienstrooster_submission (
      id TEXT PRIMARY KEY NOT NULL,
      person_id TEXT NOT NULL REFERENCES dienstrooster_person(id),
      schedule_period_id TEXT NOT NULL REFERENCES dienstrooster_schedule_period(id),
      status TEXT NOT NULL CHECK(status IN ('NIET_BEGONNEN', 'BEZIG', 'BEVESTIGD')),
      ingediend_op TEXT,
      row_version INTEGER NOT NULL DEFAULT 1,
      aangemaakt_op TEXT NOT NULL,
      deeltijd_gecontroleerd_op TEXT
    );

    CREATE UNIQUE INDEX IF NOT EXISTS submission_uniq
      ON dienstrooster_submission(person_id, schedule_period_id);

    CREATE TABLE IF NOT EXISTS dienstrooster_assignment (
      id TEXT PRIMARY KEY NOT NULL,
      schedule_version_id TEXT NOT NULL,
      person_id TEXT NOT NULL REFERENCES dienstrooster_person(id),
      slot_id TEXT NOT NULL REFERENCES dienstrooster_shift_slot(id),
      bron TEXT NOT NULL CHECK(bron IN ('SOLVER', 'MANUAL', 'OVERRIDE')),
      row_version INTEGER NOT NULL DEFAULT 1,
      aangemaakt_op TEXT NOT NULL
    );

    CREATE UNIQUE INDEX IF NOT EXISTS assignment_uniq
      ON dienstrooster_assignment(schedule_version_id, slot_id);
    CREATE INDEX IF NOT EXISTS assignment_slot_idx
      ON dienstrooster_assignment(slot_id);
    CREATE INDEX IF NOT EXISTS assignment_person_idx
      ON dienstrooster_assignment(person_id);

    CREATE TABLE IF NOT EXISTS dienstrooster_swap_request (
      id TEXT PRIMARY KEY NOT NULL,
      periode_id TEXT NOT NULL REFERENCES dienstrooster_schedule_period(id),
      aanvrager_person_id TEXT NOT NULL REFERENCES dienstrooster_person(id),
      aangeboden_slot_id TEXT NOT NULL REFERENCES dienstrooster_shift_slot(id),
      gevraagde_slot_id TEXT NOT NULL REFERENCES dienstrooster_shift_slot(id),
      respondent_person_id TEXT NOT NULL REFERENCES dienstrooster_person(id),
      status TEXT NOT NULL DEFAULT 'PENDING' CHECK(status IN ('PENDING', 'GOEDGEKEURD', 'AFGEWEZEN', 'INGETROKKEN')),
      aangemaakt_op TEXT NOT NULL,
      beantwoord_op TEXT,
      afgehandeld_door_person_id TEXT REFERENCES dienstrooster_person(id),
      opmerkingen TEXT,
      reden_afwijzing TEXT,
      melding_id TEXT,
      row_version INTEGER NOT NULL DEFAULT 1
    );

    CREATE INDEX IF NOT EXISTS swap_request_periode_idx ON dienstrooster_swap_request(periode_id);
    CREATE INDEX IF NOT EXISTS swap_request_status_idx ON dienstrooster_swap_request(status);

    CREATE TABLE IF NOT EXISTS dienstrooster_notification (
      id TEXT PRIMARY KEY NOT NULL,
      person_id TEXT NOT NULL REFERENCES dienstrooster_person(id),
      periode_id TEXT REFERENCES dienstrooster_schedule_period(id),
      type TEXT NOT NULL CHECK(type IN ('ROSTER_GEREED', 'TOEWIJZING', 'RUILVERZOEK', 'RUIL_GOEDGEKEURD', 'RUIL_AFGEWEZEN', 'PUBLICATIE_BERICHT', 'BLOCK_OVERRIDDEN')),
      onderwerp TEXT NOT NULL,
      inhoud TEXT NOT NULL,
      gelezen INTEGER NOT NULL DEFAULT 0,
      gesloten_op TEXT,
      aangemaakt_op TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS notification_person_idx ON dienstrooster_notification(person_id);
    CREATE INDEX IF NOT EXISTS notification_type_idx ON dienstrooster_notification(type);

    CREATE TABLE IF NOT EXISTS dienstrooster_assignment_edit (
      id TEXT PRIMARY KEY NOT NULL,
      -- no FK to assignment: this row records deletions too and must outlive them
      toewijzing_id TEXT NOT NULL,
      periode_id TEXT NOT NULL REFERENCES dienstrooster_schedule_period(id),
      person_id TEXT NOT NULL REFERENCES dienstrooster_person(id),
      slot_id TEXT NOT NULL REFERENCES dienstrooster_shift_slot(id),
      edit_type TEXT NOT NULL CHECK(edit_type IN ('HANDMATIG_TOEWIJZEN', 'HANDMATIG_VERWIJDEREN', 'RUIL', 'OVERRIDE')),
      oorspronkelijke_person_id TEXT REFERENCES dienstrooster_person(id),
      reden TEXT,
      bewerkt_door_person_id TEXT NOT NULL REFERENCES dienstrooster_person(id),
      row_version INTEGER NOT NULL DEFAULT 1,
      aangemaakt_op TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS assignment_edit_periode_idx ON dienstrooster_assignment_edit(periode_id);
  `);
}

/**
 * Every table the seed populates, ordered children-before-parents so the
 * deletes below never trip a foreign key.
 */
const SEEDED_TABLES = [
  'dienstrooster_assignment_edit',
  'dienstrooster_swap_request',
  'dienstrooster_notification',
  'dienstrooster_notification_log',
  'dienstrooster_assignment',
  'dienstrooster_availability',
  'dienstrooster_submission',
  'dienstrooster_absence',
  'dienstrooster_parttime_pattern',
  'dienstrooster_audit_log',
  'dienstrooster_import_run',
  'dienstrooster_reminder_schedule',
  'dienstrooster_reminder_run',
  'dienstrooster_period_fellow',
  'dienstrooster_period_factor',
  'dienstrooster_aios_wens',
  'dienstrooster_aios_periode',
  'dienstrooster_aios_blokkeuze',
  'dienstrooster_aios_doel',
  'dienstrooster_aios_generatie',
  'dienstrooster_aios_reden',
  'dienstrooster_aios_beginstand',
  'dienstrooster_aios_ruil',
  'dienstrooster_mail_queue',
  'dienstrooster_aios_mail_queue',
  'dienstrooster_roosterbureau_stand',
  'dienstrooster_overname',
  'dienstrooster_verzending',
  'dienstrooster_vooraf',
  // References a person (gewijzigd_door), so a reset clears it as well.
  'dienstrooster_app_setting',
  'dienstrooster_notification_template',
  'dienstrooster_holiday_history',
  'dienstrooster_ledger_entry',
  'dienstrooster_shift_slot',
  'dienstrooster_shift_block',
  'dienstrooster_shift_type',
  'dienstrooster_prior_assignment',
  'dienstrooster_period_excluded_day',
  'dienstrooster_schedule_period',
  'dienstrooster_pool_membership',
  'dienstrooster_pool',
  'dienstrooster_ruleset',
  'dienstrooster_person_access_link',
  'dienstrooster_person',
];

/**
 * Columns added to the schema after this script's CREATE TABLE statements
 * were first written, as `table -> column -> ALTER TABLE fragment`.
 *
 * This exists because of a fork in how the schema gets built. A database
 * created by this script gets it from the raw SQL above, and db/client.ts
 * then deliberately never runs a migration against it (see its
 * `schemaAlreadyExistsWithoutLedger` - migration 0000 would collide with
 * the tables already there). That is fine for a *fresh* seed, where the
 * SQL above is up to date by construction. It is not fine for a database
 * seeded weeks ago: `CREATE TABLE IF NOT EXISTS` is a no-op on it, so a
 * column added since then never appears, and the first query that selects
 * it fails with "no such column".
 *
 * Adding the ALTER here as well as in db/migrations keeps both paths
 * arriving at the same schema. SQLite's ALTER TABLE ADD COLUMN is cheap
 * and this only runs for columns that are genuinely missing.
 */
const LATER_COLUMNS: Record<string, Record<string, string>> = {
  dienstrooster_verzending: {
    link_soort: 'TEXT',
    link_grens: 'INTEGER',
    fout: 'TEXT',
    opnieuw_json: 'TEXT',
    pogingen: 'INTEGER NOT NULL DEFAULT 0',
  },
  dienstrooster_person: {
    sessie_versie: 'INTEGER NOT NULL DEFAULT 1',
    wachtwoord_moet_wijzigen: 'INTEGER NOT NULL DEFAULT 0',
    dienst_type: 'TEXT',
    voornaam: 'TEXT',
    achternaam: 'TEXT',
    email: 'TEXT',
    schuilnaam: 'TEXT',
  },
  dienstrooster_swap_request: {
    reden_afwijzing: 'TEXT',
    melding_id: 'TEXT',
    laatste_herinnering_op: 'TEXT',
    laatste_herinnering_door: 'TEXT',
  },
  dienstrooster_aios_doel: {
    doel_nachten: 'REAL',
    doel_dagen: 'REAL',
    doel_weekendavonden: 'REAL',
    doel_weekavonden: 'REAL',
    doel_uitloopdiensten: 'REAL',
  },
  dienstrooster_aios_generatie: {
    opgeknipt_json: 'TEXT',
  },
  dienstrooster_ledger_entry: {
    overname_id: 'TEXT',
  },
  dienstrooster_period_factor: {
    dekking: 'REAL',
    bereik_json: 'TEXT',
  },
  dienstrooster_aios_ruil: {
    gezien_op: 'TEXT',
    laatste_herinnering_op: 'TEXT',
    laatste_herinnering_door: 'TEXT',
  },
  dienstrooster_schedule_period: {
    auto_herinneren: 'INTEGER NOT NULL DEFAULT 1',
    basis_url: 'TEXT',
    uitgenodigd_op: 'TEXT',
    definitief_op: 'TEXT',
    definitief_door_person_id: 'TEXT REFERENCES dienstrooster_person(id)',
    voorlopig_rooster_json: 'TEXT',
    definitief_deadline: 'TEXT',
    voorlopig_gemaild_op: 'TEXT',
    deadline_herinnering_op: 'TEXT',
    rooster_ontvangers_json: 'TEXT',
    vooraf_vastgelegd_op: 'TEXT',
  },
  dienstrooster_person_access_link: {
    soort: "TEXT NOT NULL DEFAULT 'ROOSTER'",
    vervangen_op: 'TEXT',
  },
  dienstrooster_availability: {
    fellow_blok: 'INTEGER NOT NULL DEFAULT 0',
  },
  dienstrooster_submission: {
    deeltijd_gecontroleerd_op: 'TEXT',
  },
  dienstrooster_pending_undo: {
    onderdeel: "TEXT NOT NULL DEFAULT 'ROOSTER'",
  },
  dienstrooster_aios_periode: {
    auto_herinneren: 'INTEGER NOT NULL DEFAULT 1',
    oudjaar_aantal: 'INTEGER NOT NULL DEFAULT 2',
    voortgangstoets: 'TEXT',
  },
  dienstrooster_shift_type: {
    code: 'TEXT',
    soort: "TEXT CHECK(soort IN ('UITLOOP', 'DAG', 'AVOND', 'NACHT'))",
    punten: 'REAL',
  },
};

/**
 * Run once, right after the column is added to an existing database (and
 * the same in its migration). uitgenodigd_op: a database from before it
 * existed has no record of which period's invitations went out, so the
 * newest period whose links were ever issued (basis_url is set by the
 * invitation and reminder exports) is taken as the active one - otherwise
 * "Link kwijt?" would link to nothing until the next invitations.
 * definitief_op: a roster published before there was a voorlopig stage
 * was final as it went out, so it counts as definitief from then.
 */
const LATER_COLUMN_BACKFILL: Record<string, string> = {
  'dienstrooster_schedule_period.uitgenodigd_op': `
    UPDATE dienstrooster_schedule_period SET uitgenodigd_op = aangemaakt_op
    WHERE id = (
      SELECT id FROM dienstrooster_schedule_period
      WHERE verwijderd_op IS NULL AND status != 'CONCEPT' AND basis_url IS NOT NULL
      ORDER BY start_datum DESC LIMIT 1
    )`,
  // Every staff account so far planned the achterwacht.
  'dienstrooster_person.dienst_type': `
    UPDATE dienstrooster_person SET dienst_type = 'ACHTERWACHT' WHERE rol IN ('ADMIN', 'PLANNER')`,
  'dienstrooster_schedule_period.definitief_op': `
    UPDATE dienstrooster_schedule_period
    SET definitief_op = gepubliceerd_op, definitief_door_person_id = gepubliceerd_door_person_id
    WHERE status = 'GEPUBLICEERD'`,
  // A roster made before 2.27.0: the choices as they are now are the best known of what it was made with.
  'dienstrooster_aios_generatie.opgeknipt_json': `
    UPDATE dienstrooster_aios_generatie SET opgeknipt_json = (
      SELECT json_group_array(k.blok_id) FROM dienstrooster_aios_blokkeuze k
      WHERE k.period_id = dienstrooster_aios_generatie.period_id AND k.opknippen = 1
    )`,
};

function applyMissingColumns() {
  // Backfills run once every column is there: one may fill a column added
  // after its own (definitief_op also sets definitief_door_person_id).
  // One transaction: a stop between a column and its backfill left the column there, so the next start saw
  // nothing missing and never filled it (uitgenodigd_op, dienst_type). All of it or none of it.
  db.transaction(() => {
    const backfills: string[] = [];
    for (const [table, columns] of Object.entries(LATER_COLUMNS)) {
      const existing = new Set(
        (db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>).map((c) => c.name)
      );
      for (const [column, definition] of Object.entries(columns)) {
        if (existing.has(column)) continue;
        console.log(`  Adding missing column ${table}.${column}`);
        db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
        const backfill = LATER_COLUMN_BACKFILL[`${table}.${column}`];
        if (backfill) backfills.push(backfill);
      }
    }
    for (const backfill of backfills) db.exec(backfill);
  })();
  repairDefinitiefBackfill();
  repairRuilen();
  repairAbsenceSoort();
}

/**
 * The absence table's CHECK on soort, widened twice: onderwijs (0.109.0, the AIOS) and niet in dienst
 * (2.9.0, the achterwacht). A CHECK cannot be altered, so the table is made again with the full list,
 * rows kept. Migrations 0036 and 0040 do the same for a database the migrations built. Nothing to do once
 * the table allows every soort.
 */
const ABSENCE_SOORTEN = "'VAKANTIE', 'CONGRES', 'ONDERWIJS', 'OVERIG', 'NIET_IN_DIENST'";
function repairAbsenceSoort() {
  const rij = db.prepare(`SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'dienstrooster_absence'`).get() as { sql: string } | undefined;
  if (!rij || rij.sql.includes('NIET_IN_DIENST')) return;
  // The table as it is, with only the CHECK widened and every column it has copied: a column added later
  // (LATER_COLUMNS runs first) must not drop out of a fixed list.
  const nieuweSql = rij.sql
    .replace(/'VAKANTIE',\s*'CONGRES',\s*('ONDERWIJS',\s*)?'OVERIG'/, ABSENCE_SOORTEN)
    .replace(/^CREATE TABLE\s+(IF NOT EXISTS\s+)?[`"]?dienstrooster_absence[`"]?/i, 'CREATE TABLE __new_dienstrooster_absence');
  if (!nieuweSql.includes('NIET_IN_DIENST') || !nieuweSql.includes('__new_dienstrooster_absence')) {
    throw new Error('dienstrooster_absence has a definition this repair does not know: soort niet in dienst cannot be added');
  }
  const kolommen = (db.prepare('PRAGMA table_info(dienstrooster_absence)').all() as Array<{ name: string }>).map((c) => `"${c.name}"`).join(', ');
  console.log('  Making dienstrooster_absence again with every soort');
  db.pragma('foreign_keys = OFF');
  try {
    db.transaction(() => {
      db.exec(`DROP TABLE IF EXISTS __new_dienstrooster_absence`);
      db.exec(nieuweSql);
      db.exec(`INSERT INTO __new_dienstrooster_absence (${kolommen}) SELECT ${kolommen} FROM dienstrooster_absence`);
      db.exec('DROP TABLE dienstrooster_absence');
      db.exec('ALTER TABLE __new_dienstrooster_absence RENAME TO dienstrooster_absence');
      const kapot = db.prepare('PRAGMA foreign_key_check(dienstrooster_absence)').all();
      if (kapot.length > 0) throw new Error(`foreign keys broken after remaking dienstrooster_absence: ${JSON.stringify(kapot.slice(0, 3))}`);
    })();
  } finally {
    db.pragma('foreign_keys = ON');
  }
}

/**
 * Swapping needs a definitief roster (0.102.0), and a lapsed request is
 * ingetrokken, there is no status vervallen. Safe on every start: what it
 * touches is not allowed to exist, so there is nothing to find once it
 * has run. The same two lines are in migration 0033 for a database the
 * migrations built.
 */
function repairRuilen() {
  const hasTable = (naam: string) => Boolean(db.prepare(`SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?`).get(naam));
  if (hasTable('dienstrooster_aios_ruil')) {
    db.exec(`UPDATE dienstrooster_aios_ruil SET status = 'INGETROKKEN' WHERE status = 'VERVALLEN'`);
    const n = db
      .prepare(
        `UPDATE dienstrooster_aios_ruil SET status = 'INGETROKKEN', reden_afwijzing = 'Het rooster is nog voorlopig.', beantwoord_op = ?
         WHERE status = 'IN_BEHANDELING' AND period_id IN (SELECT id FROM dienstrooster_schedule_period WHERE definitief_op IS NULL)`
      )
      .run(new Date().toISOString()).changes;
    if (n > 0) console.log(`  Withdrew ${n} AIOS swap request(s) on a voorlopig roster`);
  }
  if (hasTable('dienstrooster_swap_request')) {
    const n = db
      .prepare(
        `UPDATE dienstrooster_swap_request SET status = 'INGETROKKEN', reden_afwijzing = 'Het rooster is nog voorlopig.', beantwoord_op = ?
         WHERE status = 'PENDING' AND periode_id IN (SELECT id FROM dienstrooster_schedule_period WHERE definitief_op IS NULL)`
      )
      .run(new Date().toISOString()).changes;
    if (n > 0) console.log(`  Withdrew ${n} swap request(s) on a voorlopig roster`);
  }
}

/**
 * 0.7.0 and before ran the definitief_op backfill before
 * definitief_door_person_id existed, so it failed on its first start and
 * the next start added the columns without it: a roster published before
 * the voorlopig stage then showed as voorlopig. Such a roster is
 * recognisable on every later start: GEPUBLICEERD without definitief_op and
 * without the snapshot every voorlopig publication stores.
 */
function repairDefinitiefBackfill() {
  const repaired = db
    .prepare(
      `UPDATE dienstrooster_schedule_period
       SET definitief_op = gepubliceerd_op, definitief_door_person_id = gepubliceerd_door_person_id
       WHERE status = 'GEPUBLICEERD' AND definitief_op IS NULL AND voorlopig_rooster_json IS NULL`
    )
    .run().changes;
  if (repaired > 0) console.log(`  Marked ${repaired} roster(s) published before the voorlopig stage as definitief`);
}

/**
 * Template texts that were reworded after databases had already been
 * seeded with them. The seed only inserts templates into a fresh database,
 * so without this an existing deployment would keep sending the old text.
 * Each row is only touched while it still holds exactly the old text - an
 * edit someone made by hand is never overwritten. Runs on every seed call,
 * including the SEED_ON_START one at every container start, before the
 * "already seeded" exit below.
 */
const REWORDED_TEMPLATES: Array<{ sleutel: string; oud: string; nieuw: string }> = [
  {
    sleutel: 'PERIOD_OPENED',
    oud: 'Vergeet niet je vakantiedagen te blokkeren - die worden nergens anders vandaan gehaald.',
    nieuw: 'Vergeet niet je vakantiedagen te blokkeren. Die worden nergens anders vandaan gehaald.',
  },
  {
    sleutel: 'PARTTIME_CHECK',
    oud: 'Controleer ze - vooral rond de jaarwisseling, waar weeknummers kunnen verschuiven.',
    nieuw: 'Controleer ze goed, vooral rond de jaarwisseling. Daar kunnen weeknummers verschuiven.',
  },
  {
    sleutel: 'FINAL_WARNING',
    oud: 'De deadline voor **{{periode}}** is **{{deadline}}**, en je voorkeuren ontbreken nog.',
    nieuw: 'De deadline voor **{{periode}}** is **{{deadline}}** en je voorkeuren ontbreken nog.',
  },
  {
    // Publishing makes a roster voorlopig first (lib/publication.ts).
    sleutel: 'SCHEDULE_PUBLISHED',
    oud: 'Het rooster voor **{{periode}}** is definitief.',
    nieuw: 'Het voorlopige rooster voor **{{periode}}** staat klaar. Kijk je diensten na en laat het de planner weten als er iets niet klopt.',
  },
  // 0.905.3: one word for the role everywhere, "planner" (the user's choice).
  {
    sleutel: 'SCHEDULE_PUBLISHED',
    oud: 'laat het de roosteraar weten als er iets niet klopt.',
    nieuw: 'laat het de planner weten als er iets niet klopt.',
  },
  {
    sleutel: 'DEADLINE_PASSED',
    oud: 'Neem rechtstreeks contact op met de roosteraar als er iets moet veranderen.',
    nieuw: 'Neem rechtstreeks contact op met de planner als er iets moet veranderen.',
  },
  {
    sleutel: 'BLOCK_OVERRIDDEN',
    oud: 'Neem contact op met de roosteraar als dit een probleem is.',
    nieuw: 'Neem contact op met de planner als dit een probleem is.',
  },
];

function refreshRewordedTemplates() {
  // Every message opened with "Hoi"; the planner asked for "Beste".
  const greeting = db
    .prepare(
      `UPDATE dienstrooster_notification_template
       SET body_md = 'Beste ' || substr(body_md, 5)
       WHERE body_md LIKE 'Hoi {{codenaam}},%'`
    )
    .run().changes;
  if (greeting > 0) console.log(`  Updated the greeting in ${greeting} notification template(s)`);
  const rows = db
    .prepare('SELECT id, sleutel, body_md FROM dienstrooster_notification_template')
    .all() as Array<{ id: string; sleutel: string; body_md: string }>;
  for (const row of rows) {
    // One body through every change in order, so a later change can follow an earlier one.
    let body = row.body_md;
    for (const change of REWORDED_TEMPLATES) {
      if (row.sleutel === change.sleutel && body.includes(change.oud)) body = body.replace(change.oud, change.nieuw);
    }
    if (body !== row.body_md) {
      db.prepare('UPDATE dienstrooster_notification_template SET body_md = ? WHERE id = ?').run(body, row.id);
      console.log(`  Updated notification template text ${row.sleutel}`);
    }
  }
}

/**
 * The default beheerder account 'admin' (ADMIN: everything a planner can,
 * plus Accounts beheren). Like 'planner' it starts with the seed password,
 * so its first login can only choose a new one (lib/seedPassword.ts).
 * Added to a database from before it too, but only while no ADMIN exists
 * at all: an installation that already has a beheerder gets no second one.
 * Returns whether it was added.
 */
async function ensureAdminAccount(passwordHash?: string): Promise<boolean> {
  const hasAdmin = db.prepare(`SELECT 1 FROM dienstrooster_person WHERE rol = 'ADMIN' LIMIT 1`).get();
  const nameTaken = db.prepare(`SELECT 1 FROM dienstrooster_person WHERE codenaam = 'admin' COLLATE NOCASE`).get();
  if (hasAdmin || nameTaken) return false;
  db.prepare(
    `INSERT INTO dienstrooster_person (id, codenaam, rol, actief, wachtwoord_hash, dienst_type, aangemaakt_op)
     VALUES (?, 'admin', 'ADMIN', 1, ?, 'ACHTERWACHT', ?)`
  ).run(uuid(), passwordHash ?? (await hashPassword(DEFAULT_TEST_PASSWORD)), new Date().toISOString());
  return true;
}

/**
 * Every start, whatever SEED_ON_START says: an existing database with no
 * beheerder at all gets 'admin' (seed password, changed at the first
 * login), so the accounts can always be managed in the app. A database
 * the migrations built may not have caught up yet at this point (they run
 * when the app starts, after this); it gets the account at the next start.
 */
async function addAdminIfNone() {
  const tableInfo = (table: string) =>
    (db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>).map((c) => c.name);
  if (!tableInfo('dienstrooster_person').includes('dienst_type')) {
    console.log('Schema not up to date yet; checking for a beheerder at the next start.');
    return;
  }
  if (await ensureAdminAccount()) {
    console.log('Added the default beheerder account:');
    logAdminAdded();
  }
}

function logAdminAdded() {
  console.log(
    `  - Beheerder: admin / password: ${DEFAULT_TEST_PASSWORD}\n` +
      `    Log in right away and choose a new password: this one is public with the code.\n` +
      `    Until then anyone who can reach the login page could claim the account.`
  );
}

/**
 * True once a previous seed run has populated this database: it has a
 * staff account. (A production start creates only 'admin'; an installation
 * from before that has 'planner'.)
 */
function alreadySeeded(): boolean {
  const row = db
    .prepare(`SELECT COUNT(*) as count FROM dienstrooster_person WHERE rol IN ('ADMIN', 'PLANNER')`)
    .get() as { count: number };
  return row.count > 0;
}

function wipe() {
  db.pragma('foreign_keys = OFF');
  const clear = db.transaction(() => {
    for (const table of SEEDED_TABLES) db.prepare(`DELETE FROM ${table}`).run();
    // db/client.ts skips its own migration step for a database with every
    // table but no migration ledger (schemaAlreadyExistsWithoutLedger) -
    // that's what lets a seed-built database and a migration-built one
    // coexist as two ways to reach the same schema. If this database was
    // ever ALSO started once through `npm start` (e.g. testing both paths
    // during development), that run leaves a __drizzle_migrations table
    // behind - --reset only used to clear rows, never that table, so a
    // schema change added after that point (a new migration file plus its
    // seed.ts counterpart, like dienstrooster_pending_undo) made the next
    // `npm start` try to re-run that one migration against a table
    // seed.ts's own CREATE TABLE IF NOT EXISTS had already created,
    // crashing every request with "table already exists". Dropping it here
    // puts a reset database back in the same ledger-free state a genuinely
    // fresh seed would produce.
    db.prepare(`DROP TABLE IF EXISTS __drizzle_migrations`).run();
  });
  clear();
  db.pragma('foreign_keys = ON');
}

/**
 * `--schema-only`: bring an existing database's schema up to date (new
 * tables, LATER_COLUMNS, reworded templates) without adding any data.
 * docker-entrypoint.sh runs it on every start when SEED_ON_START is off,
 * so updating the app (docker compose pull) upgrades the database either
 * way. A database built by the migrations instead (it has a
 * __drizzle_migrations ledger) is left to db/client.ts: creating its
 * tables here would make its own next migration fail on "already exists".
 */
function hasMigrationLedger(): boolean {
  return !!db
    .prepare(`SELECT name FROM sqlite_master WHERE type='table' AND name = '__drizzle_migrations'`)
    .get();
}

function upgradeSchemaOnly() {
  if (hasMigrationLedger()) {
    console.log('Schema is managed by the migrations; nothing to do here.');
    return;
  }
  console.log('Bringing the schema up to date...');
  createTables();
  applyMissingColumns();
  refreshRewordedTemplates();
}

/**
 * The wording of every in-app notice and mail. A fresh installation needs
 * these whether or not it gets demo data (--alleen-planner included).
 */
function createNotificationTemplates() {
  console.log('Creating notification templates...');
  const templates: Array<[string, string, string]> = [
    [
      'PERIOD_OPENED',
      '{{periode}}: voorkeuren staan open',
      'Beste {{codenaam}},\n\nHet rooster voor **{{periode}}** staat open voor invoer.\n\nGeef de dagen waarop je niet kunt werken door vóór **{{deadline}}**.\n\n{{link}}\n\nVergeet niet je vakantiedagen te blokkeren. Die worden nergens anders vandaan gehaald.',
    ],
    [
      'PARTTIME_CHECK',
      '{{periode}}: controleer je deeltijddagen',
      'Beste {{codenaam}},\n\nWe hebben je deeltijddagen voor **{{periode}}** gegenereerd op basis van je patroon.\n\nControleer ze goed, vooral rond de jaarwisseling. Daar kunnen weeknummers verschuiven.\n\n{{link}}',
    ],
    [
      'REMINDER',
      'Herinnering: voorkeuren {{periode}} nog niet ontvangen',
      'Beste {{codenaam}},\n\nWe hebben je voorkeuren voor **{{periode}}** nog niet ontvangen.\n\nDe deadline is **{{deadline}}**.\n\n{{link}}',
    ],
    [
      'FINAL_WARNING',
      'Laatste kans: voorkeuren {{periode}} sluiten binnenkort',
      'Beste {{codenaam}},\n\nDe deadline voor **{{periode}}** is **{{deadline}}** en je voorkeuren ontbreken nog.\n\nAls er niets binnenkomt, wordt het rooster gegenereerd zonder je geblokkeerde dagen.\n\n{{link}}',
    ],
    [
      'DEADLINE_PASSED',
      '{{periode}}: de deadline is verstreken',
      'Beste {{codenaam}},\n\nDe deadline voor **{{periode}}** is verstreken en voorkeuren zijn nu alleen-lezen.\n\nNeem rechtstreeks contact op met de planner als er iets moet veranderen.',
    ],
    [
      'BLOCK_OVERRIDDEN',
      '{{periode}}: een van je voorkeuren kon niet worden gehonoreerd',
      'Beste {{codenaam}},\n\nBij het samenstellen van **{{periode}}** konden we een van je markeringen niet honoreren:\n\n{{details}}\n\nReden: {{reden}}\n\nNeem contact op met de planner als dit een probleem is.',
    ],
    [
      'SCHEDULE_PUBLISHED',
      '{{periode}}: het rooster is gepubliceerd',
      'Beste {{codenaam}},\n\nHet voorlopige rooster voor **{{periode}}** staat klaar. Kijk je diensten na en laat het de planner weten als er iets niet klopt.\n\n{{link}}\n\nJe kunt vanuit je eigen overzicht een ruil met een collega aanvragen.',
    ],
    [
      'SWAP_REQUESTED',
      'Ruilverzoek van {{aanvrager}}',
      'Beste {{codenaam}},\n\n{{aanvrager}} wil een dienst met je ruilen.\n\n{{details}}\n\n{{link}}',
    ],
    [
      'SWAP_RESULT',
      'Je ruilverzoek is {{uitkomst}}',
      'Beste {{codenaam}},\n\nJe ruilverzoek is **{{uitkomst}}**.\n\n{{details}}\n\n{{link}}',
    ],
    [
      'CORRECTION_BOOKED',
      '{{periode}}: een correctie is geregistreerd',
      'Beste {{codenaam}},\n\nEr is een correctie voor je geregistreerd die wordt toegepast op **{{periode}}**.\n\n{{details}}\n\nReden: {{reden}}',
    ],
  ];

  for (const [sleutel, onderwerp, bodyMd] of templates) {
    db.prepare(`
      INSERT INTO dienstrooster_notification_template (id, sleutel, onderwerp, body_md)
      VALUES (?, ?, ?, ?)
    `).run(uuid(), sleutel, onderwerp, bodyMd);
  }
}

/**
 * How many participants a clean production start (--alleen-planner) puts in
 * the pool: about a ward's size, so the planner renames, adds or switches
 * off rather than typing in every one.
 */
const BARE_START_PARTICIPANTS = 30;

/**
 * staf01 .. staf30 in the pool, as the staff page would add them: the
 * person and a membership from the first of this year with no end in
 * sight, factor 1. No access link (the invitations issue those), no
 * preferences, part-time patterns, balances or holiday history. The names
 * say the achterwacht (lib/startParticipants.ts); an installation from
 * before had Persoon-01 .. Persoon-30, renamed once at its next start.
 */
function addBareStartParticipants(poolId: string, now: string): void {
  const vanaf = `${new Date().getFullYear()}-01-01`;
  const person = db.prepare(
    `INSERT INTO dienstrooster_person (id, codenaam, rol, actief, aangemaakt_op) VALUES (?, ?, 'DEELNEMER', 1, ?)`
  );
  const membership = db.prepare(
    `INSERT INTO dienstrooster_pool_membership (id, person_id, pool_id, deelnamefactor, geldig_vanaf, geldig_tot)
     VALUES (?, ?, ?, 1.0, ?, '2099-12-31')`
  );
  db.transaction(() => {
    for (let i = 1; i <= BARE_START_PARTICIPANTS; i++) {
      const id = uuid();
      person.run(id, stafCodenaam(i), now);
      membership.run(uuid(), id, poolId, vanaf);
    }
    markStafRenamed(db, now);
  })();
}

/**
 * A production start (--alleen-planner, --schema-only): Persoon-NN becomes
 * stafNN once (lib/startParticipants.ts). Not the demo data, which the
 * browser checks read as Persoon-01 .. Persoon-31.
 */
function renameStartParticipants() {
  const renamed = renamePersoonToStaf(db, new Date().toISOString());
  if (renamed.length > 0) {
    console.log(`Renamed ${renamed.length} participants to their staf codenaam: ${renamed.join(', ')}`);
    console.log('  Rename them in the Power Automate flow\'s address list too, or their mail finds no address.');
  }
}

/**
 * Every start: the AIOS pool with its shift types, if there is none yet
 * (lib/aiosPool.ts). The demo data gets one too, empty.
 */
function ensureAiosPoolOnStart() {
  const uitkomst = ensureAiosPool(db, new Date().toISOString());
  if (uitkomst === 'AANGEMAAKT') console.log('Created the AIOS pool with its shift types (UD, DD, AD, ADW, ND).');
  if (uitkomst === 'SCHEMA_NIET_KLAAR') {
    console.log('AIOS pool: the migrations add its columns when the app starts; it is created at the next start.');
  }
}

async function seed() {
  try {
    if (process.argv.includes('--schema-only')) {
      upgradeSchemaOnly();
      await addAdminIfNone();
      renameStartParticipants();
      ensureAiosPoolOnStart();
      process.exit(0);
    }

    // --alleen-planner (SEED_ON_START=planner): a clean production start.
    // The beheerder account, the ruleset, pool, shift types, notice wording
    // and BARE_START_PARTICIPANTS participants in the pool, ready to be
    // renamed or switched off; no period, preferences, balances or demo
    // part-time patterns.
    const alleenPlanner = process.argv.includes('--alleen-planner');

    // The entrypoint runs --alleen-planner on every start. A database the
    // migrations built (SEED_ON_START=false at some earlier start) keeps
    // its schema to db/client.ts, as with --schema-only: creating its
    // tables here would make its own next migration fail on "already
    // exists". Its planner account is still created below if missing.
    if (alleenPlanner && hasMigrationLedger()) {
      console.log('Schema is managed by the migrations; leaving it to them.');
    } else {
      console.log('Creating tables...');
      createTables();
      applyMissingColumns();
      refreshRewordedTemplates();
    }

    // Re-running the seed used to die on `UNIQUE constraint failed:
    // dienstrooster_person.codenaam` - a raw SQLite error that says nothing
    // about what to do next, on a script the verification scripts document
    // as their first step. Wiping is destructive, so it stays opt-in.
    if (alreadySeeded() && alleenPlanner) {
      await addAdminIfNone();
      renameStartParticipants();
      ensureAiosPoolOnStart();
      console.log('Staff accounts already exist; nothing else to do.');
      return;
    }
    if (alreadySeeded()) {
      if (!process.argv.includes('--reset')) {
        await addAdminIfNone();
        console.error(
          '\n❌ This database already contains seed data.\n' +
            '   Re-run with `npm run seed -- --reset` to clear it and seed again,\n' +
            `   or delete ${dbPath} first.\n`
        );
        process.exit(1);
      }
      console.log('Clearing existing data (--reset)...');
      wipe();
    }

    const now = new Date().toISOString();

    // 1. The staff accounts. A production start (--alleen-planner) creates
    // only the beheerder 'admin', who adds the planners (with a name of
    // their own) under Accounts beheren. The demo data also creates
    // 'planner', which the browser checks and e2e suite log in as.
    // SEED_PLANNER_PASSWORD, when set, is the first account's own password
    // instead of the public seed password (see the warning on that
    // constant above); otherwise the first login must choose one.
    const { hash: firstPasswordHash, usedOverride: plannerPasswordFromEnv } = await resolvePlannerPassword();
    const plannerId = uuid();
    if (!alleenPlanner) {
      console.log('Creating planner user...');
      db.prepare(`
        INSERT INTO dienstrooster_person (id, codenaam, rol, actief, wachtwoord_hash, dienst_type, aangemaakt_op)
        VALUES (?, ?, ?, ?, ?, 'ACHTERWACHT', ?)
      `).run(plannerId, 'planner', 'PLANNER', 1, firstPasswordHash, now);
    }

    const adminAdded = await ensureAdminAccount(alleenPlanner ? firstPasswordHash : undefined);

    // Only when the account still needs the interactive /planner/login
    // "first run" form - SEED_PLANNER_PASSWORD already claimed it above,
    // so there is nothing left that a setup token would need to guard.
    let setupToken: string | null = null;
    if (!plannerPasswordFromEnv) {
      setupToken = createSetupToken();
    }

    // 2. Create 31 staff members (not for --alleen-planner)
    const staffIds: string[] = [];
    if (!alleenPlanner) console.log('Creating 31 staff members...');

    for (let i = 1; i <= (alleenPlanner ? 0 : 31); i++) {
      const staffId = uuid();
      staffIds.push(staffId);
      const codenaam = `Persoon-${String(i).padStart(2, '0')}`;

      db.prepare(`
        INSERT INTO dienstrooster_person (id, codenaam, rol, actief, aangemaakt_op)
        VALUES (?, ?, ?, ?, ?)
      `).run(staffId, codenaam, 'DEELNEMER', 1, now);

      // Create access links for staff.
      //
      // A real random token, not one derived from the person id: the id is
      // handed out by several planner endpoints, so a derivable token would
      // mean anyone who can see a person's id can open that person's page.
      // Nothing needs to read these back - the planner mints a fresh link
      // through the export screen - so the plaintext is deliberately dropped
      // here and only the hash survives, exactly as in production.
      const tokenHash = hashToken(generateAccessToken());

      db.prepare(`
        INSERT INTO dienstrooster_person_access_link (id, person_id, token_hash, aangemaakt_op)
        VALUES (?, ?, ?, ?)
      `).run(uuid(), staffId, tokenHash, now);
    }

    // 3. Create ruleset
    console.log('Creating ruleset...');
    const rulesetId = uuid();
    const rulesetConfig = {
      windowWeeks: 2,
      blockBudget: {
        AVOND: { maxFraction: 1.0 },
        WEEKEND: { maxFraction: 1.0 },
        FEESTDAG: { maxFraction: 1.0 },
        parttimeExempt: true,
      },
      softBlockBudget: {
        AVOND: { maxFraction: 1.0 },
        WEEKEND: { maxFraction: 1.0 },
        FEESTDAG: { maxFraction: 1.0 },
      },
      softBlockPenalty: 3.0,
      softBlockPenaltyPerPriorViolation: 1.0,
      softBlockPriorViolationCap: 3,
      largeBalanceThreshold: 2,
      bandDeviationPenalty: [10, 40, 160],
      bandDeviationMultiplier: 4,
      holidaySpreadWithinPeriod: 5.0,
    };

    db.prepare(`
      INSERT INTO dienstrooster_ruleset (id, naam, config_json, aangemaakt_op)
      VALUES (?, ?, ?, ?)
    `).run(rulesetId, 'Default Ruleset', JSON.stringify(rulesetConfig), now);

    // 4. Create pool
    console.log('Creating pool...');
    const poolId = uuid();

    db.prepare(`
      INSERT INTO dienstrooster_pool (id, naam, type, ruleset_id, verdeelmodus, aangemaakt_op)
      VALUES (?, ?, ?, ?, ?, ?)
    `).run(poolId, 'Achterwacht', 'ACHTERWACHT', rulesetId, 'GELIJK', now);

    // 5. Add staff to pool
    console.log('Adding staff to pool...');
    // The demo calendar moves along with the real date (scripts/demoKalender.mjs).
    const demoShift = verschuifDagen();
    const membershipStartDate = verschuif('2027-01-01', demoShift);
    const membershipEndDate = verschuif('2029-12-31', demoShift);

    for (const staffId of staffIds) {
      db.prepare(`
        INSERT INTO dienstrooster_pool_membership (id, person_id, pool_id, deelnamefactor, geldig_vanaf, geldig_tot)
        VALUES (?, ?, ?, ?, ?, ?)
      `).run(uuid(), staffId, poolId, 1.0, membershipStartDate, membershipEndDate);
    }

    // 6. Create shift types
    console.log('Creating shift types...');
    const shiftTypes = [
      { naam: 'Avonddienst', teller: 'AVOND' },
      { naam: 'Zaterdag', teller: 'WEEKEND' },
      { naam: 'Zondag', teller: 'WEEKEND' },
      { naam: 'Feestdag', teller: 'FEESTDAG' },
    ];

    const shiftTypeMap: Record<string, string> = {};
    for (const type of shiftTypes) {
      const typeId = uuid();
      shiftTypeMap[type.teller] = typeId;

      db.prepare(`
        INSERT INTO dienstrooster_shift_type (id, pool_id, naam, teller)
        VALUES (?, ?, ?, ?)
      `).run(typeId, poolId, type.naam, type.teller);
    }

    ensureAiosPoolOnStart();

    if (alleenPlanner) {
      createNotificationTemplates();
      addBareStartParticipants(poolId, now);
      console.log(
        `\n✅ Beheerder account, pool, shift types, notice wording and ${BARE_START_PARTICIPANTS} participants created (no preferences, no period).`
      );
      if (adminAdded) {
        console.log(
          plannerPasswordFromEnv
            ? '  Beheerder: admin / password from SEED_PLANNER_PASSWORD'
            : '  Beheerder: admin / the seed password. The app asks for a new one at the first login.'
        );
      }
      console.log('  Add planners under Accounts beheren, adjust the participants on the pool\'s staff page, then create a period.');
      return;
    }

    // 7. Create period
    // Dates match tests/fixtures/blokkades-2027-h1.csv (a real ward's
    // blockades for Jan-Jun 2027, anonymized - see step 11b below) so the
    // seeded period and the availability data seeded into it agree with
    // each other.
    console.log('Creating period...');
    const periodId = uuid();
    const periodStart = verschuif('2027-01-04', demoShift); // Monday
    const periodEnd = verschuif('2027-06-06', demoShift); // Sunday (22 full ISO weeks from periodStart)
    const deadline = verschuif('2026-12-15T17:00:00Z', demoShift);
    const periodName = `${periodStart.slice(0, 4)}-1 (Jan-Jun)`;

    db.prepare(`
      INSERT INTO dienstrooster_schedule_period (id, pool_id, naam, start_datum, eind_datum, deadline, aangemaakt_op)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `).run(periodId, poolId, periodName, periodStart, periodEnd, deadline, now);

    // 8a. Generate this period's shift slots now (not just on /open) so the
    // blockade import in step 11b below has real slot_id values to attach
    // to. The period itself is left in CONCEPT status - opening it is still
    // a normal planner action (ruleset, band, deadline) - persistSlotsForPeriod
    // is idempotent, so a later /open call for this period just finds these
    // slots already there instead of generating duplicates.
    console.log('Generating shift slots...');
    const generatedSlots = generateSlotsForPeriod({
      startDate: periodStart,
      endDate: periodEnd,
      shiftTypes: Object.keys(shiftTypeMap),
    });

    const slotIdByDate = new Map<string, string>();
    const insertSlotStmt = db.prepare(`
      INSERT INTO dienstrooster_shift_slot
        (id, period_id, shift_type_id, datum, iso_jaar, iso_week, weekend_id,
         is_feestdag, feestdag_groep, benodigd_aantal_personen)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1)
    `);
    for (const slot of generatedSlots) {
      const teller = slot.is_feestdag ? 'FEESTDAG' : slot.weekend_id ? 'WEEKEND' : 'AVOND';
      const slotId = uuid();
      insertSlotStmt.run(
        slotId,
        periodId,
        shiftTypeMap[teller],
        slot.datum,
        slot.iso_jaar,
        slot.iso_week,
        slot.weekend_id || null,
        slot.is_feestdag ? 1 : 0,
        slot.feestdag_groep
      );
      slotIdByDate.set(slot.datum, slotId);
    }

    // 8b. Notification templates + reminder schedule
    //
    // The Fase 1 plan lists both tables as "already in schema, fill in
    // Fase 1". Without rows here, POST /api/notifications/send-test returns
    // TEMPLATE_NOT_FOUND for every key and a planner has no wording to
    // preview or adapt.
    //
    // Placeholders use the {{key}} form that renderTemplate() in
    // app/api/notifications/send-test/route.ts substitutes. Wording refers
    // to people only by codenaam.
    createNotificationTemplates();

    console.log('Creating reminder schedule...');
    // A week before and a last call the day before - the same moments
    // lib/reminderSchedule.ts falls back to for a period without rows.
    for (const dagen of [7, 1]) {
      db.prepare(`
        INSERT INTO dienstrooster_reminder_schedule (id, period_id, dagen_voor_deadline, actief)
        VALUES (?, ?, ?, 1)
      `).run(uuid(), periodId, dagen);
    }

    // 8. Create some ledger entries (beginsaldi). With the reason the import
    // writes: the import replaces only rows with that reason, so a demo row
    // with another reason stayed next to an imported one and counted twice
    // (audit 1.3.0, Persoon-01 two avonddiensten fewer instead of one).
    console.log('Creating beginsaldi...');
    for (let i = 0; i < 10; i++) {
      const staffId = staffIds[i];
      const delta = (i % 3) - 1; // -1, 0, +1

      if (delta !== 0) {
        db.prepare(`
          INSERT INTO dienstrooster_ledger_entry
          (id, person_id, pool_id, teller, geldt_voor_periode_id, delta, reden, categorie, aangemaakt_door, aangemaakt_op)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `).run(
          uuid(),
          staffId,
          poolId,
          'AVOND',
          periodId,
          delta,
          'Geïmporteerd beginsaldo',
          'BEGINSALDO',
          plannerId,
          now
        );
      }
    }

    // 9. Create holiday history for past years
    console.log('Creating holiday history...');
    const holidayGroups = ['KERST', 'PASEN', 'KONINGSDAG', 'PINKSTEREN'];
    for (let i = 0; i < 15; i++) {
      const staffId = staffIds[i];
      const group = holidayGroups[i % holidayGroups.length];
      const year = 2025 + Math.floor(i / 4);

      db.prepare(`
        INSERT INTO dienstrooster_holiday_history (id, person_id, feestdag_groep, jaar, bron)
        VALUES (?, ?, ?, ?, ?)
      `).run(uuid(), staffId, group, year, 'IMPORT');
    }

    // 10. Create part-time patterns for some staff (first 10)
    console.log('Creating part-time patterns...');
    const weekdays = ['MA', 'DI', 'WO', 'DO', 'VR', 'ZA', 'ZO'];
    const frequencies = ['ELKE_WEEK', 'EVEN_WEKEN', 'ONEVEN_WEKEN'];

    for (let i = 0; i < 10; i++) {
      const staffId = staffIds[i];
      const weekday = weekdays[i % weekdays.length];
      const frequentie = frequencies[i % frequencies.length];

      db.prepare(`
        INSERT INTO dienstrooster_parttime_pattern
        (id, person_id, weekdag, frequentie, geldig_vanaf, geldig_tot, aangemaakt_door, aangemaakt_op)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        uuid(),
        staffId,
        weekday,
        frequentie,
        periodStart,
        periodEnd,
        staffId,
        now
      );
    }

    // 11. Create absences for some staff (dates within the period itself,
    // not past its end - the period only runs to periodEnd now)
    console.log('Creating absences...');
    for (let i = 5; i < 15; i++) {
      const staffId = staffIds[i];
      const startDate = new Date(`${verschuif('2027-02-01', demoShift)}T00:00:00Z`);
      startDate.setUTCDate(startDate.getUTCDate() + Math.floor(Math.random() * 80));
      const endDate = new Date(startDate);
      endDate.setUTCDate(endDate.getUTCDate() + 3 + Math.floor(Math.random() * 7));

      db.prepare(`
        INSERT INTO dienstrooster_absence
        (id, person_id, van_datum, tot_datum, soort, aangemaakt_door, aangemaakt_op)
        VALUES (?, ?, ?, ?, ?, ?, ?)
      `).run(
        uuid(),
        staffId,
        startDate.toISOString().split('T')[0],
        endDate.toISOString().split('T')[0],
        'VAKANTIE',
        staffId,
        now
      );
    }

    // 11b. Import real blockades (anonymized) as hard blocks (ABSOLUUT).
    //
    // tests/fixtures/blokkades-2027-h1.csv is a real ward's actual
    // day-by-day blockades for Jan-Jun 2027, so roster generation can be
    // tested against real constraint pressure instead of only synthetic
    // random data. The source spreadsheet used real staff initials as
    // column headers; those never enter this codebase or the database -
    // the fixture already has them replaced with Persoon-01..31 (in the
    // header's original left-to-right column order) before being checked
    // in, matching CLAUDE.md's "no real names - only codenaam" rule.
    //
    // A marked cell in the source (the person's own initials) became a plain
    // 'X' in the fixture; empty stayed empty.
    // The first conversion also read a non-breaking space as a mark: in 14
    // columns the source used it as filler, and those columns came out
    // blocked on every day but the first (153 of 154). That was a conversion
    // error, not real blockades (1.3.0, the user's call): those columns are
    // empty now, so those 14 people have no hard blocks in the demo. Their
    // real blocks are lost; the other 17 columns are as in the source.
    // tests/fixtures/blokkadesFixture.test.ts fails when a column is blocked
    // on (nearly) every day again.
    console.log('Importing real blockades (anonymized)...');
    const maandNummer: Record<string, number> = {
      Januari: 1, Februari: 2, Maart: 3, April: 4, Mei: 5, Juni: 6,
      Juli: 7, Augustus: 8, September: 9, Oktober: 10, November: 11, December: 12,
    };
    const codenaamById = new Map(staffIds.map((id, idx) => [`Persoon-${String(idx + 1).padStart(2, '0')}`, id]));
    const blockadesCsv = fs
      .readFileSync(path.resolve(__dirname, '../tests/fixtures/blokkades-2027-h1.csv'), 'utf-8')
      .trim()
      .split(/\r?\n/)
      .map((line) => line.split(';'));
    const [blockadesHeader, ...blockadesRows] = blockadesCsv;
    const blockedByPersonSlot = new Set<string>(); // `${personId}|${slotId}`, so step 11c can skip these

    const insertAvailabilityStmt = db.prepare(`
      INSERT OR IGNORE INTO dienstrooster_availability
        (id, person_id, slot_id, blocking_level, source, aangemaakt_op)
      VALUES (?, ?, ?, ?, ?, ?)
    `);

    let blockadesImported = 0;
    for (const row of blockadesRows) {
      const [, dagStr, maand] = row;
      const datum = verschuif(`2027-${String(maandNummer[maand]).padStart(2, '0')}-${dagStr.padStart(2, '0')}`, demoShift);
      const slotId = slotIdByDate.get(datum);
      if (!slotId) continue; // outside the generated period, shouldn't happen given the dates match

      for (let col = 3; col < blockadesHeader.length; col++) {
        if (row[col]?.trim() !== 'X') continue;
        const personId = codenaamById.get(blockadesHeader[col]);
        if (!personId) continue;

        insertAvailabilityStmt.run(uuid(), personId, slotId, 'ABSOLUUT', 'MANUAL', now);
        blockedByPersonSlot.add(`${personId}|${slotId}`);
        blockadesImported++;
      }
    }

    // 11c. Sprinkle in some "liever niet" (soft) preferences too, so the
    // seeded data exercises both blocking levels - the imported file only
    // ever distinguishes blocked/not-blocked, no soft preference. A few
    // random days per person, skipping anything already hard-blocked
    // above (availability has a UNIQUE(person_id, slot_id) index - only
    // one preference level per person per slot).
    console.log('Adding random "liever niet" preferences...');
    const allSlotIds = Array.from(slotIdByDate.values());
    let lieverNietAdded = 0;
    for (const staffId of staffIds) {
      const count = 3 + Math.floor(Math.random() * 6); // 3-8 per person
      for (let n = 0; n < count; n++) {
        const slotId = allSlotIds[Math.floor(Math.random() * allSlotIds.length)];
        if (blockedByPersonSlot.has(`${staffId}|${slotId}`)) continue;
        const info = insertAvailabilityStmt.run(uuid(), staffId, slotId, 'LIEVER_NIET', 'MANUAL', now);
        if (info.changes > 0) lieverNietAdded++;
      }
    }

    // 12. Create submissions with mixed statuses
    console.log('Creating submissions...');
    for (let i = 0; i < staffIds.length; i++) {
      const staffId = staffIds[i];
      const status = i < 10 ? 'BEVESTIGD' : i < 20 ? 'BEZIG' : 'NIET_BEGONNEN';
      const submissionId = uuid();
      const submissionTime = status === 'BEVESTIGD' ? now : null;

      db.prepare(`
        INSERT INTO dienstrooster_submission
        (id, person_id, schedule_period_id, status, ingediend_op, aangemaakt_op)
        VALUES (?, ?, ?, ?, ?, ?)
      `).run(
        submissionId,
        staffId,
        periodId,
        status,
        submissionTime,
        now
      );
    }

    // 13. Update access links to reference the period
    console.log('Updating access links with period reference...');
    // Get all access links and update them
    const linkStmt = db.prepare('SELECT id FROM dienstrooster_person_access_link LIMIT ?');
    const links = linkStmt.all(staffIds.length) as any[];

    for (const link of links) {
      db.prepare(`
        UPDATE dienstrooster_person_access_link
        SET geldt_voor_periode_id = ?
        WHERE id = ?
      `).run(periodId, link.id);
    }

    console.log('\n✅ Seed completed successfully!');
    console.log(`\nUsers created:`);
    console.log(
      plannerPasswordFromEnv
        ? `  - Planner: planner / password: (set from SEED_PLANNER_PASSWORD)`
        : `  - Planner: planner / password: ${DEFAULT_TEST_PASSWORD}\n` +
          `    CHANGE THIS before real staff and real schedules use this deployment:\n` +
          `    it is checked into this repository, so everyone with read access knows it.\n` +
          `    Log in and use "Wachtwoord wijzigen" on the period list - changing it there\n` +
          `    also ends every session opened with the old one.`
    );
    if (adminAdded) logAdminAdded();
    if (setupToken) {
      console.log(
        `  - Installatiecode voor het eerste-keer-formulier op /planner/login: ${setupToken}\n` +
          `    (nodig om via de inlogpagina zelf een wachtwoord in te stellen. Alleen\n` +
          `    hier in de log zichtbaar, nooit over HTTP. Voorkomt dat iemand anders dan\n` +
          `    jij het beheerdersaccount claimt voordat jij dat doet.)`
      );
    }
    console.log(`  - Staff: Persoon-01 through Persoon-31 (personal access links)`);
    console.log(`\nPool: Achterwacht (31 members)`);
    console.log(`Period: ${periodName} (${periodStart} to ${periodEnd}, ${generatedSlots.length} slots generated)`);
    console.log(`\nPhase 1 Data:`);
    console.log(`  - Part-time patterns: 10 staff members`);
    console.log(`  - Absences: 10 vacation periods`);
    console.log(`  - Real blockades imported (anonymized, ABSOLUUT): ${blockadesImported}`);
    console.log(`  - Random "liever niet" preferences added: ${lieverNietAdded}`);
    console.log(`  - Submissions: 10 confirmed, 10 in progress, ${staffIds.length - 20} not started`);
    console.log(`  - Holiday history: 15 assignments`);
    console.log(`\nDatabase: ${dbPath}`);

  } catch (error) {
    console.error('❌ Seed failed:', error);
    process.exit(1);
  } finally {
    db.close();
  }
}

seed();
