import {
  sqliteTable,
  text,
  integer,
  real,
  uniqueIndex,
  index,
  check,
} from 'drizzle-orm/sqlite-core';
import { sql } from 'drizzle-orm';

// ============================================================================
// PERSON & AUTH
// ============================================================================

export const person = sqliteTable(
  'dienstrooster_person',
  {
    id: text('id').primaryKey().$defaultFn(() => crypto.randomUUID()),
    codenaam: text('codenaam').notNull().unique(),
    rol: text('rol', {
      enum: ['ADMIN', 'PLANNER', 'DEELNEMER'],
    }).notNull(),
    actief: integer('actief', { mode: 'boolean' }).default(true).notNull(),
    wachtwoord_hash: text('wachtwoord_hash'),
    totp_secret: text('totp_secret'),
    // Bumped to invalidate every session already issued for this person.
    // Session cookies are self-contained signed tokens (lib/session.ts),
    // so logging out can only clear the cookie in the browser that asked -
    // a copy taken elsewhere keeps working until it expires. The number is
    // baked into each token and compared on every request
    // (lib/sessionVersion.ts), which turns "log out everywhere" and
    // "changing the password kicks out whoever else was logged in" into
    // one integer update.
    sessie_versie: integer('sessie_versie').notNull().default(1),
    // Set when an admin gave this account a temporary password
    // (/api/admin/accounts): the next login may only choose a new one, like
    // a login with the seed password. Cleared by change-password.
    wachtwoord_moet_wijzigen: integer('wachtwoord_moet_wijzigen', { mode: 'boolean' }).default(false).notNull(),
    // Staff accounts only: which kind of dienst they plan (lib/staffAccounts.ts
    // DIENST_TYPES). Only ACHTERWACHT is in production; AIOS is offered but
    // refused until it is. NULL for participants.
    dienst_type: text('dienst_type'),
    // 2.99.0, participants only (lib/namen.ts). While their dienst works with names, `codenaam` holds the whole
    // name ("Anna de Vries") and `schuilnaam` the codenaam of before; otherwise schuilnaam is null. achternaam
    // starts with the tussenvoegsel. The address never goes to a participant's screen, nor readable to Gmail.
    voornaam: text('voornaam'),
    achternaam: text('achternaam'),
    email: text('email'),
    schuilnaam: text('schuilnaam'),
    aangemaakt_op: text('aangemaakt_op').notNull().$defaultFn(() => new Date().toISOString()),
  }
);

export const personAccessLink = sqliteTable(
  'dienstrooster_person_access_link',
  {
    id: text('id').primaryKey().$defaultFn(() => crypto.randomUUID()),
    person_id: text('person_id').notNull().references(() => person.id),
    token_hash: text('token_hash').notNull().unique(),
    geldt_voor_periode_id: text('geldt_voor_periode_id').references(() => schedulePeriod.id), // NULL = general admin link
    aangemaakt_op: text('aangemaakt_op').notNull().$defaultFn(() => new Date().toISOString()),
    ingetrokken_op: text('ingetrokken_op'),
    laatst_gebruikt_op: text('laatst_gebruikt_op'),
    // 2.9.0 (the planner's choice): per person per period at most one working link of each kind. ROOSTER:
    // the invitation, reminders, the roster mails, Link kwijt? and a link the beheerder makes; RUIL: the
    // mails about a swap. A new link replaces the older one of its kind (lib/periodInvitations.ts
    // issuePersonLink): ingetrokken_op and vervangen_op are set, no session ends.
    soort: text('soort', { enum: ['ROOSTER', 'RUIL'] }).notNull().default('ROOSTER'),
    vervangen_op: text('vervangen_op'),
  },
  (table) => ({
    // Backs the revocation check lib/auth-context.ts runs on every
    // DEELNEMER request (WHERE person_id = ? AND ingetrokken_op IS NULL) -
    // without it, that check is a full table scan on every participant
    // request, on the hot auth path.
    personIdx: index('person_access_link_person_idx').on(table.person_id),
  })
);

// ============================================================================
// POOL & MEMBERSHIP
// ============================================================================

export const pool = sqliteTable(
  'dienstrooster_pool',
  {
    id: text('id').primaryKey().$defaultFn(() => crypto.randomUUID()),
    naam: text('naam').notNull(),
    type: text('type', {
      enum: ['ACHTERWACHT', 'NEURO', 'KINDER', 'INTERVENTIE', 'AIOS'],
    }).default('ACHTERWACHT').notNull(),
    ruleset_id: text('ruleset_id').notNull().references(() => ruleset.id),
    verdeelmodus: text('verdeelmodus', {
      enum: ['GELIJK', 'NAAR_RATO'],
    }).default('GELIJK').notNull(),
    actief: integer('actief', { mode: 'boolean' }).default(true).notNull(),
    aangemaakt_op: text('aangemaakt_op').notNull().$defaultFn(() => new Date().toISOString()),
  }
);

export const poolMembership = sqliteTable(
  'dienstrooster_pool_membership',
  {
    id: text('id').primaryKey().$defaultFn(() => crypto.randomUUID()),
    person_id: text('person_id').notNull().references(() => person.id),
    pool_id: text('pool_id').notNull().references(() => pool.id),
    deelnamefactor: real('deelnamefactor').default(1.0).notNull(), // e.g., 0.8 for part-time capacity
    geldig_vanaf: text('geldig_vanaf').notNull(), // ISO date YYYY-MM-DD
    geldig_tot: text('geldig_tot').notNull(), // ISO date YYYY-MM-DD
  },
  (table) => ({
    uniq: uniqueIndex('pool_membership_uniq').on(table.person_id, table.pool_id, table.geldig_vanaf, table.geldig_tot),
  })
);

// ============================================================================
// ABSENCE & PARTTIME
// ============================================================================

export const absence = sqliteTable(
  'dienstrooster_absence',
  {
    id: text('id').primaryKey().$defaultFn(() => crypto.randomUUID()),
    person_id: text('person_id').notNull().references(() => person.id),
    van_datum: text('van_datum').notNull(), // ISO date
    tot_datum: text('tot_datum').notNull(), // ISO date
    soort: text('soort', {
      enum: ['VAKANTIE', 'CONGRES', 'ONDERWIJS', 'OVERIG', 'NIET_IN_DIENST'],
    }).notNull(), // NIET_IN_DIENST (2.9.0, achterwacht): days not in service, off the dekking (lib/nietInDienst.ts)
    notitie: text('notitie'), // Optional, no sensitive data allowed
    aangemaakt_door: text('aangemaakt_door').notNull().references(() => person.id),
    aangemaakt_op: text('aangemaakt_op').notNull().$defaultFn(() => new Date().toISOString()),
  }
);

export const parttimePattern = sqliteTable(
  'dienstrooster_parttime_pattern',
  {
    id: text('id').primaryKey().$defaultFn(() => crypto.randomUUID()),
    person_id: text('person_id').notNull().references(() => person.id),
    weekdag: text('weekdag', {
      enum: ['MA', 'DI', 'WO', 'DO', 'VR', 'ZA', 'ZO'],
    }).notNull(),
    frequentie: text('frequentie', {
      enum: ['ELKE_WEEK', 'EVEN_WEKEN', 'ONEVEN_WEKEN'],
    }).notNull(),
    geldig_vanaf: text('geldig_vanaf').notNull(), // ISO date
    geldig_tot: text('geldig_tot').notNull(), // ISO date
    aangemaakt_door: text('aangemaakt_door').notNull().references(() => person.id),
    aangemaakt_op: text('aangemaakt_op').notNull().$defaultFn(() => new Date().toISOString()),
  },
  (table) => ({
    uniq: uniqueIndex('parttime_pattern_uniq').on(table.person_id, table.weekdag, table.geldig_vanaf, table.geldig_tot),
  })
);

// ============================================================================
// RULESET & SETTINGS
// ============================================================================

export const ruleset = sqliteTable(
  'dienstrooster_ruleset',
  {
    id: text('id').primaryKey().$defaultFn(() => crypto.randomUUID()),
    naam: text('naam').notNull(),
    config_json: text('config_json').notNull(), // JSON: { windowWeeks, blockBudget, softBlockBudget, ... }
    versie: integer('versie').default(1).notNull(),
    aangemaakt_op: text('aangemaakt_op').notNull().$defaultFn(() => new Date().toISOString()),
  }
);

// ============================================================================
// PERIOD & SCHEDULING
// ============================================================================

export const schedulePeriod = sqliteTable(
  'dienstrooster_schedule_period',
  {
    id: text('id').primaryKey().$defaultFn(() => crypto.randomUUID()),
    pool_id: text('pool_id').notNull().references(() => pool.id),
    naam: text('naam').notNull(),
    start_datum: text('start_datum').notNull(), // ISO date, rounded to Monday
    eind_datum: text('eind_datum').notNull(), // ISO date, rounded to Sunday
    deadline: text('deadline').notNull(), // ISO datetime
    status: text('status', {
      enum: ['CONCEPT', 'OPEN', 'GESLOTEN', 'GEGENEREERD', 'GEPUBLICEERD'],
    }).default('CONCEPT').notNull(),
    bevroren_ruleset_json: text('bevroren_ruleset_json'), // Frozen at OPEN status
    overloop_bevestigd_op: text('overloop_bevestigd_op'), // When prior assignments are confirmed
    gepubliceerd_op: text('gepubliceerd_op'), // Phase 3: when roster was published
    gepubliceerd_door_person_id: text('gepubliceerd_door_person_id').references(() => person.id), // Phase 3: who published
    row_version: integer('row_version').default(1).notNull(), // Optimistic locking
    // Automatic reminders (lib/autoReminders.ts) on for this period. Off =
    // paused by the planner; manual reminders still work.
    auto_herinneren: integer('auto_herinneren', { mode: 'boolean' }).default(true).notNull(),
    // The address personal links for this period were last issued under
    // (from the planner's own request). Automatic reminders run without a
    // request, so they use this unless BASE_URL pins one.
    basis_url: text('basis_url'),
    // When the invitations for this period last went out by mail. The
    // period invited most recently is the active one (lib/activePeriod.ts):
    // "Link kwijt?" on the start page links to it, and no other period can
    // be invited while it isn't published.
    uitgenodigd_op: text('uitgenodigd_op'),
    // Publishing first makes the roster voorlopig (gepubliceerd_op set, this
    // null): everyone gets it by mail to check. The planner makes it
    // definitief by hand once nobody objects (lib/publication.ts).
    definitief_op: text('definitief_op'),
    definitief_door_person_id: text('definitief_door_person_id').references(() => person.id),
    // Everyone's shifts as they were published voorlopig ({datum, teller,
    // person_id}[]), so the definitief mail can say what changed since.
    voorlopig_rooster_json: text('voorlopig_rooster_json'),
    // 2.9.0 (the planner's wish): the date the planner means to make the roster definitief (YYYY-MM-DD),
    // entered before the voorlopig roster is mailed: the staff's deadline for remarks and errors. Never
    // acted on by itself: making it definitief stays the planner's step (lib/definitiefDeadline.ts).
    definitief_deadline: text('definitief_deadline'),
    // When the mail with the voorlopig roster really went out; null when it did not. A withdrawal only
    // mails when this is set (lib/publication.ts).
    voorlopig_gemaild_op: text('voorlopig_gemaild_op'),
    // When the planner was mailed that the deadline passed, once per publication (lib/autoReminders.ts).
    deadline_herinnering_op: text('deadline_herinnering_op'),
    // 2.9.1: who the roster of this publication was mailed to (a JSON list of person ids, voorlopig and
    // definitief together). A withdrawal mails them, not whoever takes part now: someone added later never
    // had the roster, someone gone since did (lib/publication.ts). Null before 2.9.1 and after a withdrawal.
    rooster_ontvangers_json: text('rooster_ontvangers_json'),
    // 2.19.0: when the vooraf-afspraken were laid down (dienstrooster_vooraf), at the first generation from
    // GESLOTEN. Null: none laid down (a period generated before 2.19.0, or not generated yet), and a removed
    // or regenerated roster keeps every dienst filled in by hand, as before (lib/voorafAfspraken.ts).
    vooraf_vastgelegd_op: text('vooraf_vastgelegd_op'),
    aangemaakt_op: text('aangemaakt_op').notNull().$defaultFn(() => new Date().toISOString()),
    verwijderd_op: text('verwijderd_op'), // Soft-delete marker; null = not in trash. Purged 30 days after this.
  }
);

export const periodExcludedDay = sqliteTable(
  'dienstrooster_period_excluded_day',
  {
    id: text('id').primaryKey().$defaultFn(() => crypto.randomUUID()),
    period_id: text('period_id').notNull().references(() => schedulePeriod.id),
    datum: text('datum').notNull(), // ISO date
    reden: text('reden').notNull(), // Why excluded (e.g., "already assigned in period 2027-1")
    bron_period_id: text('bron_period_id').references(() => schedulePeriod.id), // Which period it came from
  },
  (table) => ({
    uniq: uniqueIndex('period_excluded_day_uniq').on(table.period_id, table.datum),
  })
);

// ============================================================================
// PRIOR ASSIGNMENTS (OVERLOOPDIENSTEN)
// ============================================================================

export const priorAssignment = sqliteTable(
  'dienstrooster_prior_assignment',
  {
    id: text('id').primaryKey().$defaultFn(() => crypto.randomUUID()),
    period_id: text('period_id').notNull().references(() => schedulePeriod.id),
    datum: text('datum').notNull(), // ISO date
    iso_jaar: integer('iso_jaar').notNull(),
    iso_week: integer('iso_week').notNull(),
    person_id: text('person_id').references(() => person.id), // NULL if bron = ONBEKEND
    teller: text('teller', {
      enum: ['AVOND', 'WEEKEND', 'FEESTDAG'],
    }).notNull(),
    bron: text('bron', {
      enum: ['AFGELEID', 'HANDMATIG', 'ONBEKEND'],
    }).notNull(),
    bron_period_id: text('bron_period_id').references(() => schedulePeriod.id), // Which period this was derived from
    aangemaakt_door: text('aangemaakt_door').notNull().references(() => person.id),
    aangemaakt_op: text('aangemaakt_op').notNull().$defaultFn(() => new Date().toISOString()),
  },
  (table) => ({
    // Per (period, date, teller): a day can carry over an AVOND, WEEKEND
    // and FEESTDAG entry independently (matches generateSkeletonPriorAssignments
    // and the confirm gate's expected-entry count, which both assume up to
    // three rows per day). A (period, date)-only index made the second and
    // third teller row for any date fail with a UNIQUE violation, so the
    // confirm gate could never actually be satisfied.
    uniq: uniqueIndex('prior_assignment_uniq').on(table.period_id, table.datum, table.teller),
  })
);

// ============================================================================
// SHIFT TYPES & SLOTS
// ============================================================================

export const shiftType = sqliteTable(
  'dienstrooster_shift_type',
  {
    id: text('id').primaryKey().$defaultFn(() => crypto.randomUUID()),
    pool_id: text('pool_id').notNull().references(() => pool.id),
    naam: text('naam').notNull(),
    // The achterwacht's counter. An AIOS shift type counts by soort and
    // punten and never reads it (lib/aiosDiensten.ts).
    teller: text('teller', {
      enum: ['AVOND', 'WEEKEND', 'FEESTDAG'],
    }).notNull(),
    start_tijd: text('start_tijd'), // HH:MM; set for the AIOS
    eind_tijd: text('eind_tijd'), // HH:MM; the next morning for a night
    // The AIOS only (NULL for the achterwacht): UD, DD, AD, ADW or ND, its
    // kind of dienst, and its points for the dienstpercentage.
    code: text('code'),
    soort: text('soort', {
      enum: ['UITLOOP', 'DAG', 'AVOND', 'NACHT'],
    }),
    punten: real('punten'),
  }
);

/**
 * An AIOS evening or night block (docs/aios-rooster.md, "Blokken"): one
 * AIOS does all of its diensten. ZO_DI and WO_VR are three days, ZA the
 * Saturday on its own, LOS a single dienst (a block cut up around
 * feestdagen, the second AIOS on the New Year's Eve night). The diensten
 * point at it through shift_slot.shift_block_id.
 */
export const shiftBlock = sqliteTable(
  'dienstrooster_shift_block',
  {
    id: text('id').primaryKey().$defaultFn(() => crypto.randomUUID()),
    period_id: text('period_id').notNull().references(() => schedulePeriod.id),
    soort: text('soort', { enum: ['AVOND', 'NACHT'] }).notNull(),
    vorm: text('vorm', { enum: ['ZO_DI', 'WO_VR', 'ZA', 'LOS'] }).notNull(),
    start_datum: text('start_datum').notNull(), // ISO date
    eind_datum: text('eind_datum').notNull(), // ISO date
  },
  (table) => ({
    periodIdx: index('shift_block_period_idx').on(table.period_id),
  })
);

export const shiftSlot = sqliteTable(
  'dienstrooster_shift_slot',
  {
    id: text('id').primaryKey().$defaultFn(() => crypto.randomUUID()),
    period_id: text('period_id').notNull().references(() => schedulePeriod.id),
    shift_type_id: text('shift_type_id').notNull().references(() => shiftType.id),
    datum: text('datum').notNull(), // ISO date
    iso_jaar: integer('iso_jaar').notNull(), // Computed once at slot creation
    iso_week: integer('iso_week').notNull(), // Computed once at slot creation
    weekend_id: text('weekend_id'), // e.g., "2027-W01-SAT", "2027-W01-SUN"
    is_feestdag: integer('is_feestdag', { mode: 'boolean' }).default(false).notNull(),
    feestdag_naam: text('feestdag_naam'), // e.g., "Kerstmis", "Eerste Paasdag"
    feestdag_groep: text('feestdag_groep', {
      enum: ['NIEUWJAAR', 'PASEN', 'KONINGSDAG', 'BEVRIJDINGSDAG', 'HEMELVAART', 'PINKSTEREN', 'KERST'],
    }), // NULL if not a holiday
    benodigd_aantal_personen: integer('benodigd_aantal_personen').default(1).notNull(), // Always 1 in phase 0
    // The AIOS block an evening or night belongs to (shift_block); NULL for
    // the achterwacht and the AIOS's UD and DD. No foreign key: the column is
    // older than the table, and adding one means rebuilding shift_slot.
    shift_block_id: text('shift_block_id'),
  },
  (table) => ({
    periodIdx: index('slot_period_idx').on(table.period_id),
    datumIdx: index('slot_datum_idx').on(table.datum),
  })
);

// ============================================================================
// LEDGER (BALANCE TRACKING)
// ============================================================================

export const ledgerEntry = sqliteTable(
  'dienstrooster_ledger_entry',
  {
    id: text('id').primaryKey().$defaultFn(() => crypto.randomUUID()),
    person_id: text('person_id').notNull().references(() => person.id),
    pool_id: text('pool_id').notNull().references(() => pool.id),
    teller: text('teller', {
      enum: ['AVOND', 'WEEKEND', 'FEESTDAG'],
    }).notNull(),
    geldt_voor_periode_id: text('geldt_voor_periode_id').notNull().references(() => schedulePeriod.id),
    datum: text('datum'), // ISO date of the relevant event (optional)
    delta: integer('delta').notNull(), // Negative = fewer shifts, positive = more shifts
    reden: text('reden').notNull(), // Always required for audit
    categorie: text('categorie', {
      enum: ['CARRY_OVER', 'CORRECTIE', 'BEGINSALDO'],
    }).notNull(),
    aangemaakt_door: text('aangemaakt_door').notNull().references(() => person.id),
    aangemaakt_op: text('aangemaakt_op').notNull().$defaultFn(() => new Date().toISOString()),
    // Set on a CORRECTIE booked for a takeover (2.30.0, lib/overnameBoeking.ts): the app keeps those rows itself.
    overname_id: text('overname_id'),
  },
  (table) => ({
    personPeriodIdx: index('ledger_person_period_idx').on(table.person_id, table.geldt_voor_periode_id),
  })
);

// ============================================================================
// HOLIDAY HISTORY
// ============================================================================

export const holidayHistory = sqliteTable(
  'dienstrooster_holiday_history',
  {
    id: text('id').primaryKey().$defaultFn(() => crypto.randomUUID()),
    person_id: text('person_id').notNull().references(() => person.id),
    feestdag_groep: text('feestdag_groep', {
      enum: ['NIEUWJAAR', 'PASEN', 'KONINGSDAG', 'BEVRIJDINGSDAG', 'HEMELVAART', 'PINKSTEREN', 'KERST'],
    }).notNull(),
    jaar: integer('jaar').notNull(),
    bron: text('bron', {
      enum: ['SYSTEEM', 'IMPORT', 'HANDMATIG'],
    }).notNull(),
  },
  (table) => ({
    uniq: uniqueIndex('holiday_history_uniq').on(table.person_id, table.feestdag_groep, table.jaar),
  })
);

// ============================================================================
// NOTIFICATIONS & REMINDERS
// ============================================================================

export const notificationTemplate = sqliteTable(
  'dienstrooster_notification_template',
  {
    id: text('id').primaryKey().$defaultFn(() => crypto.randomUUID()),
    sleutel: text('sleutel', {
      enum: [
        'PERIOD_OPENED',
        'PARTTIME_CHECK',
        'REMINDER',
        'FINAL_WARNING',
        'DEADLINE_PASSED',
        'BLOCK_OVERRIDDEN',
        'SCHEDULE_PUBLISHED',
        'SWAP_REQUESTED',
        'SWAP_RESULT',
        'CORRECTION_BOOKED',
      ],
    }).notNull().unique(),
    onderwerp: text('onderwerp').notNull(),
    body_md: text('body_md').notNull(), // Markdown with placeholders
  }
);

export const reminderSchedule = sqliteTable(
  'dienstrooster_reminder_schedule',
  {
    id: text('id').primaryKey().$defaultFn(() => crypto.randomUUID()),
    period_id: text('period_id').notNull().references(() => schedulePeriod.id),
    dagen_voor_deadline: integer('dagen_voor_deadline').notNull(),
    actief: integer('actief', { mode: 'boolean' }).default(true).notNull(),
  }
);

/**
 * One row per automatic reminder moment that has been dealt with, so a
 * moment is never sent twice (not across restarts either). Keyed on the
 * deadline it was computed from: moving the deadline starts a fresh set of
 * moments. OVERGESLAGEN = its moment went by without sending (server down
 * too long, or a more urgent moment was due at the same time).
 */
export const reminderRun = sqliteTable(
  'dienstrooster_reminder_run',
  {
    id: text('id').primaryKey().$defaultFn(() => crypto.randomUUID()),
    period_id: text('period_id').notNull().references(() => schedulePeriod.id),
    dagen_voor_deadline: integer('dagen_voor_deadline').notNull(),
    deadline: text('deadline').notNull(),
    moment: text('moment').notNull(), // ISO timestamp of the 09:00 it was due
    uitkomst: text('uitkomst', { enum: ['VERSTUURD', 'OVERGESLAGEN'] }).notNull(),
    aantal_niet_begonnen: integer('aantal_niet_begonnen').default(0).notNull(),
    aantal_bezig: integer('aantal_bezig').default(0).notNull(),
    aangemaakt_op: text('aangemaakt_op').notNull(),
  },
  (table) => ({
    runUniq: uniqueIndex('reminder_run_moment_uniq').on(table.period_id, table.dagen_voor_deadline, table.deadline),
  })
);

export const notificationLog = sqliteTable(
  'dienstrooster_notification_log',
  {
    id: text('id').primaryKey().$defaultFn(() => crypto.randomUUID()),
    person_id: text('person_id').notNull().references(() => person.id),
    period_id: text('period_id').references(() => schedulePeriod.id),
    type: text('type', {
      enum: [
        'PERIOD_OPENED',
        'PARTTIME_CHECK',
        'REMINDER',
        'FINAL_WARNING',
        'DEADLINE_PASSED',
        'BLOCK_OVERRIDDEN',
        'SCHEDULE_PUBLISHED',
        'SWAP_REQUESTED',
        'SWAP_RESULT',
        'CORRECTION_BOOKED',
      ],
    }).notNull(),
    opgesteld_op: text('opgesteld_op').notNull().$defaultFn(() => new Date().toISOString()),
    gemaild_op: text('gemaild_op'),
    geexporteerd_op: text('geexporteerd_op'),
    afgevinkt_op: text('afgevinkt_op'), // For override messages
    resultaat: text('resultaat'), // success, failed, pending
    foutmelding: text('foutmelding'),
  }
);

// ============================================================================
// AUDIT LOG
// ============================================================================

export const auditLog = sqliteTable(
  'dienstrooster_audit_log',
  {
    id: text('id').primaryKey().$defaultFn(() => crypto.randomUUID()),
    actor_id: text('actor_id').notNull().references(() => person.id),
    entiteit: text('entiteit').notNull(), // Table name
    entiteit_id: text('entiteit_id').notNull(), // Record ID
    // The full set of values every route actually inserts - broader than
    // the original 5-value CRUD-ish set (CREATE/UPDATE/DELETE/PUBLISH/
    // IMPORT still cover generic entity changes; GENERATE_ROSTER,
    // MANUAL_ASSIGN, CANCEL, REJECT, APPROVE are the more specific
    // actions several routes log instead of a generic CREATE/UPDATE).
    actie: text('actie', {
      enum: ['CREATE', 'UPDATE', 'DELETE', 'PUBLISH', 'IMPORT', 'GENERATE_ROSTER', 'MANUAL_ASSIGN', 'CANCEL', 'REJECT', 'APPROVE'],
    }).notNull(),
    oud_json: text('oud_json'), // Previous state
    nieuw_json: text('nieuw_json'), // New state
    tijdstip: text('tijdstip').notNull().$defaultFn(() => new Date().toISOString()),
  },
  (table) => ({
    actorIdx: index('audit_actor_idx').on(table.actor_id),
    entiteitIdx: index('audit_entiteit_idx').on(table.entiteit, table.entiteit_id),
  })
);

// ============================================================================
// PENDING UNDO
// ============================================================================

// One reversible action per scope, replaced (not accumulated) by the next
// one - a single "ongedaan maken" button, not a full undo stack. Deliberately
// its own table rather than reconstructed from dienstrooster_audit_log or
// dienstrooster_assignment_edit: a reassign is one undo unit but two rows in
// each of those (delete the old side, create the new side), and manual-assign
// never wrote to assignment_edit at all - parsing that back into "what
// exactly do I reverse" is fragile. Written explicitly by the route that
// just made the change, so it always says precisely what to undo.
//
// Row-per-scope (not per-action) is what makes this survive a reload or a
// different tab/session picking the page back up later: it's read from the
// database like anything else here, not kept in browser memory. It stops
// being available the moment ANYTHING else touches that same scope (the
// affected slot/membership no longer matches what this row expects) - see
// each undo-last route's own staleness check - so "ongedaan maken" can
// never silently clobber a change made after it, by this planner or another
// one, regardless of how long ago the row was written.
export const pendingUndo = sqliteTable(
  'dienstrooster_pending_undo',
  {
    id: text('id').primaryKey().$defaultFn(() => crypto.randomUUID()),
    // periodId for PERIOD_ASSIGNMENT, poolId for POOL_MEMBERSHIP - never
    // compared across scopes, so nothing requires the two id spaces to be
    // disjoint, but the scope column is still stored for clarity when
    // reading the table directly.
    scope: text('scope', { enum: ['PERIOD_ASSIGNMENT', 'POOL_MEMBERSHIP'] }).notNull(),
    scope_id: text('scope_id').notNull().unique(),
    action_type: text('action_type', {
      enum: ['ASSIGN', 'REASSIGN', 'REMOVE', 'MEMBERSHIP_DELETE'],
    }).notNull(),
    payload_json: text('payload_json').notNull(),
    // Dutch, human-readable - shown on the button itself, so a planner
    // knows exactly what "ongedaan maken" is about to do before clicking it.
    label: text('label').notNull(),
    // Where on the period page the change was made, so its "ongedaan
    // maken" button sits under that heading: ROOSTER (the roster itself),
    // VOORAF ("Rooster vooraf invullen") or HERVERDELING ("Voorstellen voor
    // herverdeling"). Checked at the route boundary.
    onderdeel: text('onderdeel').default('ROOSTER').notNull(),
    actor_id: text('actor_id').notNull().references(() => person.id),
    aangemaakt_op: text('aangemaakt_op').notNull().$defaultFn(() => new Date().toISOString()),
  },
  (table) => ({
    scopeCheck: check(
      'pending_undo_scope_check',
      sql`${table.scope} IN ('PERIOD_ASSIGNMENT', 'POOL_MEMBERSHIP')`
    ),
    actionTypeCheck: check(
      'pending_undo_action_type_check',
      sql`${table.action_type} IN ('ASSIGN', 'REASSIGN', 'REMOVE', 'MEMBERSHIP_DELETE')`
    ),
  })
);

// ============================================================================
// IMPORTS
// ============================================================================

export const importRun = sqliteTable(
  'dienstrooster_import_run',
  {
    id: text('id').primaryKey().$defaultFn(() => crypto.randomUUID()),
    soort: text('soort', {
      enum: ['BEGINSALDI', 'FEESTDAG_HISTORIE'],
    }).notNull(),
    bestandsnaam: text('bestandsnaam').notNull(),
    aantal_regels: integer('aantal_regels').notNull(),
    aantal_fouten: integer('aantal_fouten').notNull(),
    uitgevoerd_door: text('uitgevoerd_door').notNull().references(() => person.id),
    uitgevoerd_op: text('uitgevoerd_op').notNull().$defaultFn(() => new Date().toISOString()),
    resultaat_json: text('resultaat_json'), // { errors: [], imported: [], skipped: [] }
  }
);

// ============================================================================
// PREFERENCES & BLOCKING (PHASE 1)
// ============================================================================

export const availability = sqliteTable(
  'dienstrooster_availability',
  {
    id: text('id').primaryKey().$defaultFn(() => crypto.randomUUID()),
    person_id: text('person_id').notNull().references(() => person.id),
    slot_id: text('slot_id').notNull().references(() => shiftSlot.id),
    blocking_level: text('blocking_level', {
      enum: ['ABSOLUUT', 'LIEVER_NIET', 'VOORKEUR'],
    }), // null = neutral (default is NULL in SQLite)
    source: text('source', {
      enum: ['MANUAL', 'PARTTIME', 'ABSENCE'],
    }).notNull(), // How the blocking was created
    bron_pattern_id: text('bron_pattern_id').references(() => parttimePattern.id), // If source=PARTTIME
    bron_absence_id: text('bron_absence_id').references(() => absence.id), // If source=ABSENCE
    // A weekend block placed because this person ticked "Ik ben fellow"
    // for the period (lib/fellows.ts). Stored as source MANUAL - it is the
    // person's own choice, and the source CHECK predates fellows - with
    // this flag so unticking removes exactly these rows and nothing the
    // person marked themselves. Setting the day by hand clears it.
    fellow_blok: integer('fellow_blok', { mode: 'boolean' }).default(false).notNull(),
    aangemaakt_op: text('aangemaakt_op').notNull().$defaultFn(() => new Date().toISOString()),
  },
  (table) => ({
    uniq: uniqueIndex('availability_uniq').on(table.person_id, table.slot_id),
    // The unique one starts with the person: what a slot has marked on it was a scan (0.111.0).
    slotIdx: index('availability_slot_idx').on(table.slot_id),
  })
);

/**
 * Who is a fellow in a period: they support the AIOS on the voorwacht on
 * Saturdays, so their weekends are blocked and they don't count for the
 * weekend band (lib/fellows.ts, lib/rosterBands.ts). Per period only:
 * nothing carries over to the next one.
 */
/**
 * What an AIOS asks for the quarter besides the diensten they mark
 * (docs/aios-rooster.md, "Verzoeken van de AIOS", "Inwerken",
 * "Onderbreking"): the blocks of four, both weekend day shifts, the
 * inwerkperiode and a training interruption (dates within the quarter) and
 * a short general request. One row per AIOS per period.
 */
export const aiosWens = sqliteTable(
  'dienstrooster_aios_wens',
  {
    id: text('id').primaryKey().$defaultFn(() => crypto.randomUUID()),
    // Cascade: purging a period (lib/periodTrash.ts) takes these with it
    // without the achterwacht's code knowing about them.
    period_id: text('period_id').notNull().references(() => schedulePeriod.id, { onDelete: 'cascade' }),
    person_id: text('person_id').notNull().references(() => person.id, { onDelete: 'cascade' }),
    vier_avonden: integer('vier_avonden', { mode: 'boolean' }).default(false).notNull(),
    vier_nachten: integer('vier_nachten', { mode: 'boolean' }).default(false).notNull(),
    twee_dagdiensten: integer('twee_dagdiensten', { mode: 'boolean' }).default(false).notNull(),
    inwerken_van: text('inwerken_van'), // ISO date, both or neither
    inwerken_tot: text('inwerken_tot'),
    onderbreking_van: text('onderbreking_van'), // ISO date, both or neither
    onderbreking_tot: text('onderbreking_tot'),
    opmerking: text('opmerking'), // at most 120 characters
    gewijzigd_op: text('gewijzigd_op').notNull(),
  },
  (table) => ({
    uniq: uniqueIndex('aios_wens_uniq').on(table.period_id, table.person_id),
  })
);

/**
 * The AIOS's own state of an AIOS period (lib/aiosUitnodigen.ts), kept
 * apart from schedule_period's uitgenodigd_op and basis_url: those drive
 * the achterwacht's active period, "Link kwijt?" and automatic reminders,
 * which must never pick up an AIOS period. The AIOS code copies what it
 * needs instead of changing the achterwacht's (docs/development/diensten.md).
 */
export const aiosPeriode = sqliteTable('dienstrooster_aios_periode', {
  period_id: text('period_id')
    .primaryKey()
    .references(() => schedulePeriod.id, { onDelete: 'cascade' }),
  uitgenodigd_op: text('uitgenodigd_op'), // the AIOS's invitations went out (ISO timestamp)
  basis_url: text('basis_url'), // the address the links were issued under, for later mails
  // The AIOS's own automatic reminders (lib/aiosAutoHerinneringen.ts); schedule_period's
  // auto_herinneren stays 0 for an AIOS period, so the achterwacht's skip it.
  auto_herinneren: integer('auto_herinneren', { mode: 'boolean' }).default(true).notNull(),
  // How many AIOS on the night of New Year's Eve when 31 December is in the
  // quarter (D7, J5): two unless the planner says one; with two a second ND
  // slot without a block (lib/aiosFeestdagBlokken.ts).
  oudjaar_aantal: integer('oudjaar_aantal').default(2).notNull(),
  // The day of the voortgangstoets in this quarter (I6), or null. No AIOS has
  // the night before: a fellow does it, outside the app, and that night's ND
  // is not in the AIOS's roster (lib/aiosVoortgangstoets.ts).
  voortgangstoets: text('voortgangstoets'),
});

/**
 * The planner's choice per block with a feestdag in it (docs/aios-rooster.md,
 * "Blokken rond feestdagen"): opknippen = every day of it a single dienst
 * for the solver; otherwise whole. Kept with the period, so the next
 * generation has it filled in.
 */
export const aiosBlokkeuze = sqliteTable(
  'dienstrooster_aios_blokkeuze',
  {
    id: text('id').primaryKey().$defaultFn(() => crypto.randomUUID()),
    period_id: text('period_id').notNull().references(() => schedulePeriod.id, { onDelete: 'cascade' }),
    blok_id: text('blok_id').notNull().references(() => shiftBlock.id, { onDelete: 'cascade' }),
    opknippen: integer('opknippen', { mode: 'boolean' }).notNull(),
    gekozen_op: text('gekozen_op').notNull(),
  },
  (table) => ({
    uniq: uniqueIndex('aios_blokkeuze_uniq').on(table.period_id, table.blok_id),
  })
);

/**
 * The solver's fair share per AIOS of a quarter it made (aios-solver
 * per_aios: doel_punten, doel_feestdagdiensten and per soort), the years before included
 * (lib/aiosSaldo.ts): the next quarter's saldo is this minus what the AIOS
 * did, as the roster is then. Written with the roster, gone with it.
 */
export const aiosDoel = sqliteTable(
  'dienstrooster_aios_doel',
  {
    id: text('id').primaryKey().$defaultFn(() => crypto.randomUUID()),
    period_id: text('period_id').notNull().references(() => schedulePeriod.id, { onDelete: 'cascade' }),
    person_id: text('person_id').notNull().references(() => person.id, { onDelete: 'cascade' }),
    doel_punten: real('doel_punten').notNull(),
    doel_feestdagen: real('doel_feestdagen').notNull(),
    // The fair number of nights of this quarter, the saldo before included (0.107.0). NULL for a quarter made
    // before: its nights saldo is unknown and counts as none, or all its nights would read as too many.
    doel_nachten: real('doel_nachten'),
    // The same for the dagdiensten and the avonddiensten in the weekend (0.108.0); NULL for a quarter made before.
    doel_dagen: real('doel_dagen'),
    doel_weekendavonden: real('doel_weekendavonden'),
    // The avonddiensten in the week and the uitloopdiensten (0.903.0), for the fair range in Dienstdoende; these carry
    // no saldo. NULL for a quarter made before: it shows no range for them.
    doel_weekavonden: real('doel_weekavonden'),
    doel_uitloopdiensten: real('doel_uitloopdiensten'),
  },
  (table) => ({
    uniq: uniqueIndex('aios_doel_uniq').on(table.period_id, table.person_id),
  })
);

/**
 * What the last generation of an AIOS quarter told the planner: how many
 * diensten it filled, and which stayed empty and why (lib/aiosGenereren.ts).
 * Kept with the roster, so the planner still sees it after a refresh or
 * another login; written with the roster, gone with it.
 */
export const aiosGeneratie = sqliteTable('dienstrooster_aios_generatie', {
  period_id: text('period_id').primaryKey().references(() => schedulePeriod.id, { onDelete: 'cascade' }),
  gemaakt_op: text('gemaakt_op').notNull(),
  solver_status: text('solver_status').notNull(),
  gevuld: integer('gevuld').notNull(),
  tijd_seconden: real('tijd_seconden').notNull(),
  leeg_json: text('leeg_json').notNull(), // [{ dienst_id, datum, code, redenen }]
  // The ids of the blocks this roster was made with cut up (2.27.0, lib/aiosFeestdagBlokken.ts): a choice changed
  // since is for the next generation. NULL only for a row without it: then the choices as they are.
  opgeknipt_json: text('opgeknipt_json'),
});

/**
 * The deelnamefactor (the AIOS's fte) of each person as it was when the
 * period's roster was made (lib/deelnamefactor.ts, lib/aiosFteVast.ts). The
 * factor follows from the part-time days a person gives, which change from
 * one period to the next (1,0 now, 0,8 the next): what a made roster, its
 * publication check, the carry-over and the dienstpercentage count with is
 * what they counted with when it was made. Replaced by a new generation,
 * removed with the roster; cascades with the period and the person.
 */
export const periodFactor = sqliteTable(
  'dienstrooster_period_factor',
  {
    id: text('id').primaryKey().$defaultFn(() => crypto.randomUUID()),
    period_id: text('period_id').notNull().references(() => schedulePeriod.id, { onDelete: 'cascade' }),
    person_id: text('person_id').notNull().references(() => person.id, { onDelete: 'cascade' }),
    factor: real('factor').notNull(),
    // The achterwacht's only (2.29.0, lib/vastBereik.ts): the part of the period and the streefbereik per counter
    // the roster was made with. Null in a roster from before it, and at the AIOS (aios_doel holds theirs).
    dekking: real('dekking'),
    bereik_json: text('bereik_json'),
  },
  (table) => ({
    uniq: uniqueIndex('period_factor_uniq').on(table.period_id, table.person_id),
  })
);

/**
 * Why an AIOS marks a day geblokkeerd or liever niet, in their own words
 * and optional (lib/aiosReden.ts). Private: only the AIOS's planner sees it,
 * in the diensten of a roster being corrected by hand and in the
 * voorkeurenoverzicht; never in a swap request or to another AIOS.
 * One per AIOS and day; it counts only while that day has such a mark.
 */
export const aiosReden = sqliteTable(
  'dienstrooster_aios_reden',
  {
    id: text('id').primaryKey().$defaultFn(() => crypto.randomUUID()),
    period_id: text('period_id').notNull().references(() => schedulePeriod.id, { onDelete: 'cascade' }),
    person_id: text('person_id').notNull().references(() => person.id, { onDelete: 'cascade' }),
    datum: text('datum').notNull(), // YYYY-MM-DD
    tekst: text('tekst').notNull(),
    gewijzigd_op: text('gewijzigd_op').notNull(),
  },
  (table) => ({
    uniq: uniqueIndex('aios_reden_uniq').on(table.period_id, table.person_id, table.datum),
  })
);

/**
 * What an AIOS did before the app (docs/aios-rooster.md, "Eerlijkheid";
 * G9, O3, O4), read in from the old Excel per pool: the diensten per soort,
 * the feestdagdiensten among them, the fte and the months it covers. The
 * saldo of an AIOS's first quarter in the app comes from it
 * (lib/aiosSaldo.ts), measured against the average per fte x maanden of
 * everyone read in.
 */
export const aiosBeginstand = sqliteTable(
  'dienstrooster_aios_beginstand',
  {
    id: text('id').primaryKey().$defaultFn(() => crypto.randomUUID()),
    pool_id: text('pool_id').notNull().references(() => pool.id, { onDelete: 'cascade' }),
    person_id: text('person_id').notNull().references(() => person.id, { onDelete: 'cascade' }),
    nachten: integer('nachten').notNull(),
    avonden: integer('avonden').notNull(), // door de week, 0,6 punt
    avonden_weekend: integer('avonden_weekend').notNull(), // 1 punt
    dagdiensten: integer('dagdiensten').notNull(),
    uitloopdiensten: integer('uitloopdiensten').notNull(),
    feestdagdiensten: integer('feestdagdiensten').notNull(), // also counted in their soort
    fte: real('fte').notNull(),
    maanden: real('maanden').notNull(),
    ingelezen_op: text('ingelezen_op').notNull(),
  },
  (table) => ({
    uniq: uniqueIndex('aios_beginstand_uniq').on(table.pool_id, table.person_id),
  })
);

/**
 * A swap between two AIOS (docs/aios-rooster.md, "Ruilen"; lib/aiosRuilen.ts):
 * the requester's eenheid (a whole block or a single dienst) for the
 * colleague's, one of the same kind. Its own table: the achterwacht's
 * swap_request holds one dienst a side, and an AIOS swaps whole blocks.
 * The diensten as JSON arrays of slot ids, as they were when asked.
 */
export const aiosRuil = sqliteTable(
  'dienstrooster_aios_ruil',
  {
    id: text('id').primaryKey().$defaultFn(() => crypto.randomUUID()),
    period_id: text('period_id').notNull().references(() => schedulePeriod.id, { onDelete: 'cascade' }),
    aanvrager_id: text('aanvrager_id').notNull().references(() => person.id, { onDelete: 'cascade' }),
    respondent_id: text('respondent_id').notNull().references(() => person.id, { onDelete: 'cascade' }),
    aangeboden_json: text('aangeboden_json').notNull(),
    gevraagd_json: text('gevraagd_json').notNull(),
    // VERVALLEN is no longer written: what lapsed is INGETROKKEN (0.102.0).
    // The value stays allowed so a database from before still opens.
    status: text('status', { enum: ['IN_BEHANDELING', 'GOEDGEKEURD', 'AFGEWEZEN', 'INGETROKKEN', 'VERVALLEN'] }).notNull(),
    toelichting: text('toelichting'),
    reden_afwijzing: text('reden_afwijzing'),
    aangemaakt_op: text('aangemaakt_op').notNull(),
    beantwoord_op: text('beantwoord_op'),
    // When the colleague opened their requests on their own page ("gelezen" for the planner).
    gezien_op: text('gezien_op'),
    laatste_herinnering_op: text('laatste_herinnering_op'),
    laatste_herinnering_door: text('laatste_herinnering_door'),
  },
  (table) => ({
    periode: index('aios_ruil_periode_idx').on(table.period_id),
    statusCheck: check(
      'aios_ruil_status_check',
      sql`${table.status} IN ('IN_BEHANDELING', 'GOEDGEKEURD', 'AFGEWEZEN', 'INGETROKKEN', 'VERVALLEN')`
    ),
  })
);

export const periodFellow = sqliteTable(
  'dienstrooster_period_fellow',
  {
    id: text('id').primaryKey().$defaultFn(() => crypto.randomUUID()),
    period_id: text('period_id').notNull().references(() => schedulePeriod.id),
    person_id: text('person_id').notNull().references(() => person.id),
    aangemaakt_op: text('aangemaakt_op').notNull(),
  },
  (table) => ({
    uniq: uniqueIndex('period_fellow_uniq').on(table.period_id, table.person_id),
  })
);

export const submission = sqliteTable(
  'dienstrooster_submission',
  {
    id: text('id').primaryKey().$defaultFn(() => crypto.randomUUID()),
    person_id: text('person_id').notNull().references(() => person.id),
    schedule_period_id: text('schedule_period_id').notNull().references(() => schedulePeriod.id),
    status: text('status', {
      enum: ['NIET_BEGONNEN', 'BEZIG', 'BEVESTIGD'],
    }).notNull(),
    ingediend_op: text('ingediend_op'), // Timestamp when confirmed
    row_version: integer('row_version').default(1).notNull(), // Optimistic locking
    aangemaakt_op: text('aangemaakt_op').notNull().$defaultFn(() => new Date().toISOString()),
    // When the participant confirmed that the days their part-time
    // patterns and absences block are right (the "Deeltijd" step). Cleared
    // by every change to either (lib/submissionStatus.ts), so it always
    // covers what is there now. Handing in requires it.
    deeltijd_gecontroleerd_op: text('deeltijd_gecontroleerd_op'),
  },
  (table) => ({
    uniq: uniqueIndex('submission_uniq').on(table.person_id, table.schedule_period_id),
  })
);

export const assignment = sqliteTable(
  'dienstrooster_assignment',
  {
    id: text('id').primaryKey().$defaultFn(() => crypto.randomUUID()),
    schedule_version_id: text('schedule_version_id').notNull(), // Link to generated schedule version
    person_id: text('person_id').notNull().references(() => person.id),
    slot_id: text('slot_id').notNull().references(() => shiftSlot.id),
    bron: text('bron', {
      enum: ['SOLVER', 'MANUAL', 'OVERRIDE'],
    }).notNull(),
    row_version: integer('row_version').default(1).notNull(),
    aangemaakt_op: text('aangemaakt_op').notNull().$defaultFn(() => new Date().toISOString()),
  },
  (table) => ({
    uniq: uniqueIndex('assignment_uniq').on(table.schedule_version_id, table.slot_id),
    // The unique one starts with the period: who has a slot, and what a person has, were scans (0.111.0).
    slotIdx: index('assignment_slot_idx').on(table.slot_id),
    personIdx: index('assignment_person_idx').on(table.person_id),
  })
);

// ============================================================================
// PHASE 3: SWAPS, NOTIFICATIONS, ASSIGNMENT EDITS
// ============================================================================

export const swapRequest = sqliteTable(
  'dienstrooster_swap_request',
  {
    id: text('id').primaryKey().$defaultFn(() => crypto.randomUUID()),
    periode_id: text('periode_id').notNull().references(() => schedulePeriod.id),
    aanvrager_person_id: text('aanvrager_person_id').notNull().references(() => person.id),
    aangeboden_slot_id: text('aangeboden_slot_id').notNull().references(() => shiftSlot.id),
    gevraagde_slot_id: text('gevraagde_slot_id').notNull().references(() => shiftSlot.id),
    respondent_person_id: text('respondent_person_id').notNull().references(() => person.id),
    status: text('status', {
      enum: ['PENDING', 'GOEDGEKEURD', 'AFGEWEZEN', 'INGETROKKEN'],
    }).notNull().default('PENDING'),
    aangemaakt_op: text('aangemaakt_op').notNull().$defaultFn(() => new Date().toISOString()),
    beantwoord_op: text('beantwoord_op'), // When approved/rejected
    afgehandeld_door_person_id: text('afgehandeld_door_person_id').references(() => person.id),
    opmerkingen: text('opmerkingen'), // The requester's own note
    // Why the respondent declined - kept apart from opmerkingen, which a
    // rejection used to overwrite, losing the requester's note.
    reden_afwijzing: text('reden_afwijzing'),
    // The in-app notification sent to the respondent, so the planner's
    // overview can show whether it has been read. Null for requests made
    // before this column existed.
    melding_id: text('melding_id'),
    // The last reminder to the colleague, and who sent it: AUTOMATISCH,
    // AANVRAGER or PLANNER. Null: none yet (lib/ruilHerinnering.ts).
    laatste_herinnering_op: text('laatste_herinnering_op'),
    laatste_herinnering_door: text('laatste_herinnering_door'),
    row_version: integer('row_version').default(1).notNull(),
  },
  (table) => ({
    idx: index('swap_request_periode_idx').on(table.periode_id),
    idx2: index('swap_request_status_idx').on(table.status),
    statusCheck: check(
      'swap_request_status_check',
      sql`${table.status} IN ('PENDING', 'GOEDGEKEURD', 'AFGEWEZEN', 'INGETROKKEN')`
    ),
  })
);

export const notification = sqliteTable(
  'dienstrooster_notification',
  {
    id: text('id').primaryKey().$defaultFn(() => crypto.randomUUID()),
    person_id: text('person_id').notNull().references(() => person.id),
    periode_id: text('periode_id').references(() => schedulePeriod.id), // NULL for non-period notifications
    type: text('type', {
      enum: [
        'ROSTER_GEREED',
        'TOEWIJZING',
        'RUILVERZOEK',
        'RUIL_GOEDGEKEURD',
        'RUIL_AFGEWEZEN',
        'PUBLICATIE_BERICHT',
        'BLOCK_OVERRIDDEN',
      ],
    }).notNull(),
    onderwerp: text('onderwerp').notNull(),
    inhoud: text('inhoud').notNull(), // Markdown format
    gelezen: integer('gelezen', { mode: 'boolean' }).default(false).notNull(),
    gesloten_op: text('gesloten_op'), // When dismissed
    aangemaakt_op: text('aangemaakt_op').notNull().$defaultFn(() => new Date().toISOString()),
  },
  (table) => ({
    idx: index('notification_person_idx').on(table.person_id),
    idx2: index('notification_type_idx').on(table.type),
    typeCheck: check(
      'notification_type_check',
      sql`${table.type} IN ('ROSTER_GEREED', 'TOEWIJZING', 'RUILVERZOEK', 'RUIL_GOEDGEKEURD', 'RUIL_AFGEWEZEN', 'PUBLICATIE_BERICHT', 'BLOCK_OVERRIDDEN')`
    ),
  })
);

export const assignmentEdit = sqliteTable(
  'dienstrooster_assignment_edit',
  {
    id: text('id').primaryKey().$defaultFn(() => crypto.randomUUID()),
    // Deliberately NOT a foreign key to assignment.id. This table records
    // what was done to an assignment, including HANDMATIG_VERWIJDEREN -
    // and an audit record has to outlive the row it describes. With a hard
    // reference here the edit row blocked the very deletion it was
    // recording, so removing an assignment always failed with
    // SQLITE_CONSTRAINT_FOREIGNKEY. The id is still stored for tracing.
    toewijzing_id: text('toewijzing_id').notNull(),
    periode_id: text('periode_id').notNull().references(() => schedulePeriod.id),
    person_id: text('person_id').notNull().references(() => person.id), // Person being assigned
    slot_id: text('slot_id').notNull().references(() => shiftSlot.id),
    edit_type: text('edit_type', {
      enum: ['HANDMATIG_TOEWIJZEN', 'HANDMATIG_VERWIJDEREN', 'RUIL', 'OVERRIDE'],
    }).notNull(),
    oorspronkelijke_person_id: text('oorspronkelijke_person_id').references(() => person.id), // If swap
    reden: text('reden'), // Reason for edit
    bewerkt_door_person_id: text('bewerkt_door_person_id').notNull().references(() => person.id),
    row_version: integer('row_version').default(1).notNull(),
    aangemaakt_op: text('aangemaakt_op').notNull().$defaultFn(() => new Date().toISOString()),
  },
  (table) => ({
    idx: index('assignment_edit_periode_idx').on(table.periode_id),
    editTypeCheck: check(
      'assignment_edit_type_check',
      sql`${table.edit_type} IN ('HANDMATIG_TOEWIJZEN', 'HANDMATIG_VERWIJDEREN', 'RUIL', 'OVERRIDE')`
    ),
  })
);

/**
 * Settings changed from the app itself rather than the server's .env, for
 * an operator with little access to the server (lib/appSettings.ts).
 * Secrets are stored encrypted (lib/settingsCrypto.ts).
 */
export const appSetting = sqliteTable('dienstrooster_app_setting', {
  sleutel: text('sleutel').primaryKey(),
  waarde: text('waarde').notNull(),
  gewijzigd_op: text('gewijzigd_op').notNull(),
  gewijzigd_door: text('gewijzigd_door').references(() => person.id),
});

/**
 * Swap mails that could not go out (sending not set up, or the mail server
 * refused), kept to be sent later (lib/mailQueue.ts): every hour, and right
 * after new mail settings are saved. `melding_json` is the MeldingMail
 * (lib/meldingMail.ts) itself, so the mail - and its personal link - is
 * only built when it actually goes out. Dropped after 7 days, or earlier
 * once the swap it is about has moved on.
 */
export const aiosMailQueue = sqliteTable('dienstrooster_aios_mail_queue', {
  id: text('id').primaryKey().$defaultFn(() => crypto.randomUUID()),
  period_id: text('period_id').notNull().references(() => schedulePeriod.id),
  ruil_id: text('ruil_id'),
  soort: text('soort').notNull(),
  melding_json: text('melding_json').notNull(),
  pogingen: integer('pogingen').default(0).notNull(),
  laatste_poging_op: text('laatste_poging_op'),
  aangemaakt_op: text('aangemaakt_op').notNull(),
});

export const mailQueue = sqliteTable('dienstrooster_mail_queue', {
  id: text('id').primaryKey().$defaultFn(() => crypto.randomUUID()),
  period_id: text('period_id').notNull().references(() => schedulePeriod.id),
  swap_id: text('swap_id'),
  soort: text('soort').notNull(),
  melding_json: text('melding_json').notNull(),
  pogingen: integer('pogingen').default(0).notNull(),
  laatste_poging_op: text('laatste_poging_op'),
  aangemaakt_op: text('aangemaakt_op').notNull(),
});


/**
 * What the roosterbureau last got of a definitief roster, per dienst (2.12.0): who had it in the mail, or
 * nobody (person_id null). Written when the whole roster went out (Definitief maken, Naar het roosterbureau
 * sturen), when changes went out, and when a swap was passed on (RUIL_DOORGEVEN). The difference with the
 * roster now is what the roosterbureau does not have yet (lib/roosterbureauStand.ts, lib/aiosRoosterbureauStand.ts).
 * No rows for a period: the app does not know which version the roosterbureau has. The slot has no foreign key:
 * a slot that is gone is simply never asked for.
 */
/**
 * The vooraf-afspraken of a period (2.19.0): the diensten a planner filled in by hand before the roster was
 * generated, as they stood when it first was (lib/voorafAfspraken.ts). Removing the roster, going back to
 * open and generating again start from these: a dienst filled in after generation goes, a vooraf dienst
 * changed after generation comes back as it was agreed. The slot has no foreign key, as in
 * roosterbureau_stand: a slot that is gone is never asked for.
 */
export const vooraf = sqliteTable(
  'dienstrooster_vooraf',
  {
    period_id: text('period_id').notNull().references(() => schedulePeriod.id),
    slot_id: text('slot_id').notNull(),
    person_id: text('person_id').notNull().references(() => person.id),
    bron: text('bron', { enum: ['MANUAL', 'OVERRIDE'] }).notNull(),
    vastgelegd_op: text('vastgelegd_op').notNull(),
  },
  (table) => ({
    uniq: uniqueIndex('vooraf_uniq').on(table.period_id, table.slot_id),
  })
);

/**
 * What happened to a dienst of a definitief roster that changed hands without a swap (2.30.0,
 * docs/overname-plan.md, lib/overname.ts): one row per step, in order. Which agreements count follows from
 * the steps. delta_van and delta_naar are the agreed saldo (delta < 0 = fewer shifts later).
 */
export const overname = sqliteTable(
  'dienstrooster_overname',
  {
    id: text('id').primaryKey().$defaultFn(() => crypto.randomUUID()),
    period_id: text('period_id').notNull().references(() => schedulePeriod.id),
    slot_id: text('slot_id').notNull().references(() => shiftSlot.id),
    volgnummer: integer('volgnummer').notNull(),
    van_person_id: text('van_person_id').notNull().references(() => person.id),
    // Null when the dienst became empty (LEEG).
    naar_person_id: text('naar_person_id').references(() => person.id),
    soort: text('soort', { enum: ['OVERLEG', 'OVERMACHT', 'ONDERLING', 'GEWOON', 'TERUG', 'LEEG'] }).notNull(),
    delta_van: integer('delta_van').notNull().default(0),
    delta_naar: integer('delta_naar').notNull().default(0),
    // The later period whose roster was made with it: from then on the choice is fixed.
    verrekend_in_periode_id: text('verrekend_in_periode_id').references(() => schedulePeriod.id),
    aangemaakt_door: text('aangemaakt_door').notNull().references(() => person.id),
    aangemaakt_op: text('aangemaakt_op').notNull(),
  },
  (table) => ({
    uniq: uniqueIndex('overname_uniq').on(table.slot_id, table.volgnummer),
    periodIdx: index('overname_period_idx').on(table.period_id),
  })
);

/**
 * A mailing that went to the flow and what the flow reported back about it (2.31.0, lib/verzending.ts and
 * lib/aiosVerzending.ts). Only the hash of the code in its link is kept. uitslag_json: per codenaam 1 sent,
 * 0 failed, 2 no usable address. controles: how often the app looked for the report in the Gmail mailbox.
 */
export const verzending = sqliteTable(
  'dienstrooster_verzending',
  {
    id: text('id').primaryKey().$defaultFn(() => crypto.randomUUID()),
    period_id: text('period_id').notNull().references(() => schedulePeriod.id, { onDelete: 'cascade' }),
    dienst: text('dienst', { enum: ['ACHTERWACHT', 'AIOS'] }).notNull(),
    code_hash: text('code_hash').notNull(),
    soort: text('soort').notNull(),
    automatisch: integer('automatisch').notNull(),
    codenamen_json: text('codenamen_json').notNull(),
    verstuurd_op: text('verstuurd_op').notNull(),
    gemeld_op: text('gemeld_op'),
    uitslag_json: text('uitslag_json'),
    afgehandeld_op: text('afgehandeld_op'),
    controles: integer('controles').notNull().default(0),
    laatste_controle_op: text('laatste_controle_op'),
    gewaarschuwd_op: text('gewaarschuwd_op'),
    // 2.32.0: this mailing holds new personal links of this kind; the links up to this rowid lapse per person
    // once the flow says that person was mailed. Null: no links in it (or the AIOS, whose links never lapse).
    link_soort: text('link_soort', { enum: ['ROOSTER', 'RUIL'] }),
    link_grens: integer('link_grens'),
    // 2.99.0: what the flow said went wrong before anything was sent (lib/terugmeldPostvak.ts stroomFout), in Dutch.
    fout: text('fout'),
    // 2.100.0: the encrypted attachment, kept only until the flow confirmed or a day went by, so the app can send it
    // again after the script failed; and how often it did.
    opnieuw_json: text('opnieuw_json'),
    pogingen: integer('pogingen').notNull().default(0),
  },
  (table) => ({
    codeUniq: uniqueIndex('verzending_code_uniq').on(table.code_hash),
    periodIdx: index('verzending_period_idx').on(table.period_id),
  })
);

export const roosterbureauStand = sqliteTable(
  'dienstrooster_roosterbureau_stand',
  {
    period_id: text('period_id').notNull().references(() => schedulePeriod.id),
    slot_id: text('slot_id').notNull(),
    person_id: text('person_id'),
    verstuurd_op: text('verstuurd_op').notNull(),
  },
  (table) => ({
    uniq: uniqueIndex('roosterbureau_stand_uniq').on(table.period_id, table.slot_id),
  })
);
