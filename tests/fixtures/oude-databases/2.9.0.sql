CREATE TABLE dienstrooster_absence (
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
CREATE TABLE dienstrooster_aios_beginstand (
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
CREATE TABLE dienstrooster_aios_blokkeuze (
      id TEXT PRIMARY KEY NOT NULL,
      period_id TEXT NOT NULL REFERENCES dienstrooster_schedule_period(id) ON DELETE CASCADE,
      blok_id TEXT NOT NULL REFERENCES dienstrooster_shift_block(id) ON DELETE CASCADE,
      opknippen INTEGER NOT NULL,
      gekozen_op TEXT NOT NULL
    );
CREATE TABLE dienstrooster_aios_doel (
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
CREATE TABLE dienstrooster_aios_generatie (
      period_id TEXT PRIMARY KEY NOT NULL REFERENCES dienstrooster_schedule_period(id) ON DELETE CASCADE,
      gemaakt_op TEXT NOT NULL,
      solver_status TEXT NOT NULL,
      gevuld INTEGER NOT NULL,
      tijd_seconden REAL NOT NULL,
      leeg_json TEXT NOT NULL
    );
CREATE TABLE dienstrooster_aios_mail_queue (
      id TEXT PRIMARY KEY NOT NULL,
      period_id TEXT NOT NULL REFERENCES dienstrooster_schedule_period(id),
      ruil_id TEXT,
      soort TEXT NOT NULL,
      melding_json TEXT NOT NULL,
      pogingen INTEGER NOT NULL DEFAULT 0,
      laatste_poging_op TEXT,
      aangemaakt_op TEXT NOT NULL
    );
CREATE TABLE dienstrooster_aios_periode (
      period_id TEXT PRIMARY KEY NOT NULL REFERENCES dienstrooster_schedule_period(id) ON DELETE CASCADE,
      uitgenodigd_op TEXT,
      basis_url TEXT,
      auto_herinneren INTEGER NOT NULL DEFAULT 1,
      oudjaar_aantal INTEGER NOT NULL DEFAULT 2,
      voortgangstoets TEXT
    );
CREATE TABLE dienstrooster_aios_reden (
      id TEXT PRIMARY KEY NOT NULL,
      period_id TEXT NOT NULL REFERENCES dienstrooster_schedule_period(id) ON DELETE CASCADE,
      person_id TEXT NOT NULL REFERENCES dienstrooster_person(id) ON DELETE CASCADE,
      datum TEXT NOT NULL,
      tekst TEXT NOT NULL,
      gewijzigd_op TEXT NOT NULL
    );
CREATE TABLE dienstrooster_aios_ruil (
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
CREATE TABLE dienstrooster_aios_wens (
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
CREATE TABLE dienstrooster_app_setting (
      sleutel TEXT PRIMARY KEY NOT NULL,
      waarde TEXT NOT NULL,
      gewijzigd_op TEXT NOT NULL,
      gewijzigd_door TEXT REFERENCES dienstrooster_person(id)
    );
CREATE TABLE dienstrooster_assignment (
      id TEXT PRIMARY KEY NOT NULL,
      schedule_version_id TEXT NOT NULL,
      person_id TEXT NOT NULL REFERENCES dienstrooster_person(id),
      slot_id TEXT NOT NULL REFERENCES dienstrooster_shift_slot(id),
      bron TEXT NOT NULL CHECK(bron IN ('SOLVER', 'MANUAL', 'OVERRIDE')),
      row_version INTEGER NOT NULL DEFAULT 1,
      aangemaakt_op TEXT NOT NULL
    );
CREATE TABLE dienstrooster_assignment_edit (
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
CREATE TABLE dienstrooster_audit_log (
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
CREATE TABLE dienstrooster_availability (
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
CREATE TABLE dienstrooster_holiday_history (
      id TEXT PRIMARY KEY NOT NULL,
      person_id TEXT NOT NULL REFERENCES dienstrooster_person(id),
      feestdag_groep TEXT NOT NULL
        CHECK(feestdag_groep IN ('NIEUWJAAR', 'PASEN', 'KONINGSDAG', 'BEVRIJDINGSDAG', 'HEMELVAART', 'PINKSTEREN', 'KERST')),
      jaar INTEGER NOT NULL,
      bron TEXT NOT NULL
        CHECK(bron IN ('SYSTEEM', 'IMPORT', 'HANDMATIG'))
    );
CREATE TABLE dienstrooster_import_run (
      id TEXT PRIMARY KEY NOT NULL,
      soort TEXT NOT NULL CHECK(soort IN ('BEGINSALDI', 'FEESTDAG_HISTORIE')),
      bestandsnaam TEXT NOT NULL,
      aantal_regels INTEGER NOT NULL,
      aantal_fouten INTEGER NOT NULL,
      uitgevoerd_door TEXT NOT NULL REFERENCES dienstrooster_person(id),
      uitgevoerd_op TEXT NOT NULL,
      resultaat_json TEXT
    );
CREATE TABLE dienstrooster_ledger_entry (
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
      aangemaakt_op TEXT NOT NULL
    );
CREATE TABLE dienstrooster_mail_queue (
      id TEXT PRIMARY KEY NOT NULL,
      period_id TEXT NOT NULL REFERENCES dienstrooster_schedule_period(id),
      swap_id TEXT,
      soort TEXT NOT NULL,
      melding_json TEXT NOT NULL,
      pogingen INTEGER NOT NULL DEFAULT 0,
      laatste_poging_op TEXT,
      aangemaakt_op TEXT NOT NULL
    );
CREATE TABLE dienstrooster_notification (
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
CREATE TABLE dienstrooster_notification_log (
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
CREATE TABLE dienstrooster_notification_template (
      id TEXT PRIMARY KEY NOT NULL,
      sleutel TEXT NOT NULL UNIQUE CHECK(sleutel IN (
        'PERIOD_OPENED', 'PARTTIME_CHECK', 'REMINDER', 'FINAL_WARNING',
        'DEADLINE_PASSED', 'BLOCK_OVERRIDDEN', 'SCHEDULE_PUBLISHED',
        'SWAP_REQUESTED', 'SWAP_RESULT', 'CORRECTION_BOOKED'
      )),
      onderwerp TEXT NOT NULL,
      body_md TEXT NOT NULL
    );
CREATE TABLE dienstrooster_parttime_pattern (
      id TEXT PRIMARY KEY NOT NULL,
      person_id TEXT NOT NULL REFERENCES dienstrooster_person(id),
      weekdag TEXT NOT NULL CHECK(weekdag IN ('MA', 'DI', 'WO', 'DO', 'VR', 'ZA', 'ZO')),
      frequentie TEXT NOT NULL CHECK(frequentie IN ('ELKE_WEEK', 'EVEN_WEKEN', 'ONEVEN_WEKEN')),
      geldig_vanaf TEXT NOT NULL,
      geldig_tot TEXT NOT NULL,
      aangemaakt_door TEXT NOT NULL REFERENCES dienstrooster_person(id),
      aangemaakt_op TEXT NOT NULL
    );
CREATE TABLE dienstrooster_pending_undo (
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
CREATE TABLE dienstrooster_period_excluded_day (
      id TEXT PRIMARY KEY NOT NULL,
      period_id TEXT NOT NULL REFERENCES dienstrooster_schedule_period(id),
      datum TEXT NOT NULL,
      reden TEXT NOT NULL,
      bron_period_id TEXT REFERENCES dienstrooster_schedule_period(id)
    );
CREATE TABLE dienstrooster_period_factor (
      id TEXT PRIMARY KEY NOT NULL,
      period_id TEXT NOT NULL REFERENCES dienstrooster_schedule_period(id) ON DELETE CASCADE,
      person_id TEXT NOT NULL REFERENCES dienstrooster_person(id) ON DELETE CASCADE,
      factor REAL NOT NULL
    );
CREATE TABLE dienstrooster_period_fellow (
      id TEXT PRIMARY KEY NOT NULL,
      period_id TEXT NOT NULL REFERENCES dienstrooster_schedule_period(id),
      person_id TEXT NOT NULL REFERENCES dienstrooster_person(id),
      aangemaakt_op TEXT NOT NULL
    );
CREATE TABLE dienstrooster_person (
      id TEXT PRIMARY KEY NOT NULL,
      codenaam TEXT NOT NULL UNIQUE,
      rol TEXT NOT NULL CHECK(rol IN ('ADMIN', 'PLANNER', 'DEELNEMER')),
      actief INTEGER NOT NULL DEFAULT 1,
      wachtwoord_hash TEXT,
      totp_secret TEXT,
      sessie_versie INTEGER NOT NULL DEFAULT 1,
      aangemaakt_op TEXT NOT NULL,
      wachtwoord_moet_wijzigen INTEGER NOT NULL DEFAULT 0,
      dienst_type TEXT
    );
CREATE TABLE dienstrooster_person_access_link (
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
CREATE TABLE dienstrooster_pool (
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
CREATE TABLE dienstrooster_pool_membership (
      id TEXT PRIMARY KEY NOT NULL,
      person_id TEXT NOT NULL REFERENCES dienstrooster_person(id),
      pool_id TEXT NOT NULL REFERENCES dienstrooster_pool(id),
      deelnamefactor REAL NOT NULL DEFAULT 1.0,
      geldig_vanaf TEXT NOT NULL,
      geldig_tot TEXT NOT NULL
    );
CREATE TABLE dienstrooster_prior_assignment (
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
CREATE TABLE dienstrooster_reminder_run (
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
CREATE TABLE dienstrooster_reminder_schedule (
      id TEXT PRIMARY KEY NOT NULL,
      period_id TEXT NOT NULL REFERENCES dienstrooster_schedule_period(id),
      dagen_voor_deadline INTEGER NOT NULL,
      actief INTEGER NOT NULL DEFAULT 1
    );
CREATE TABLE dienstrooster_ruleset (
      id TEXT PRIMARY KEY NOT NULL,
      naam TEXT NOT NULL,
      config_json TEXT NOT NULL,
      versie INTEGER NOT NULL DEFAULT 1,
      aangemaakt_op TEXT NOT NULL
    );
CREATE TABLE dienstrooster_schedule_period (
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
      deadline_herinnering_op TEXT
    );
CREATE TABLE dienstrooster_shift_block (
      id TEXT PRIMARY KEY NOT NULL,
      period_id TEXT NOT NULL REFERENCES dienstrooster_schedule_period(id),
      soort TEXT NOT NULL CHECK(soort IN ('AVOND', 'NACHT')),
      vorm TEXT NOT NULL CHECK(vorm IN ('ZO_DI', 'WO_VR', 'ZA', 'LOS')),
      start_datum TEXT NOT NULL,
      eind_datum TEXT NOT NULL
    );
CREATE TABLE dienstrooster_shift_slot (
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
CREATE TABLE dienstrooster_shift_type (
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
CREATE TABLE dienstrooster_submission (
      id TEXT PRIMARY KEY NOT NULL,
      person_id TEXT NOT NULL REFERENCES dienstrooster_person(id),
      schedule_period_id TEXT NOT NULL REFERENCES dienstrooster_schedule_period(id),
      status TEXT NOT NULL CHECK(status IN ('NIET_BEGONNEN', 'BEZIG', 'BEVESTIGD')),
      ingediend_op TEXT,
      row_version INTEGER NOT NULL DEFAULT 1,
      aangemaakt_op TEXT NOT NULL,
      deeltijd_gecontroleerd_op TEXT
    );
CREATE TABLE dienstrooster_swap_request (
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
    , laatste_herinnering_op TEXT, laatste_herinnering_door TEXT);
INSERT INTO "dienstrooster_absence" ("id", "person_id", "van_datum", "tot_datum", "soort", "notitie", "aangemaakt_door", "aangemaakt_op") VALUES ('26e8e69a-f439-4547-a718-853aac39b6eb', '687177cf-8ceb-4dd5-ae63-425046e5a327', '2027-03-06', '2027-03-11', 'VAKANTIE', NULL, '687177cf-8ceb-4dd5-ae63-425046e5a327', '2026-12-02T07:14:01.817Z');
INSERT INTO "dienstrooster_absence" ("id", "person_id", "van_datum", "tot_datum", "soort", "notitie", "aangemaakt_door", "aangemaakt_op") VALUES ('534266e1-3b47-45cf-a953-3f8bb20b600b', '9b7e6a90-5695-47e7-82da-40ac0ebe5b00', '2027-04-05', '2027-04-08', 'VAKANTIE', NULL, '9b7e6a90-5695-47e7-82da-40ac0ebe5b00', '2026-12-02T07:14:01.817Z');
INSERT INTO "dienstrooster_absence" ("id", "person_id", "van_datum", "tot_datum", "soort", "notitie", "aangemaakt_door", "aangemaakt_op") VALUES ('6ce17984-4587-4a62-843e-6ee11c623f3a', 'daec69bd-9d48-47bb-aea9-e16474ea4e62', '2027-04-12', '2027-04-20', 'VAKANTIE', NULL, 'daec69bd-9d48-47bb-aea9-e16474ea4e62', '2026-12-02T07:14:01.817Z');
INSERT INTO "dienstrooster_absence" ("id", "person_id", "van_datum", "tot_datum", "soort", "notitie", "aangemaakt_door", "aangemaakt_op") VALUES ('6dfd5491-dc62-4639-9e22-bb918f96952e', '197f51d4-b4ff-4711-a94f-34ee3c37aef3', '2027-04-16', '2027-04-21', 'VAKANTIE', NULL, '197f51d4-b4ff-4711-a94f-34ee3c37aef3', '2026-12-02T07:14:01.817Z');
INSERT INTO "dienstrooster_absence" ("id", "person_id", "van_datum", "tot_datum", "soort", "notitie", "aangemaakt_door", "aangemaakt_op") VALUES ('8000be04-7639-4b0d-9c0e-c4ca8ac8c859', 'c645667b-9ace-4784-88aa-bdebbe7a45d1', '2027-03-13', '2027-03-20', 'VAKANTIE', NULL, 'c645667b-9ace-4784-88aa-bdebbe7a45d1', '2026-12-02T07:14:01.817Z');
INSERT INTO "dienstrooster_absence" ("id", "person_id", "van_datum", "tot_datum", "soort", "notitie", "aangemaakt_door", "aangemaakt_op") VALUES ('b4225e88-86c2-4529-8025-063392ce463f', '2c51fdc5-5652-492e-bf09-2dde05b3716c', '2027-03-09', '2027-03-18', 'VAKANTIE', NULL, '2c51fdc5-5652-492e-bf09-2dde05b3716c', '2026-12-02T07:14:01.817Z');
INSERT INTO "dienstrooster_absence" ("id", "person_id", "van_datum", "tot_datum", "soort", "notitie", "aangemaakt_door", "aangemaakt_op") VALUES ('bc27871d-0e50-4502-9f82-919be5b776e7', '43d5c262-936e-4615-9427-a419d0ad6c74', '2027-04-01', '2027-04-08', 'VAKANTIE', NULL, '43d5c262-936e-4615-9427-a419d0ad6c74', '2026-12-02T07:14:01.817Z');
INSERT INTO "dienstrooster_absence" ("id", "person_id", "van_datum", "tot_datum", "soort", "notitie", "aangemaakt_door", "aangemaakt_op") VALUES ('c5446ec0-34dd-429f-a3fc-93e76a387535', 'b3d863ad-e584-4522-b8f0-cae707ce1fd1', '2027-04-23', '2027-04-28', 'VAKANTIE', NULL, 'b3d863ad-e584-4522-b8f0-cae707ce1fd1', '2026-12-02T07:14:01.817Z');
INSERT INTO "dienstrooster_absence" ("id", "person_id", "van_datum", "tot_datum", "soort", "notitie", "aangemaakt_door", "aangemaakt_op") VALUES ('dac393ac-466e-4032-a7d0-03a116ade859', 'b85e3957-0c55-4bd6-83ed-5a696d06d92a', '2027-02-28', '2027-03-08', 'VAKANTIE', NULL, 'b85e3957-0c55-4bd6-83ed-5a696d06d92a', '2026-12-02T07:14:01.817Z');
INSERT INTO "dienstrooster_absence" ("id", "person_id", "van_datum", "tot_datum", "soort", "notitie", "aangemaakt_door", "aangemaakt_op") VALUES ('e75b9bba-da82-4749-8ebe-8366c09158e1', '236fd7f4-d3b4-44b6-93aa-815f5f061cb9', '2027-03-17', '2027-03-26', 'VAKANTIE', NULL, '236fd7f4-d3b4-44b6-93aa-815f5f061cb9', '2026-12-02T07:14:01.817Z');
INSERT INTO "dienstrooster_availability" ("id", "person_id", "slot_id", "blocking_level", "source", "bron_pattern_id", "bron_absence_id", "fellow_blok", "aangemaakt_op") VALUES ('05ab5330-04f6-459d-a773-d979fcbc649a', '27ce14c9-9059-4bde-aeb9-e4c9293e99d6', '5e9a0be9-1361-42d0-a152-54f013592e21', 'ABSOLUUT', 'MANUAL', NULL, NULL, 0, '2026-12-02T07:14:01.817Z');
INSERT INTO "dienstrooster_availability" ("id", "person_id", "slot_id", "blocking_level", "source", "bron_pattern_id", "bron_absence_id", "fellow_blok", "aangemaakt_op") VALUES ('05c69687-f67b-46b9-b3f6-a62cbcee4c54', '43d5c262-936e-4615-9427-a419d0ad6c74', '2dbd86d6-47a3-4c5b-9a31-f2a62878fe00', 'ABSOLUUT', 'MANUAL', NULL, NULL, 0, '2026-12-02T07:14:01.817Z');
INSERT INTO "dienstrooster_availability" ("id", "person_id", "slot_id", "blocking_level", "source", "bron_pattern_id", "bron_absence_id", "fellow_blok", "aangemaakt_op") VALUES ('05db1ef2-728e-4205-bcd4-c9b2fb338727', 'ea8a14ec-4faa-4f24-ab43-d8c303ec76c8', '2dbd86d6-47a3-4c5b-9a31-f2a62878fe00', 'ABSOLUUT', 'MANUAL', NULL, NULL, 0, '2026-12-02T07:14:01.817Z');
INSERT INTO "dienstrooster_availability" ("id", "person_id", "slot_id", "blocking_level", "source", "bron_pattern_id", "bron_absence_id", "fellow_blok", "aangemaakt_op") VALUES ('068239b0-1077-4dd1-9437-0c55ccb3ba32', 'c645667b-9ace-4784-88aa-bdebbe7a45d1', '5e9a0be9-1361-42d0-a152-54f013592e21', 'ABSOLUUT', 'MANUAL', NULL, NULL, 0, '2026-12-02T07:14:01.817Z');
INSERT INTO "dienstrooster_availability" ("id", "person_id", "slot_id", "blocking_level", "source", "bron_pattern_id", "bron_absence_id", "fellow_blok", "aangemaakt_op") VALUES ('0a4caee8-b175-480b-a792-be84328d62b9', '43d5c262-936e-4615-9427-a419d0ad6c74', '89754c79-de62-46f8-bdb1-da096bd29487', 'ABSOLUUT', 'MANUAL', NULL, NULL, 0, '2026-12-02T07:14:01.817Z');
INSERT INTO "dienstrooster_availability" ("id", "person_id", "slot_id", "blocking_level", "source", "bron_pattern_id", "bron_absence_id", "fellow_blok", "aangemaakt_op") VALUES ('122244c9-814e-4638-a28d-a5dde0df01de', '43d5c262-936e-4615-9427-a419d0ad6c74', 'b58c84f0-131f-44ca-bb4e-6ffed802601b', 'ABSOLUUT', 'MANUAL', NULL, NULL, 0, '2026-12-02T07:14:01.817Z');
INSERT INTO "dienstrooster_availability" ("id", "person_id", "slot_id", "blocking_level", "source", "bron_pattern_id", "bron_absence_id", "fellow_blok", "aangemaakt_op") VALUES ('1284cf78-8db4-4203-83b0-ea179763d5e9', 'ea8a14ec-4faa-4f24-ab43-d8c303ec76c8', '56713ea2-754c-40ce-92d1-adffc10f2b11', 'ABSOLUUT', 'MANUAL', NULL, NULL, 0, '2026-12-02T07:14:01.817Z');
INSERT INTO "dienstrooster_availability" ("id", "person_id", "slot_id", "blocking_level", "source", "bron_pattern_id", "bron_absence_id", "fellow_blok", "aangemaakt_op") VALUES ('1a0f8d8c-c9de-4b65-9353-7eb52ddc57b1', '197f51d4-b4ff-4711-a94f-34ee3c37aef3', '2dbd86d6-47a3-4c5b-9a31-f2a62878fe00', 'ABSOLUUT', 'MANUAL', NULL, NULL, 0, '2026-12-02T07:14:01.817Z');
INSERT INTO "dienstrooster_availability" ("id", "person_id", "slot_id", "blocking_level", "source", "bron_pattern_id", "bron_absence_id", "fellow_blok", "aangemaakt_op") VALUES ('1bcedd04-9292-4a15-822b-ee46bb3a2b95', '4d45f284-d117-432c-9d54-278ac2854ce8', '5e9a0be9-1361-42d0-a152-54f013592e21', 'ABSOLUUT', 'MANUAL', NULL, NULL, 0, '2026-12-02T07:14:01.817Z');
INSERT INTO "dienstrooster_availability" ("id", "person_id", "slot_id", "blocking_level", "source", "bron_pattern_id", "bron_absence_id", "fellow_blok", "aangemaakt_op") VALUES ('23915495-b8b2-4a8f-9a81-b2d413ef2aef', '43d5c262-936e-4615-9427-a419d0ad6c74', '67ba905e-55b2-4a43-a966-329c2f8c2c4d', 'ABSOLUUT', 'MANUAL', NULL, NULL, 0, '2026-12-02T07:14:01.817Z');
INSERT INTO "dienstrooster_availability" ("id", "person_id", "slot_id", "blocking_level", "source", "bron_pattern_id", "bron_absence_id", "fellow_blok", "aangemaakt_op") VALUES ('23b32cdf-6938-4b35-bade-ae730efca119', 'e9350a2a-6eec-4ced-9d1b-745e83d5337a', '2dbd86d6-47a3-4c5b-9a31-f2a62878fe00', 'ABSOLUUT', 'MANUAL', NULL, NULL, 0, '2026-12-02T07:14:01.817Z');
INSERT INTO "dienstrooster_availability" ("id", "person_id", "slot_id", "blocking_level", "source", "bron_pattern_id", "bron_absence_id", "fellow_blok", "aangemaakt_op") VALUES ('295830cb-89c2-4356-8c2a-ecb42c8cdc3b', 'bb257c00-6192-49df-a42b-2e025ba04408', '5e9a0be9-1361-42d0-a152-54f013592e21', 'LIEVER_NIET', 'MANUAL', NULL, NULL, 0, '2026-12-02T07:14:01.817Z');
INSERT INTO "dienstrooster_availability" ("id", "person_id", "slot_id", "blocking_level", "source", "bron_pattern_id", "bron_absence_id", "fellow_blok", "aangemaakt_op") VALUES ('2cd1b4d6-8bf5-4165-a73e-e6b4569ef4ee', 'f0a70f1d-8a5d-4844-973b-b3bccc831232', '2dbd86d6-47a3-4c5b-9a31-f2a62878fe00', 'ABSOLUUT', 'MANUAL', NULL, NULL, 0, '2026-12-02T07:14:01.817Z');
INSERT INTO "dienstrooster_availability" ("id", "person_id", "slot_id", "blocking_level", "source", "bron_pattern_id", "bron_absence_id", "fellow_blok", "aangemaakt_op") VALUES ('2ddac7e4-113d-4716-b141-35fd4e941786', '687177cf-8ceb-4dd5-ae63-425046e5a327', '56713ea2-754c-40ce-92d1-adffc10f2b11', 'ABSOLUUT', 'MANUAL', NULL, NULL, 0, '2026-12-02T07:14:01.817Z');
INSERT INTO "dienstrooster_availability" ("id", "person_id", "slot_id", "blocking_level", "source", "bron_pattern_id", "bron_absence_id", "fellow_blok", "aangemaakt_op") VALUES ('38233887-ee96-49f1-8e94-b8992b9bab08', '236fd7f4-d3b4-44b6-93aa-815f5f061cb9', '17c21353-50c6-40cf-b1af-b3c011ccf471', 'LIEVER_NIET', 'MANUAL', NULL, NULL, 0, '2026-12-02T07:14:01.817Z');
INSERT INTO "dienstrooster_availability" ("id", "person_id", "slot_id", "blocking_level", "source", "bron_pattern_id", "bron_absence_id", "fellow_blok", "aangemaakt_op") VALUES ('3fc88052-e277-46af-8bcc-a9791bd0c214', '43d5c262-936e-4615-9427-a419d0ad6c74', '77ed46dc-15fe-4171-8024-a6d1f6ba99d4', 'ABSOLUUT', 'MANUAL', NULL, NULL, 0, '2026-12-02T07:14:01.817Z');
INSERT INTO "dienstrooster_availability" ("id", "person_id", "slot_id", "blocking_level", "source", "bron_pattern_id", "bron_absence_id", "fellow_blok", "aangemaakt_op") VALUES ('4b35aa6c-feaa-458f-bdb6-3b5abd935140', '4d45f284-d117-432c-9d54-278ac2854ce8', '681e5e96-9730-4ada-8f5e-b82b79acb493', 'ABSOLUUT', 'MANUAL', NULL, NULL, 0, '2026-12-02T07:14:01.817Z');
INSERT INTO "dienstrooster_availability" ("id", "person_id", "slot_id", "blocking_level", "source", "bron_pattern_id", "bron_absence_id", "fellow_blok", "aangemaakt_op") VALUES ('4bbe5191-586c-4f30-951c-5aef20c15c4c', '43d5c262-936e-4615-9427-a419d0ad6c74', '17c21353-50c6-40cf-b1af-b3c011ccf471', 'ABSOLUUT', 'MANUAL', NULL, NULL, 0, '2026-12-02T07:14:01.817Z');
INSERT INTO "dienstrooster_availability" ("id", "person_id", "slot_id", "blocking_level", "source", "bron_pattern_id", "bron_absence_id", "fellow_blok", "aangemaakt_op") VALUES ('4bcc8da3-29fe-4bb6-acbe-6aaaf85a0ab9', '033d935b-58e1-448f-9009-46d333a69124', '2dbd86d6-47a3-4c5b-9a31-f2a62878fe00', 'ABSOLUUT', 'MANUAL', NULL, NULL, 0, '2026-12-02T07:14:01.817Z');
INSERT INTO "dienstrooster_availability" ("id", "person_id", "slot_id", "blocking_level", "source", "bron_pattern_id", "bron_absence_id", "fellow_blok", "aangemaakt_op") VALUES ('4ea75505-a83c-426a-8026-96c0553d7128', '5dad698f-785a-4ba0-a4dd-8bc2b70b26e2', '1ba8dba5-863b-4f1f-b244-e0dd87654e39', 'ABSOLUUT', 'MANUAL', NULL, NULL, 0, '2026-12-02T07:14:01.817Z');
INSERT INTO "dienstrooster_availability" ("id", "person_id", "slot_id", "blocking_level", "source", "bron_pattern_id", "bron_absence_id", "fellow_blok", "aangemaakt_op") VALUES ('56598382-2606-4bcf-ba01-04db8a321ee8', '43d5c262-936e-4615-9427-a419d0ad6c74', '681e5e96-9730-4ada-8f5e-b82b79acb493', 'ABSOLUUT', 'MANUAL', NULL, NULL, 0, '2026-12-02T07:14:01.817Z');
INSERT INTO "dienstrooster_availability" ("id", "person_id", "slot_id", "blocking_level", "source", "bron_pattern_id", "bron_absence_id", "fellow_blok", "aangemaakt_op") VALUES ('58823c01-7591-472e-a849-a3e5e8db11e3', '5dad698f-785a-4ba0-a4dd-8bc2b70b26e2', '5e9a0be9-1361-42d0-a152-54f013592e21', 'ABSOLUUT', 'MANUAL', NULL, NULL, 0, '2026-12-02T07:14:01.817Z');
INSERT INTO "dienstrooster_availability" ("id", "person_id", "slot_id", "blocking_level", "source", "bron_pattern_id", "bron_absence_id", "fellow_blok", "aangemaakt_op") VALUES ('6322d6d1-fbaf-4d5f-b81d-45838409e7d5', 'd7be05c4-b967-42b7-b53a-b02bfce64e20', '56713ea2-754c-40ce-92d1-adffc10f2b11', 'LIEVER_NIET', 'MANUAL', NULL, NULL, 0, '2026-12-02T07:14:01.817Z');
INSERT INTO "dienstrooster_availability" ("id", "person_id", "slot_id", "blocking_level", "source", "bron_pattern_id", "bron_absence_id", "fellow_blok", "aangemaakt_op") VALUES ('67b53672-d8ae-455a-ab7f-f0fbdc963b02', 'daec69bd-9d48-47bb-aea9-e16474ea4e62', '5e9a0be9-1361-42d0-a152-54f013592e21', 'ABSOLUUT', 'MANUAL', NULL, NULL, 0, '2026-12-02T07:14:01.817Z');
INSERT INTO "dienstrooster_availability" ("id", "person_id", "slot_id", "blocking_level", "source", "bron_pattern_id", "bron_absence_id", "fellow_blok", "aangemaakt_op") VALUES ('6fa27d7f-86d4-4b86-87d9-0c6292a78e11', '687177cf-8ceb-4dd5-ae63-425046e5a327', 'f1b6e2ec-e012-47b9-910a-3333393a308c', 'ABSOLUUT', 'MANUAL', NULL, NULL, 0, '2026-12-02T07:14:01.817Z');
INSERT INTO "dienstrooster_availability" ("id", "person_id", "slot_id", "blocking_level", "source", "bron_pattern_id", "bron_absence_id", "fellow_blok", "aangemaakt_op") VALUES ('71abce19-261a-4249-8384-4559a7192add', '872fcc95-3c91-432b-9480-b13ef55ccfac', '77ed46dc-15fe-4171-8024-a6d1f6ba99d4', 'LIEVER_NIET', 'MANUAL', NULL, NULL, 0, '2026-12-02T07:14:01.817Z');
INSERT INTO "dienstrooster_availability" ("id", "person_id", "slot_id", "blocking_level", "source", "bron_pattern_id", "bron_absence_id", "fellow_blok", "aangemaakt_op") VALUES ('79045f47-27ed-4c41-80cb-4f81e1b3fc39', 'b3d863ad-e584-4522-b8f0-cae707ce1fd1', '17c21353-50c6-40cf-b1af-b3c011ccf471', 'LIEVER_NIET', 'MANUAL', NULL, NULL, 0, '2026-12-02T07:14:01.817Z');
INSERT INTO "dienstrooster_availability" ("id", "person_id", "slot_id", "blocking_level", "source", "bron_pattern_id", "bron_absence_id", "fellow_blok", "aangemaakt_op") VALUES ('79219d21-2218-4dea-ae44-50c672f55db4', 'ea8a14ec-4faa-4f24-ab43-d8c303ec76c8', 'fd0b5309-5e14-4bcd-a553-ff0f6daf0b88', 'ABSOLUUT', 'MANUAL', NULL, NULL, 0, '2026-12-02T07:14:01.817Z');
INSERT INTO "dienstrooster_availability" ("id", "person_id", "slot_id", "blocking_level", "source", "bron_pattern_id", "bron_absence_id", "fellow_blok", "aangemaakt_op") VALUES ('79410a30-1b05-4270-b70e-1e55d84ae666', '236fd7f4-d3b4-44b6-93aa-815f5f061cb9', '89754c79-de62-46f8-bdb1-da096bd29487', 'LIEVER_NIET', 'MANUAL', NULL, NULL, 0, '2026-12-02T07:14:01.817Z');
INSERT INTO "dienstrooster_availability" ("id", "person_id", "slot_id", "blocking_level", "source", "bron_pattern_id", "bron_absence_id", "fellow_blok", "aangemaakt_op") VALUES ('7ac627f9-3d07-482d-b8f5-cef4335181b5', 'e9350a2a-6eec-4ced-9d1b-745e83d5337a', 'b58c84f0-131f-44ca-bb4e-6ffed802601b', 'ABSOLUUT', 'MANUAL', NULL, NULL, 0, '2026-12-02T07:14:01.817Z');
INSERT INTO "dienstrooster_availability" ("id", "person_id", "slot_id", "blocking_level", "source", "bron_pattern_id", "bron_absence_id", "fellow_blok", "aangemaakt_op") VALUES ('7ad3c65f-79cc-40c6-9946-20817e2e8ea7', 'e9350a2a-6eec-4ced-9d1b-745e83d5337a', '1ba8dba5-863b-4f1f-b244-e0dd87654e39', 'ABSOLUUT', 'MANUAL', NULL, NULL, 0, '2026-12-02T07:14:01.817Z');
INSERT INTO "dienstrooster_availability" ("id", "person_id", "slot_id", "blocking_level", "source", "bron_pattern_id", "bron_absence_id", "fellow_blok", "aangemaakt_op") VALUES ('7b9db689-5da1-43bd-8784-1feef8278336', 'c645667b-9ace-4784-88aa-bdebbe7a45d1', '1ba8dba5-863b-4f1f-b244-e0dd87654e39', 'ABSOLUUT', 'MANUAL', NULL, NULL, 0, '2026-12-02T07:14:01.817Z');
INSERT INTO "dienstrooster_availability" ("id", "person_id", "slot_id", "blocking_level", "source", "bron_pattern_id", "bron_absence_id", "fellow_blok", "aangemaakt_op") VALUES ('7de18779-a0fe-436f-aeae-d19170eb7dd1', 'f0a70f1d-8a5d-4844-973b-b3bccc831232', '56713ea2-754c-40ce-92d1-adffc10f2b11', 'ABSOLUUT', 'MANUAL', NULL, NULL, 0, '2026-12-02T07:14:01.817Z');
INSERT INTO "dienstrooster_availability" ("id", "person_id", "slot_id", "blocking_level", "source", "bron_pattern_id", "bron_absence_id", "fellow_blok", "aangemaakt_op") VALUES ('88a2ec42-9dfb-42fd-b0bb-e17201eb7371', '5dad698f-785a-4ba0-a4dd-8bc2b70b26e2', '2dbd86d6-47a3-4c5b-9a31-f2a62878fe00', 'ABSOLUUT', 'MANUAL', NULL, NULL, 0, '2026-12-02T07:14:01.817Z');
INSERT INTO "dienstrooster_availability" ("id", "person_id", "slot_id", "blocking_level", "source", "bron_pattern_id", "bron_absence_id", "fellow_blok", "aangemaakt_op") VALUES ('8fba3a94-bdf2-44dd-bd49-b4e1c932eac8', 'e9350a2a-6eec-4ced-9d1b-745e83d5337a', 'ee1ffad7-475a-4d4c-8692-d290f9309de2', 'ABSOLUUT', 'MANUAL', NULL, NULL, 0, '2026-12-02T07:14:01.817Z');
INSERT INTO "dienstrooster_availability" ("id", "person_id", "slot_id", "blocking_level", "source", "bron_pattern_id", "bron_absence_id", "fellow_blok", "aangemaakt_op") VALUES ('901cd5e2-647f-4efc-bce8-bf7b566c4fc6', '197f51d4-b4ff-4711-a94f-34ee3c37aef3', '5e9a0be9-1361-42d0-a152-54f013592e21', 'ABSOLUUT', 'MANUAL', NULL, NULL, 0, '2026-12-02T07:14:01.817Z');
INSERT INTO "dienstrooster_availability" ("id", "person_id", "slot_id", "blocking_level", "source", "bron_pattern_id", "bron_absence_id", "fellow_blok", "aangemaakt_op") VALUES ('9490e683-228a-4996-9d70-d1a411d6e2e4', '687177cf-8ceb-4dd5-ae63-425046e5a327', '681e5e96-9730-4ada-8f5e-b82b79acb493', 'ABSOLUUT', 'MANUAL', NULL, NULL, 0, '2026-12-02T07:14:01.817Z');
INSERT INTO "dienstrooster_availability" ("id", "person_id", "slot_id", "blocking_level", "source", "bron_pattern_id", "bron_absence_id", "fellow_blok", "aangemaakt_op") VALUES ('957fb647-f820-432f-8127-34e017605d76', '43d5c262-936e-4615-9427-a419d0ad6c74', 'fd0b5309-5e14-4bcd-a553-ff0f6daf0b88', 'ABSOLUUT', 'MANUAL', NULL, NULL, 0, '2026-12-02T07:14:01.817Z');
INSERT INTO "dienstrooster_availability" ("id", "person_id", "slot_id", "blocking_level", "source", "bron_pattern_id", "bron_absence_id", "fellow_blok", "aangemaakt_op") VALUES ('9a7bfb75-efbd-45dd-9951-c5cde45463d4', '4ca08ba6-71be-458e-b522-5f5a951d1bc8', '1ba8dba5-863b-4f1f-b244-e0dd87654e39', 'ABSOLUUT', 'MANUAL', NULL, NULL, 0, '2026-12-02T07:14:01.817Z');
INSERT INTO "dienstrooster_availability" ("id", "person_id", "slot_id", "blocking_level", "source", "bron_pattern_id", "bron_absence_id", "fellow_blok", "aangemaakt_op") VALUES ('9ca51780-da06-4b56-b06a-1e5426dc1c22', '43d5c262-936e-4615-9427-a419d0ad6c74', '56713ea2-754c-40ce-92d1-adffc10f2b11', 'ABSOLUUT', 'MANUAL', NULL, NULL, 0, '2026-12-02T07:14:01.817Z');
INSERT INTO "dienstrooster_availability" ("id", "person_id", "slot_id", "blocking_level", "source", "bron_pattern_id", "bron_absence_id", "fellow_blok", "aangemaakt_op") VALUES ('9fafa323-d9ba-4534-9ca2-bf19a72bba6d', 'da3b69b3-103c-42a9-903c-ba77d205e92a', '56713ea2-754c-40ce-92d1-adffc10f2b11', 'ABSOLUUT', 'MANUAL', NULL, NULL, 0, '2026-12-02T07:14:01.817Z');
INSERT INTO "dienstrooster_availability" ("id", "person_id", "slot_id", "blocking_level", "source", "bron_pattern_id", "bron_absence_id", "fellow_blok", "aangemaakt_op") VALUES ('a5bc30e7-383b-4431-8a5a-90d1d68f6e0b', 'ea8a14ec-4faa-4f24-ab43-d8c303ec76c8', '67ba905e-55b2-4a43-a966-329c2f8c2c4d', 'ABSOLUUT', 'MANUAL', NULL, NULL, 0, '2026-12-02T07:14:01.817Z');
INSERT INTO "dienstrooster_availability" ("id", "person_id", "slot_id", "blocking_level", "source", "bron_pattern_id", "bron_absence_id", "fellow_blok", "aangemaakt_op") VALUES ('a8a0ee75-b8ac-4076-92a8-5a117239072b', '2c51fdc5-5652-492e-bf09-2dde05b3716c', 'a04deed8-046d-4bcd-87dd-11066bf6ad51', 'LIEVER_NIET', 'MANUAL', NULL, NULL, 0, '2026-12-02T07:14:01.817Z');
INSERT INTO "dienstrooster_availability" ("id", "person_id", "slot_id", "blocking_level", "source", "bron_pattern_id", "bron_absence_id", "fellow_blok", "aangemaakt_op") VALUES ('a8f5bc1a-a6ac-456e-8869-05422993d758', '43d5c262-936e-4615-9427-a419d0ad6c74', 'ee1ffad7-475a-4d4c-8692-d290f9309de2', 'ABSOLUUT', 'MANUAL', NULL, NULL, 0, '2026-12-02T07:14:01.817Z');
INSERT INTO "dienstrooster_availability" ("id", "person_id", "slot_id", "blocking_level", "source", "bron_pattern_id", "bron_absence_id", "fellow_blok", "aangemaakt_op") VALUES ('a9af6164-ebcd-4892-b2ce-ac4f6ee7779f', '4ca08ba6-71be-458e-b522-5f5a951d1bc8', '2dbd86d6-47a3-4c5b-9a31-f2a62878fe00', 'ABSOLUUT', 'MANUAL', NULL, NULL, 0, '2026-12-02T07:14:01.817Z');
INSERT INTO "dienstrooster_availability" ("id", "person_id", "slot_id", "blocking_level", "source", "bron_pattern_id", "bron_absence_id", "fellow_blok", "aangemaakt_op") VALUES ('a9b11501-5770-42e4-bfd7-25aad080bd49', 'da3b69b3-103c-42a9-903c-ba77d205e92a', '2dbd86d6-47a3-4c5b-9a31-f2a62878fe00', 'ABSOLUUT', 'MANUAL', NULL, NULL, 0, '2026-12-02T07:14:01.817Z');
INSERT INTO "dienstrooster_availability" ("id", "person_id", "slot_id", "blocking_level", "source", "bron_pattern_id", "bron_absence_id", "fellow_blok", "aangemaakt_op") VALUES ('ab931f89-79ff-4993-9b06-a4abaef589f6', '43d5c262-936e-4615-9427-a419d0ad6c74', '1ba8dba5-863b-4f1f-b244-e0dd87654e39', 'ABSOLUUT', 'MANUAL', NULL, NULL, 0, '2026-12-02T07:14:01.817Z');
INSERT INTO "dienstrooster_availability" ("id", "person_id", "slot_id", "blocking_level", "source", "bron_pattern_id", "bron_absence_id", "fellow_blok", "aangemaakt_op") VALUES ('ad4f829b-9f55-4b6d-82ca-5c973661b6ab', 'daec69bd-9d48-47bb-aea9-e16474ea4e62', '681e5e96-9730-4ada-8f5e-b82b79acb493', 'ABSOLUUT', 'MANUAL', NULL, NULL, 0, '2026-12-02T07:14:01.817Z');
INSERT INTO "dienstrooster_availability" ("id", "person_id", "slot_id", "blocking_level", "source", "bron_pattern_id", "bron_absence_id", "fellow_blok", "aangemaakt_op") VALUES ('b1534747-8885-45e6-a698-16306edee36a', 'c645667b-9ace-4784-88aa-bdebbe7a45d1', '681e5e96-9730-4ada-8f5e-b82b79acb493', 'ABSOLUUT', 'MANUAL', NULL, NULL, 0, '2026-12-02T07:14:01.817Z');
INSERT INTO "dienstrooster_availability" ("id", "person_id", "slot_id", "blocking_level", "source", "bron_pattern_id", "bron_absence_id", "fellow_blok", "aangemaakt_op") VALUES ('b3267e60-9090-42a0-a2f1-071d6f4a1ba0', 'dc83c60f-937e-41af-81b2-6bd7887a9e7e', 'ee1ffad7-475a-4d4c-8692-d290f9309de2', 'LIEVER_NIET', 'MANUAL', NULL, NULL, 0, '2026-12-02T07:14:01.817Z');
INSERT INTO "dienstrooster_availability" ("id", "person_id", "slot_id", "blocking_level", "source", "bron_pattern_id", "bron_absence_id", "fellow_blok", "aangemaakt_op") VALUES ('b4f3702f-17a2-476f-9762-bc436005e376', 'da3b69b3-103c-42a9-903c-ba77d205e92a', '681e5e96-9730-4ada-8f5e-b82b79acb493', 'ABSOLUUT', 'MANUAL', NULL, NULL, 0, '2026-12-02T07:14:01.817Z');
INSERT INTO "dienstrooster_availability" ("id", "person_id", "slot_id", "blocking_level", "source", "bron_pattern_id", "bron_absence_id", "fellow_blok", "aangemaakt_op") VALUES ('b529fc8b-ac55-4746-9000-983a7229497a', '033d935b-58e1-448f-9009-46d333a69124', '681e5e96-9730-4ada-8f5e-b82b79acb493', 'ABSOLUUT', 'MANUAL', NULL, NULL, 0, '2026-12-02T07:14:01.817Z');
INSERT INTO "dienstrooster_availability" ("id", "person_id", "slot_id", "blocking_level", "source", "bron_pattern_id", "bron_absence_id", "fellow_blok", "aangemaakt_op") VALUES ('b53203df-ee20-40ce-ac09-ae3e8b87540c', '43d5c262-936e-4615-9427-a419d0ad6c74', 'f1b6e2ec-e012-47b9-910a-3333393a308c', 'ABSOLUUT', 'MANUAL', NULL, NULL, 0, '2026-12-02T07:14:01.817Z');
INSERT INTO "dienstrooster_availability" ("id", "person_id", "slot_id", "blocking_level", "source", "bron_pattern_id", "bron_absence_id", "fellow_blok", "aangemaakt_op") VALUES ('bd5ee780-ce5d-4125-a2c2-6601df674678', '4ca08ba6-71be-458e-b522-5f5a951d1bc8', '56713ea2-754c-40ce-92d1-adffc10f2b11', 'ABSOLUUT', 'MANUAL', NULL, NULL, 0, '2026-12-02T07:14:01.817Z');
INSERT INTO "dienstrooster_availability" ("id", "person_id", "slot_id", "blocking_level", "source", "bron_pattern_id", "bron_absence_id", "fellow_blok", "aangemaakt_op") VALUES ('bf9a8b61-f3d2-4781-85cc-6a0ca2b9316e', 'da3b69b3-103c-42a9-903c-ba77d205e92a', '89754c79-de62-46f8-bdb1-da096bd29487', 'ABSOLUUT', 'MANUAL', NULL, NULL, 0, '2026-12-02T07:14:01.817Z');
INSERT INTO "dienstrooster_availability" ("id", "person_id", "slot_id", "blocking_level", "source", "bron_pattern_id", "bron_absence_id", "fellow_blok", "aangemaakt_op") VALUES ('c24bc9bb-6a1b-4aa3-b891-615a82887c79', '6d0b7cba-7813-4998-8283-fede38288a8c', 'fd0b5309-5e14-4bcd-a553-ff0f6daf0b88', 'LIEVER_NIET', 'MANUAL', NULL, NULL, 0, '2026-12-02T07:14:01.817Z');
INSERT INTO "dienstrooster_availability" ("id", "person_id", "slot_id", "blocking_level", "source", "bron_pattern_id", "bron_absence_id", "fellow_blok", "aangemaakt_op") VALUES ('c292b2fd-634d-433b-91f8-5c6432643efe', 'ea8a14ec-4faa-4f24-ab43-d8c303ec76c8', '1ba8dba5-863b-4f1f-b244-e0dd87654e39', 'ABSOLUUT', 'MANUAL', NULL, NULL, 0, '2026-12-02T07:14:01.817Z');
INSERT INTO "dienstrooster_availability" ("id", "person_id", "slot_id", "blocking_level", "source", "bron_pattern_id", "bron_absence_id", "fellow_blok", "aangemaakt_op") VALUES ('c4bcebf5-e6cf-4dc0-9161-fcfe2771561f', '033d935b-58e1-448f-9009-46d333a69124', 'f1b6e2ec-e012-47b9-910a-3333393a308c', 'ABSOLUUT', 'MANUAL', NULL, NULL, 0, '2026-12-02T07:14:01.817Z');
INSERT INTO "dienstrooster_availability" ("id", "person_id", "slot_id", "blocking_level", "source", "bron_pattern_id", "bron_absence_id", "fellow_blok", "aangemaakt_op") VALUES ('cc0ee739-95b5-4a7a-912c-4d2062b39aef', '9b7e6a90-5695-47e7-82da-40ac0ebe5b00', '1ba8dba5-863b-4f1f-b244-e0dd87654e39', 'ABSOLUUT', 'MANUAL', NULL, NULL, 0, '2026-12-02T07:14:01.817Z');
INSERT INTO "dienstrooster_availability" ("id", "person_id", "slot_id", "blocking_level", "source", "bron_pattern_id", "bron_absence_id", "fellow_blok", "aangemaakt_op") VALUES ('d0361c91-9743-4368-8709-ecba85b76165', 'f44858ce-fbfc-4fee-a611-79dc631f0ee9', '77ed46dc-15fe-4171-8024-a6d1f6ba99d4', 'LIEVER_NIET', 'MANUAL', NULL, NULL, 0, '2026-12-02T07:14:01.817Z');
INSERT INTO "dienstrooster_availability" ("id", "person_id", "slot_id", "blocking_level", "source", "bron_pattern_id", "bron_absence_id", "fellow_blok", "aangemaakt_op") VALUES ('d66c8487-28b6-4cb3-b022-3d6997a5aa44', 'f0a70f1d-8a5d-4844-973b-b3bccc831232', '1ba8dba5-863b-4f1f-b244-e0dd87654e39', 'ABSOLUUT', 'MANUAL', NULL, NULL, 0, '2026-12-02T07:14:01.817Z');
INSERT INTO "dienstrooster_availability" ("id", "person_id", "slot_id", "blocking_level", "source", "bron_pattern_id", "bron_absence_id", "fellow_blok", "aangemaakt_op") VALUES ('d680431d-fa68-4f08-8d7c-595c522f51b8', '033d935b-58e1-448f-9009-46d333a69124', '56713ea2-754c-40ce-92d1-adffc10f2b11', 'ABSOLUUT', 'MANUAL', NULL, NULL, 0, '2026-12-02T07:14:01.817Z');
INSERT INTO "dienstrooster_availability" ("id", "person_id", "slot_id", "blocking_level", "source", "bron_pattern_id", "bron_absence_id", "fellow_blok", "aangemaakt_op") VALUES ('d6cb4235-816f-4e97-93b1-28f17caed0d6', 'bb257c00-6192-49df-a42b-2e025ba04408', 'f1b6e2ec-e012-47b9-910a-3333393a308c', 'LIEVER_NIET', 'MANUAL', NULL, NULL, 0, '2026-12-02T07:14:01.817Z');
INSERT INTO "dienstrooster_availability" ("id", "person_id", "slot_id", "blocking_level", "source", "bron_pattern_id", "bron_absence_id", "fellow_blok", "aangemaakt_op") VALUES ('dbae0ec1-b58a-4d0c-9174-fb97fa1cf3ec', 'e9350a2a-6eec-4ced-9d1b-745e83d5337a', '56713ea2-754c-40ce-92d1-adffc10f2b11', 'ABSOLUUT', 'MANUAL', NULL, NULL, 0, '2026-12-02T07:14:01.817Z');
INSERT INTO "dienstrooster_availability" ("id", "person_id", "slot_id", "blocking_level", "source", "bron_pattern_id", "bron_absence_id", "fellow_blok", "aangemaakt_op") VALUES ('dca7512e-d067-4157-9bf7-170c652ad26a', 'daec69bd-9d48-47bb-aea9-e16474ea4e62', '56713ea2-754c-40ce-92d1-adffc10f2b11', 'ABSOLUUT', 'MANUAL', NULL, NULL, 0, '2026-12-02T07:14:01.817Z');
INSERT INTO "dienstrooster_availability" ("id", "person_id", "slot_id", "blocking_level", "source", "bron_pattern_id", "bron_absence_id", "fellow_blok", "aangemaakt_op") VALUES ('e3bbd545-a756-4014-9b2f-8350dae644fd', '5dad698f-785a-4ba0-a4dd-8bc2b70b26e2', '56713ea2-754c-40ce-92d1-adffc10f2b11', 'ABSOLUUT', 'MANUAL', NULL, NULL, 0, '2026-12-02T07:14:01.817Z');
INSERT INTO "dienstrooster_availability" ("id", "person_id", "slot_id", "blocking_level", "source", "bron_pattern_id", "bron_absence_id", "fellow_blok", "aangemaakt_op") VALUES ('e4cfc269-4e60-4611-887f-901702885878', 'da3b69b3-103c-42a9-903c-ba77d205e92a', 'f1b6e2ec-e012-47b9-910a-3333393a308c', 'ABSOLUUT', 'MANUAL', NULL, NULL, 0, '2026-12-02T07:14:01.817Z');
INSERT INTO "dienstrooster_availability" ("id", "person_id", "slot_id", "blocking_level", "source", "bron_pattern_id", "bron_absence_id", "fellow_blok", "aangemaakt_op") VALUES ('ea50294a-cb5b-476d-8c4b-46a694cac2d7', 'daec69bd-9d48-47bb-aea9-e16474ea4e62', 'f1b6e2ec-e012-47b9-910a-3333393a308c', 'ABSOLUUT', 'MANUAL', NULL, NULL, 0, '2026-12-02T07:14:01.817Z');
INSERT INTO "dienstrooster_availability" ("id", "person_id", "slot_id", "blocking_level", "source", "bron_pattern_id", "bron_absence_id", "fellow_blok", "aangemaakt_op") VALUES ('ee0bd3c8-030f-42b2-8d13-2a9be0f80ca7', '033d935b-58e1-448f-9009-46d333a69124', '1ba8dba5-863b-4f1f-b244-e0dd87654e39', 'ABSOLUUT', 'MANUAL', NULL, NULL, 0, '2026-12-02T07:14:01.817Z');
INSERT INTO "dienstrooster_availability" ("id", "person_id", "slot_id", "blocking_level", "source", "bron_pattern_id", "bron_absence_id", "fellow_blok", "aangemaakt_op") VALUES ('eee4962a-6b8a-400b-b2be-b3eb5659ded7', 'f44858ce-fbfc-4fee-a611-79dc631f0ee9', '56713ea2-754c-40ce-92d1-adffc10f2b11', 'LIEVER_NIET', 'MANUAL', NULL, NULL, 0, '2026-12-02T07:14:01.817Z');
INSERT INTO "dienstrooster_availability" ("id", "person_id", "slot_id", "blocking_level", "source", "bron_pattern_id", "bron_absence_id", "fellow_blok", "aangemaakt_op") VALUES ('f3a0b85f-d4fb-46de-b254-1decf1cec3d2', '43d5c262-936e-4615-9427-a419d0ad6c74', '5e9a0be9-1361-42d0-a152-54f013592e21', 'ABSOLUUT', 'MANUAL', NULL, NULL, 0, '2026-12-02T07:14:01.817Z');
INSERT INTO "dienstrooster_availability" ("id", "person_id", "slot_id", "blocking_level", "source", "bron_pattern_id", "bron_absence_id", "fellow_blok", "aangemaakt_op") VALUES ('f4bc1c5c-bb52-46f7-bdb4-bdbcefc86ace', '5dad698f-785a-4ba0-a4dd-8bc2b70b26e2', 'f1b6e2ec-e012-47b9-910a-3333393a308c', 'ABSOLUUT', 'MANUAL', NULL, NULL, 0, '2026-12-02T07:14:01.817Z');
INSERT INTO "dienstrooster_availability" ("id", "person_id", "slot_id", "blocking_level", "source", "bron_pattern_id", "bron_absence_id", "fellow_blok", "aangemaakt_op") VALUES ('fa2e99ac-7ff4-426b-b253-7b8dd893248e', 'e9350a2a-6eec-4ced-9d1b-745e83d5337a', '5e9a0be9-1361-42d0-a152-54f013592e21', 'ABSOLUUT', 'MANUAL', NULL, NULL, 0, '2026-12-02T07:14:01.817Z');
INSERT INTO "dienstrooster_availability" ("id", "person_id", "slot_id", "blocking_level", "source", "bron_pattern_id", "bron_absence_id", "fellow_blok", "aangemaakt_op") VALUES ('fcaaec19-dfc0-46e6-bcbc-c8b71993f37e', '27ce14c9-9059-4bde-aeb9-e4c9293e99d6', '681e5e96-9730-4ada-8f5e-b82b79acb493', 'ABSOLUUT', 'MANUAL', NULL, NULL, 0, '2026-12-02T07:14:01.817Z');
INSERT INTO "dienstrooster_availability" ("id", "person_id", "slot_id", "blocking_level", "source", "bron_pattern_id", "bron_absence_id", "fellow_blok", "aangemaakt_op") VALUES ('fffc182d-add0-48a1-a5b6-65143e8a088b', '236fd7f4-d3b4-44b6-93aa-815f5f061cb9', '67ba905e-55b2-4a43-a966-329c2f8c2c4d', 'LIEVER_NIET', 'MANUAL', NULL, NULL, 0, '2026-12-02T07:14:01.817Z');
INSERT INTO "dienstrooster_holiday_history" ("id", "person_id", "feestdag_groep", "jaar", "bron") VALUES ('0774a135-1ec1-4ea8-a770-07a6d0a72166', 'dc83c60f-937e-41af-81b2-6bd7887a9e7e', 'KERST', 2026, 'IMPORT');
INSERT INTO "dienstrooster_holiday_history" ("id", "person_id", "feestdag_groep", "jaar", "bron") VALUES ('23db9a7c-17b4-4023-8295-82dc24da26f8', 'b85e3957-0c55-4bd6-83ed-5a696d06d92a', 'KONINGSDAG', 2027, 'IMPORT');
INSERT INTO "dienstrooster_holiday_history" ("id", "person_id", "feestdag_groep", "jaar", "bron") VALUES ('4a20112c-d4ab-4401-ba89-73e6cce8742c', '236fd7f4-d3b4-44b6-93aa-815f5f061cb9', 'KERST', 2027, 'IMPORT');
INSERT INTO "dienstrooster_holiday_history" ("id", "person_id", "feestdag_groep", "jaar", "bron") VALUES ('6265bef3-44bf-41a1-80ae-d14d66870a22', '4ca08ba6-71be-458e-b522-5f5a951d1bc8', 'KERST', 2025, 'IMPORT');
INSERT INTO "dienstrooster_holiday_history" ("id", "person_id", "feestdag_groep", "jaar", "bron") VALUES ('6334adc5-a711-462e-a07a-301aff40e72d', 'f44858ce-fbfc-4fee-a611-79dc631f0ee9', 'KONINGSDAG', 2025, 'IMPORT');
INSERT INTO "dienstrooster_holiday_history" ("id", "person_id", "feestdag_groep", "jaar", "bron") VALUES ('6a80f05f-8d5c-4645-bda4-8ea7d35049f4', '197f51d4-b4ff-4711-a94f-34ee3c37aef3', 'KERST', 2028, 'IMPORT');
INSERT INTO "dienstrooster_holiday_history" ("id", "person_id", "feestdag_groep", "jaar", "bron") VALUES ('80631d20-f1e7-42f1-87fc-b96c9b3bb847', 'eee5e5ec-a74e-45ea-9da3-f0f24c0e585b', 'PASEN', 2025, 'IMPORT');
INSERT INTO "dienstrooster_holiday_history" ("id", "person_id", "feestdag_groep", "jaar", "bron") VALUES ('918e34a6-5a56-48c6-9858-4de61b2216ba', 'c645667b-9ace-4784-88aa-bdebbe7a45d1', 'PASEN', 2026, 'IMPORT');
INSERT INTO "dienstrooster_holiday_history" ("id", "person_id", "feestdag_groep", "jaar", "bron") VALUES ('92250222-ef3d-46a7-96f7-cffd42d30c08', '9b7e6a90-5695-47e7-82da-40ac0ebe5b00', 'PINKSTEREN', 2027, 'IMPORT');
INSERT INTO "dienstrooster_holiday_history" ("id", "person_id", "feestdag_groep", "jaar", "bron") VALUES ('98d6e444-3f2f-483b-b46f-4cba5d321f3d', '43d5c262-936e-4615-9427-a419d0ad6c74', 'PASEN', 2028, 'IMPORT');
INSERT INTO "dienstrooster_holiday_history" ("id", "person_id", "feestdag_groep", "jaar", "bron") VALUES ('ac692d70-d675-4b90-839f-81afcb346f5a', '2c51fdc5-5652-492e-bf09-2dde05b3716c', 'PINKSTEREN', 2026, 'IMPORT');
INSERT INTO "dienstrooster_holiday_history" ("id", "person_id", "feestdag_groep", "jaar", "bron") VALUES ('acba37b3-1874-4d04-93c0-176c2f1c3e99', 'b3d863ad-e584-4522-b8f0-cae707ce1fd1', 'PASEN', 2027, 'IMPORT');
INSERT INTO "dienstrooster_holiday_history" ("id", "person_id", "feestdag_groep", "jaar", "bron") VALUES ('af8c6791-43b1-4b02-a56d-0ce1998dc1a1', 'daec69bd-9d48-47bb-aea9-e16474ea4e62', 'KONINGSDAG', 2028, 'IMPORT');
INSERT INTO "dienstrooster_holiday_history" ("id", "person_id", "feestdag_groep", "jaar", "bron") VALUES ('dcb78561-521d-44b6-9840-3e3fa3ae17d6', '687177cf-8ceb-4dd5-ae63-425046e5a327', 'KONINGSDAG', 2026, 'IMPORT');
INSERT INTO "dienstrooster_holiday_history" ("id", "person_id", "feestdag_groep", "jaar", "bron") VALUES ('f4928479-8dfa-4c24-8212-144aff530b85', '033d935b-58e1-448f-9009-46d333a69124', 'PINKSTEREN', 2025, 'IMPORT');
INSERT INTO "dienstrooster_ledger_entry" ("id", "person_id", "pool_id", "teller", "geldt_voor_periode_id", "datum", "delta", "reden", "categorie", "aangemaakt_door", "aangemaakt_op") VALUES ('8a3352ec-91ec-439c-932f-e5680b2268c2', '687177cf-8ceb-4dd5-ae63-425046e5a327', '1496bfc7-9d48-4d3f-ab48-2a614f6bec58', 'AVOND', '2812adea-ab80-4fab-bd00-08ad9d69b24d', NULL, -1, 'Geïmporteerd beginsaldo', 'BEGINSALDO', '9177ec28-1f80-4752-9f33-cdd5cf0a1922', '2026-12-02T07:14:01.817Z');
INSERT INTO "dienstrooster_ledger_entry" ("id", "person_id", "pool_id", "teller", "geldt_voor_periode_id", "datum", "delta", "reden", "categorie", "aangemaakt_door", "aangemaakt_op") VALUES ('8f38e5d6-68ca-4b97-8b79-8fe7d448afa7', 'b3d863ad-e584-4522-b8f0-cae707ce1fd1', '1496bfc7-9d48-4d3f-ab48-2a614f6bec58', 'AVOND', '2812adea-ab80-4fab-bd00-08ad9d69b24d', NULL, -1, 'Geïmporteerd beginsaldo', 'BEGINSALDO', '9177ec28-1f80-4752-9f33-cdd5cf0a1922', '2026-12-02T07:14:01.817Z');
INSERT INTO "dienstrooster_ledger_entry" ("id", "person_id", "pool_id", "teller", "geldt_voor_periode_id", "datum", "delta", "reden", "categorie", "aangemaakt_door", "aangemaakt_op") VALUES ('a1a8bc3e-c081-401d-a7a2-b3067fbb8a4c', '236fd7f4-d3b4-44b6-93aa-815f5f061cb9', '1496bfc7-9d48-4d3f-ab48-2a614f6bec58', 'AVOND', '2812adea-ab80-4fab-bd00-08ad9d69b24d', NULL, 1, 'Geïmporteerd beginsaldo', 'BEGINSALDO', '9177ec28-1f80-4752-9f33-cdd5cf0a1922', '2026-12-02T07:14:01.817Z');
INSERT INTO "dienstrooster_ledger_entry" ("id", "person_id", "pool_id", "teller", "geldt_voor_periode_id", "datum", "delta", "reden", "categorie", "aangemaakt_door", "aangemaakt_op") VALUES ('a93768d9-0654-4aa4-9296-71592773da97', '4ca08ba6-71be-458e-b522-5f5a951d1bc8', '1496bfc7-9d48-4d3f-ab48-2a614f6bec58', 'AVOND', '2812adea-ab80-4fab-bd00-08ad9d69b24d', NULL, -1, 'Geïmporteerd beginsaldo', 'BEGINSALDO', '9177ec28-1f80-4752-9f33-cdd5cf0a1922', '2026-12-02T07:14:01.817Z');
INSERT INTO "dienstrooster_ledger_entry" ("id", "person_id", "pool_id", "teller", "geldt_voor_periode_id", "datum", "delta", "reden", "categorie", "aangemaakt_door", "aangemaakt_op") VALUES ('b5900b71-dbe9-4687-8ff4-a02480828575', 'f44858ce-fbfc-4fee-a611-79dc631f0ee9', '1496bfc7-9d48-4d3f-ab48-2a614f6bec58', 'AVOND', '2812adea-ab80-4fab-bd00-08ad9d69b24d', NULL, 1, 'Geïmporteerd beginsaldo', 'BEGINSALDO', '9177ec28-1f80-4752-9f33-cdd5cf0a1922', '2026-12-02T07:14:01.817Z');
INSERT INTO "dienstrooster_ledger_entry" ("id", "person_id", "pool_id", "teller", "geldt_voor_periode_id", "datum", "delta", "reden", "categorie", "aangemaakt_door", "aangemaakt_op") VALUES ('d6c2d24b-66ca-4d0d-bc8f-0ad9afc68a4b', '033d935b-58e1-448f-9009-46d333a69124', '1496bfc7-9d48-4d3f-ab48-2a614f6bec58', 'AVOND', '2812adea-ab80-4fab-bd00-08ad9d69b24d', NULL, -1, 'Geïmporteerd beginsaldo', 'BEGINSALDO', '9177ec28-1f80-4752-9f33-cdd5cf0a1922', '2026-12-02T07:14:01.817Z');
INSERT INTO "dienstrooster_ledger_entry" ("id", "person_id", "pool_id", "teller", "geldt_voor_periode_id", "datum", "delta", "reden", "categorie", "aangemaakt_door", "aangemaakt_op") VALUES ('ddfc0f5e-1b54-4a0a-b108-832513e1a272', 'c645667b-9ace-4784-88aa-bdebbe7a45d1', '1496bfc7-9d48-4d3f-ab48-2a614f6bec58', 'AVOND', '2812adea-ab80-4fab-bd00-08ad9d69b24d', NULL, 1, 'Geïmporteerd beginsaldo', 'BEGINSALDO', '9177ec28-1f80-4752-9f33-cdd5cf0a1922', '2026-12-02T07:14:01.817Z');
INSERT INTO "dienstrooster_notification_template" ("id", "sleutel", "onderwerp", "body_md") VALUES ('0b28afe5-3373-47fb-b56b-d4d8c4fe6398', 'PARTTIME_CHECK', '{{periode}}: controleer je deeltijddagen', 'Beste {{codenaam}},

We hebben je deeltijddagen voor **{{periode}}** gegenereerd op basis van je patroon.

Controleer ze goed, vooral rond de jaarwisseling. Daar kunnen weeknummers verschuiven.

{{link}}');
INSERT INTO "dienstrooster_notification_template" ("id", "sleutel", "onderwerp", "body_md") VALUES ('175e25da-171b-4c5f-ab56-49bb387c6a84', 'SWAP_REQUESTED', 'Ruilverzoek van {{aanvrager}}', 'Beste {{codenaam}},

{{aanvrager}} wil een dienst met je ruilen.

{{details}}

{{link}}');
INSERT INTO "dienstrooster_notification_template" ("id", "sleutel", "onderwerp", "body_md") VALUES ('53c33246-bddc-4780-b304-4a584bacbb6a', 'REMINDER', 'Herinnering: voorkeuren {{periode}} nog niet ontvangen', 'Beste {{codenaam}},

We hebben je voorkeuren voor **{{periode}}** nog niet ontvangen.

De deadline is **{{deadline}}**.

{{link}}');
INSERT INTO "dienstrooster_notification_template" ("id", "sleutel", "onderwerp", "body_md") VALUES ('809b810c-b76f-4d70-b323-ce52bd4c94d0', 'PERIOD_OPENED', '{{periode}}: voorkeuren staan open', 'Beste {{codenaam}},

Het rooster voor **{{periode}}** staat open voor invoer.

Geef de dagen waarop je niet kunt werken door vóór **{{deadline}}**.

{{link}}

Vergeet niet je vakantiedagen te blokkeren. Die worden nergens anders vandaan gehaald.');
INSERT INTO "dienstrooster_notification_template" ("id", "sleutel", "onderwerp", "body_md") VALUES ('80f55e8e-c1f6-4b22-b9a0-f39d62286feb', 'CORRECTION_BOOKED', '{{periode}}: een correctie is geregistreerd', 'Beste {{codenaam}},

Er is een correctie voor je geregistreerd die wordt toegepast op **{{periode}}**.

{{details}}

Reden: {{reden}}');
INSERT INTO "dienstrooster_notification_template" ("id", "sleutel", "onderwerp", "body_md") VALUES ('89d57eea-b657-4a4a-88a4-9fed289ce801', 'SCHEDULE_PUBLISHED', '{{periode}}: het rooster is gepubliceerd', 'Beste {{codenaam}},

Het voorlopige rooster voor **{{periode}}** staat klaar. Kijk je diensten na en laat het de planner weten als er iets niet klopt.

{{link}}

Je kunt vanuit je eigen overzicht een ruil met een collega aanvragen.');
INSERT INTO "dienstrooster_notification_template" ("id", "sleutel", "onderwerp", "body_md") VALUES ('9ab9155e-eaa4-413d-9615-15ecde871148', 'DEADLINE_PASSED', '{{periode}}: de deadline is verstreken', 'Beste {{codenaam}},

De deadline voor **{{periode}}** is verstreken en voorkeuren zijn nu alleen-lezen.

Neem rechtstreeks contact op met de planner als er iets moet veranderen.');
INSERT INTO "dienstrooster_notification_template" ("id", "sleutel", "onderwerp", "body_md") VALUES ('c1caefe6-5201-44e0-abd6-804906f96d84', 'SWAP_RESULT', 'Je ruilverzoek is {{uitkomst}}', 'Beste {{codenaam}},

Je ruilverzoek is **{{uitkomst}}**.

{{details}}

{{link}}');
INSERT INTO "dienstrooster_notification_template" ("id", "sleutel", "onderwerp", "body_md") VALUES ('df1bde39-6dae-44a8-a20d-825e41fb626e', 'BLOCK_OVERRIDDEN', '{{periode}}: een van je voorkeuren kon niet worden gehonoreerd', 'Beste {{codenaam}},

Bij het samenstellen van **{{periode}}** konden we een van je markeringen niet honoreren:

{{details}}

Reden: {{reden}}

Neem contact op met de planner als dit een probleem is.');
INSERT INTO "dienstrooster_notification_template" ("id", "sleutel", "onderwerp", "body_md") VALUES ('ed9c8b14-755a-4858-ad6b-e88f2dd1dc03', 'FINAL_WARNING', 'Laatste kans: voorkeuren {{periode}} sluiten binnenkort', 'Beste {{codenaam}},

De deadline voor **{{periode}}** is **{{deadline}}** en je voorkeuren ontbreken nog.

Als er niets binnenkomt, wordt het rooster gegenereerd zonder je geblokkeerde dagen.

{{link}}');
INSERT INTO "dienstrooster_parttime_pattern" ("id", "person_id", "weekdag", "frequentie", "geldig_vanaf", "geldig_tot", "aangemaakt_door", "aangemaakt_op") VALUES ('1cc53864-064a-4ecc-a7e2-0883ce84f872', '236fd7f4-d3b4-44b6-93aa-815f5f061cb9', 'DI', 'ONEVEN_WEKEN', '2027-01-18', '2027-06-20', '236fd7f4-d3b4-44b6-93aa-815f5f061cb9', '2026-12-02T07:14:01.817Z');
INSERT INTO "dienstrooster_parttime_pattern" ("id", "person_id", "weekdag", "frequentie", "geldig_vanaf", "geldig_tot", "aangemaakt_door", "aangemaakt_op") VALUES ('41b96f79-38b0-470e-9d5f-aa7a7073c618', 'eee5e5ec-a74e-45ea-9da3-f0f24c0e585b', 'DI', 'EVEN_WEKEN', '2027-01-18', '2027-06-20', 'eee5e5ec-a74e-45ea-9da3-f0f24c0e585b', '2026-12-02T07:14:01.817Z');
INSERT INTO "dienstrooster_parttime_pattern" ("id", "person_id", "weekdag", "frequentie", "geldig_vanaf", "geldig_tot", "aangemaakt_door", "aangemaakt_op") VALUES ('502f6381-074b-4a83-ad8e-60e5464da7b7', 'dc83c60f-937e-41af-81b2-6bd7887a9e7e', 'VR', 'EVEN_WEKEN', '2027-01-18', '2027-06-20', 'dc83c60f-937e-41af-81b2-6bd7887a9e7e', '2026-12-02T07:14:01.817Z');
INSERT INTO "dienstrooster_parttime_pattern" ("id", "person_id", "weekdag", "frequentie", "geldig_vanaf", "geldig_tot", "aangemaakt_door", "aangemaakt_op") VALUES ('58bdb3a9-da7e-419b-8906-58cfddc65293', 'c645667b-9ace-4784-88aa-bdebbe7a45d1', 'ZA', 'ONEVEN_WEKEN', '2027-01-18', '2027-06-20', 'c645667b-9ace-4784-88aa-bdebbe7a45d1', '2026-12-02T07:14:01.817Z');
INSERT INTO "dienstrooster_parttime_pattern" ("id", "person_id", "weekdag", "frequentie", "geldig_vanaf", "geldig_tot", "aangemaakt_door", "aangemaakt_op") VALUES ('8db101ad-b825-452a-92fd-f64dfc66a6e2', '4ca08ba6-71be-458e-b522-5f5a951d1bc8', 'MA', 'ELKE_WEEK', '2027-01-18', '2027-06-20', '4ca08ba6-71be-458e-b522-5f5a951d1bc8', '2026-12-02T07:14:01.817Z');
INSERT INTO "dienstrooster_parttime_pattern" ("id", "person_id", "weekdag", "frequentie", "geldig_vanaf", "geldig_tot", "aangemaakt_door", "aangemaakt_op") VALUES ('92697858-8f89-40ce-a27f-c85fb7c5a5cd', 'f44858ce-fbfc-4fee-a611-79dc631f0ee9', 'WO', 'ONEVEN_WEKEN', '2027-01-18', '2027-06-20', 'f44858ce-fbfc-4fee-a611-79dc631f0ee9', '2026-12-02T07:14:01.817Z');
INSERT INTO "dienstrooster_parttime_pattern" ("id", "person_id", "weekdag", "frequentie", "geldig_vanaf", "geldig_tot", "aangemaakt_door", "aangemaakt_op") VALUES ('97aa1104-450c-428a-ae06-a331dc1b9682', 'b3d863ad-e584-4522-b8f0-cae707ce1fd1', 'WO', 'ELKE_WEEK', '2027-01-18', '2027-06-20', 'b3d863ad-e584-4522-b8f0-cae707ce1fd1', '2026-12-02T07:14:01.817Z');
INSERT INTO "dienstrooster_parttime_pattern" ("id", "person_id", "weekdag", "frequentie", "geldig_vanaf", "geldig_tot", "aangemaakt_door", "aangemaakt_op") VALUES ('bd6cbbce-d59b-4855-a207-b2eb54d543c3', '033d935b-58e1-448f-9009-46d333a69124', 'DO', 'ELKE_WEEK', '2027-01-18', '2027-06-20', '033d935b-58e1-448f-9009-46d333a69124', '2026-12-02T07:14:01.817Z');
INSERT INTO "dienstrooster_parttime_pattern" ("id", "person_id", "weekdag", "frequentie", "geldig_vanaf", "geldig_tot", "aangemaakt_door", "aangemaakt_op") VALUES ('d6f12658-663b-4e48-a684-6312ab33fc8e', '687177cf-8ceb-4dd5-ae63-425046e5a327', 'ZO', 'ELKE_WEEK', '2027-01-18', '2027-06-20', '687177cf-8ceb-4dd5-ae63-425046e5a327', '2026-12-02T07:14:01.817Z');
INSERT INTO "dienstrooster_parttime_pattern" ("id", "person_id", "weekdag", "frequentie", "geldig_vanaf", "geldig_tot", "aangemaakt_door", "aangemaakt_op") VALUES ('fceea859-1f28-40b3-8545-ff09bb68a8fa', '2c51fdc5-5652-492e-bf09-2dde05b3716c', 'MA', 'EVEN_WEKEN', '2027-01-18', '2027-06-20', '2c51fdc5-5652-492e-bf09-2dde05b3716c', '2026-12-02T07:14:01.817Z');
INSERT INTO "dienstrooster_person" ("id", "codenaam", "rol", "actief", "wachtwoord_hash", "totp_secret", "sessie_versie", "aangemaakt_op", "wachtwoord_moet_wijzigen", "dienst_type") VALUES ('033d935b-58e1-448f-9009-46d333a69124', 'Persoon-04', 'DEELNEMER', 1, NULL, NULL, 1, '2026-12-02T07:14:01.817Z', 0, NULL);
INSERT INTO "dienstrooster_person" ("id", "codenaam", "rol", "actief", "wachtwoord_hash", "totp_secret", "sessie_versie", "aangemaakt_op", "wachtwoord_moet_wijzigen", "dienst_type") VALUES ('197f51d4-b4ff-4711-a94f-34ee3c37aef3', 'Persoon-13', 'DEELNEMER', 1, NULL, NULL, 1, '2026-12-02T07:14:01.817Z', 0, NULL);
INSERT INTO "dienstrooster_person" ("id", "codenaam", "rol", "actief", "wachtwoord_hash", "totp_secret", "sessie_versie", "aangemaakt_op", "wachtwoord_moet_wijzigen", "dienst_type") VALUES ('236fd7f4-d3b4-44b6-93aa-815f5f061cb9', 'Persoon-09', 'DEELNEMER', 1, NULL, NULL, 1, '2026-12-02T07:14:01.817Z', 0, NULL);
INSERT INTO "dienstrooster_person" ("id", "codenaam", "rol", "actief", "wachtwoord_hash", "totp_secret", "sessie_versie", "aangemaakt_op", "wachtwoord_moet_wijzigen", "dienst_type") VALUES ('27ce14c9-9059-4bde-aeb9-e4c9293e99d6', 'Persoon-23', 'DEELNEMER', 1, NULL, NULL, 1, '2026-12-02T07:14:01.817Z', 0, NULL);
INSERT INTO "dienstrooster_person" ("id", "codenaam", "rol", "actief", "wachtwoord_hash", "totp_secret", "sessie_versie", "aangemaakt_op", "wachtwoord_moet_wijzigen", "dienst_type") VALUES ('2c51fdc5-5652-492e-bf09-2dde05b3716c', 'Persoon-08', 'DEELNEMER', 1, NULL, NULL, 1, '2026-12-02T07:14:01.817Z', 0, NULL);
INSERT INTO "dienstrooster_person" ("id", "codenaam", "rol", "actief", "wachtwoord_hash", "totp_secret", "sessie_versie", "aangemaakt_op", "wachtwoord_moet_wijzigen", "dienst_type") VALUES ('43d5c262-936e-4615-9427-a419d0ad6c74', 'Persoon-14', 'DEELNEMER', 1, NULL, NULL, 1, '2026-12-02T07:14:01.817Z', 0, NULL);
INSERT INTO "dienstrooster_person" ("id", "codenaam", "rol", "actief", "wachtwoord_hash", "totp_secret", "sessie_versie", "aangemaakt_op", "wachtwoord_moet_wijzigen", "dienst_type") VALUES ('43d96d9f-7aee-46e4-b304-2c8f3ed7bd98', 'Persoon-17', 'DEELNEMER', 1, NULL, NULL, 1, '2026-12-02T07:14:01.817Z', 0, NULL);
INSERT INTO "dienstrooster_person" ("id", "codenaam", "rol", "actief", "wachtwoord_hash", "totp_secret", "sessie_versie", "aangemaakt_op", "wachtwoord_moet_wijzigen", "dienst_type") VALUES ('4ca08ba6-71be-458e-b522-5f5a951d1bc8', 'Persoon-01', 'DEELNEMER', 1, NULL, NULL, 1, '2026-12-02T07:14:01.817Z', 0, NULL);
INSERT INTO "dienstrooster_person" ("id", "codenaam", "rol", "actief", "wachtwoord_hash", "totp_secret", "sessie_versie", "aangemaakt_op", "wachtwoord_moet_wijzigen", "dienst_type") VALUES ('4d45f284-d117-432c-9d54-278ac2854ce8', 'Persoon-16', 'DEELNEMER', 1, NULL, NULL, 1, '2026-12-02T07:14:01.817Z', 0, NULL);
INSERT INTO "dienstrooster_person" ("id", "codenaam", "rol", "actief", "wachtwoord_hash", "totp_secret", "sessie_versie", "aangemaakt_op", "wachtwoord_moet_wijzigen", "dienst_type") VALUES ('5dad698f-785a-4ba0-a4dd-8bc2b70b26e2', 'Persoon-27', 'DEELNEMER', 1, NULL, NULL, 1, '2026-12-02T07:14:01.817Z', 0, NULL);
INSERT INTO "dienstrooster_person" ("id", "codenaam", "rol", "actief", "wachtwoord_hash", "totp_secret", "sessie_versie", "aangemaakt_op", "wachtwoord_moet_wijzigen", "dienst_type") VALUES ('687177cf-8ceb-4dd5-ae63-425046e5a327', 'Persoon-07', 'DEELNEMER', 1, NULL, NULL, 1, '2026-12-02T07:14:01.817Z', 0, NULL);
INSERT INTO "dienstrooster_person" ("id", "codenaam", "rol", "actief", "wachtwoord_hash", "totp_secret", "sessie_versie", "aangemaakt_op", "wachtwoord_moet_wijzigen", "dienst_type") VALUES ('6d0b7cba-7813-4998-8283-fede38288a8c', 'Persoon-24', 'DEELNEMER', 1, NULL, NULL, 1, '2026-12-02T07:14:01.817Z', 0, NULL);
INSERT INTO "dienstrooster_person" ("id", "codenaam", "rol", "actief", "wachtwoord_hash", "totp_secret", "sessie_versie", "aangemaakt_op", "wachtwoord_moet_wijzigen", "dienst_type") VALUES ('820119e6-c651-48dd-ab9e-e060145660b3', 'Persoon-21', 'DEELNEMER', 1, NULL, NULL, 1, '2026-12-02T07:14:01.817Z', 0, NULL);
INSERT INTO "dienstrooster_person" ("id", "codenaam", "rol", "actief", "wachtwoord_hash", "totp_secret", "sessie_versie", "aangemaakt_op", "wachtwoord_moet_wijzigen", "dienst_type") VALUES ('872fcc95-3c91-432b-9480-b13ef55ccfac', 'Persoon-31', 'DEELNEMER', 1, NULL, NULL, 1, '2026-12-02T07:14:01.817Z', 0, NULL);
INSERT INTO "dienstrooster_person" ("id", "codenaam", "rol", "actief", "wachtwoord_hash", "totp_secret", "sessie_versie", "aangemaakt_op", "wachtwoord_moet_wijzigen", "dienst_type") VALUES ('8cd4aa82-8613-4220-88d0-6140b0d01234', 'Persoon-25', 'DEELNEMER', 1, NULL, NULL, 1, '2026-12-02T07:14:01.817Z', 0, NULL);
INSERT INTO "dienstrooster_person" ("id", "codenaam", "rol", "actief", "wachtwoord_hash", "totp_secret", "sessie_versie", "aangemaakt_op", "wachtwoord_moet_wijzigen", "dienst_type") VALUES ('9177ec28-1f80-4752-9f33-cdd5cf0a1922', 'planner', 'PLANNER', 1, '$2b$12$0ByG.GLdWHX.PMeElIdbk.u4jSzhkVJ5OyExBWXDu93MGbQhgs0Ru', NULL, 1, '2026-12-02T07:14:01.817Z', 0, 'ACHTERWACHT');
INSERT INTO "dienstrooster_person" ("id", "codenaam", "rol", "actief", "wachtwoord_hash", "totp_secret", "sessie_versie", "aangemaakt_op", "wachtwoord_moet_wijzigen", "dienst_type") VALUES ('9b7e6a90-5695-47e7-82da-40ac0ebe5b00', 'Persoon-12', 'DEELNEMER', 1, NULL, NULL, 1, '2026-12-02T07:14:01.817Z', 0, NULL);
INSERT INTO "dienstrooster_person" ("id", "codenaam", "rol", "actief", "wachtwoord_hash", "totp_secret", "sessie_versie", "aangemaakt_op", "wachtwoord_moet_wijzigen", "dienst_type") VALUES ('b22c48ac-758f-4194-9472-c3a3b09a70ae', 'Persoon-22', 'DEELNEMER', 1, NULL, NULL, 1, '2026-12-02T07:14:01.817Z', 0, NULL);
INSERT INTO "dienstrooster_person" ("id", "codenaam", "rol", "actief", "wachtwoord_hash", "totp_secret", "sessie_versie", "aangemaakt_op", "wachtwoord_moet_wijzigen", "dienst_type") VALUES ('b3d863ad-e584-4522-b8f0-cae707ce1fd1', 'Persoon-10', 'DEELNEMER', 1, NULL, NULL, 1, '2026-12-02T07:14:01.817Z', 0, NULL);
INSERT INTO "dienstrooster_person" ("id", "codenaam", "rol", "actief", "wachtwoord_hash", "totp_secret", "sessie_versie", "aangemaakt_op", "wachtwoord_moet_wijzigen", "dienst_type") VALUES ('b85e3957-0c55-4bd6-83ed-5a696d06d92a', 'Persoon-11', 'DEELNEMER', 1, NULL, NULL, 1, '2026-12-02T07:14:01.817Z', 0, NULL);
INSERT INTO "dienstrooster_person" ("id", "codenaam", "rol", "actief", "wachtwoord_hash", "totp_secret", "sessie_versie", "aangemaakt_op", "wachtwoord_moet_wijzigen", "dienst_type") VALUES ('bb257c00-6192-49df-a42b-2e025ba04408', 'Persoon-26', 'DEELNEMER', 1, NULL, NULL, 1, '2026-12-02T07:14:01.817Z', 0, NULL);
INSERT INTO "dienstrooster_person" ("id", "codenaam", "rol", "actief", "wachtwoord_hash", "totp_secret", "sessie_versie", "aangemaakt_op", "wachtwoord_moet_wijzigen", "dienst_type") VALUES ('c645667b-9ace-4784-88aa-bdebbe7a45d1', 'Persoon-06', 'DEELNEMER', 1, NULL, NULL, 1, '2026-12-02T07:14:01.817Z', 0, NULL);
INSERT INTO "dienstrooster_person" ("id", "codenaam", "rol", "actief", "wachtwoord_hash", "totp_secret", "sessie_versie", "aangemaakt_op", "wachtwoord_moet_wijzigen", "dienst_type") VALUES ('d1a3736b-56c7-469d-81d4-7adfee4a7025', 'admin', 'ADMIN', 1, '$2b$12$CarEcCWuHS.kMTprw6dvxusXWGB/TZbX71cLsZiPnAdJNPtbcqmwW', NULL, 1, '2026-12-02T07:14:02.235Z', 0, 'ACHTERWACHT');
INSERT INTO "dienstrooster_person" ("id", "codenaam", "rol", "actief", "wachtwoord_hash", "totp_secret", "sessie_versie", "aangemaakt_op", "wachtwoord_moet_wijzigen", "dienst_type") VALUES ('d7be05c4-b967-42b7-b53a-b02bfce64e20', 'Persoon-18', 'DEELNEMER', 1, NULL, NULL, 1, '2026-12-02T07:14:01.817Z', 0, NULL);
INSERT INTO "dienstrooster_person" ("id", "codenaam", "rol", "actief", "wachtwoord_hash", "totp_secret", "sessie_versie", "aangemaakt_op", "wachtwoord_moet_wijzigen", "dienst_type") VALUES ('d8322c41-ec2d-46a6-a7e7-012393743e37', 'Persoon-19', 'DEELNEMER', 1, NULL, NULL, 1, '2026-12-02T07:14:01.817Z', 0, NULL);
INSERT INTO "dienstrooster_person" ("id", "codenaam", "rol", "actief", "wachtwoord_hash", "totp_secret", "sessie_versie", "aangemaakt_op", "wachtwoord_moet_wijzigen", "dienst_type") VALUES ('da3b69b3-103c-42a9-903c-ba77d205e92a', 'Persoon-28', 'DEELNEMER', 1, NULL, NULL, 1, '2026-12-02T07:14:01.817Z', 0, NULL);
INSERT INTO "dienstrooster_person" ("id", "codenaam", "rol", "actief", "wachtwoord_hash", "totp_secret", "sessie_versie", "aangemaakt_op", "wachtwoord_moet_wijzigen", "dienst_type") VALUES ('daec69bd-9d48-47bb-aea9-e16474ea4e62', 'Persoon-15', 'DEELNEMER', 1, NULL, NULL, 1, '2026-12-02T07:14:01.817Z', 0, NULL);
INSERT INTO "dienstrooster_person" ("id", "codenaam", "rol", "actief", "wachtwoord_hash", "totp_secret", "sessie_versie", "aangemaakt_op", "wachtwoord_moet_wijzigen", "dienst_type") VALUES ('dc83c60f-937e-41af-81b2-6bd7887a9e7e', 'Persoon-05', 'DEELNEMER', 1, NULL, NULL, 1, '2026-12-02T07:14:01.817Z', 0, NULL);
INSERT INTO "dienstrooster_person" ("id", "codenaam", "rol", "actief", "wachtwoord_hash", "totp_secret", "sessie_versie", "aangemaakt_op", "wachtwoord_moet_wijzigen", "dienst_type") VALUES ('e9350a2a-6eec-4ced-9d1b-745e83d5337a', 'Persoon-29', 'DEELNEMER', 1, NULL, NULL, 1, '2026-12-02T07:14:01.817Z', 0, NULL);
INSERT INTO "dienstrooster_person" ("id", "codenaam", "rol", "actief", "wachtwoord_hash", "totp_secret", "sessie_versie", "aangemaakt_op", "wachtwoord_moet_wijzigen", "dienst_type") VALUES ('ea8a14ec-4faa-4f24-ab43-d8c303ec76c8', 'Persoon-20', 'DEELNEMER', 1, NULL, NULL, 1, '2026-12-02T07:14:01.817Z', 0, NULL);
INSERT INTO "dienstrooster_person" ("id", "codenaam", "rol", "actief", "wachtwoord_hash", "totp_secret", "sessie_versie", "aangemaakt_op", "wachtwoord_moet_wijzigen", "dienst_type") VALUES ('eee5e5ec-a74e-45ea-9da3-f0f24c0e585b', 'Persoon-02', 'DEELNEMER', 1, NULL, NULL, 1, '2026-12-02T07:14:01.817Z', 0, NULL);
INSERT INTO "dienstrooster_person" ("id", "codenaam", "rol", "actief", "wachtwoord_hash", "totp_secret", "sessie_versie", "aangemaakt_op", "wachtwoord_moet_wijzigen", "dienst_type") VALUES ('f0a70f1d-8a5d-4844-973b-b3bccc831232', 'Persoon-30', 'DEELNEMER', 1, NULL, NULL, 1, '2026-12-02T07:14:01.817Z', 0, NULL);
INSERT INTO "dienstrooster_person" ("id", "codenaam", "rol", "actief", "wachtwoord_hash", "totp_secret", "sessie_versie", "aangemaakt_op", "wachtwoord_moet_wijzigen", "dienst_type") VALUES ('f44858ce-fbfc-4fee-a611-79dc631f0ee9', 'Persoon-03', 'DEELNEMER', 1, NULL, NULL, 1, '2026-12-02T07:14:01.817Z', 0, NULL);
INSERT INTO "dienstrooster_person_access_link" ("id", "person_id", "token_hash", "geldt_voor_periode_id", "aangemaakt_op", "ingetrokken_op", "laatst_gebruikt_op", "soort", "vervangen_op") VALUES ('0228ff3b-0154-4982-a13e-bfcc259e2536', '9b7e6a90-5695-47e7-82da-40ac0ebe5b00', 'ecc23912f020f0c9bc9b7d1421682a2148123ff4e948d8fc19c692e5f1550b25', '2812adea-ab80-4fab-bd00-08ad9d69b24d', '2026-12-02T07:14:01.817Z', NULL, NULL, 'ROOSTER', NULL);
INSERT INTO "dienstrooster_person_access_link" ("id", "person_id", "token_hash", "geldt_voor_periode_id", "aangemaakt_op", "ingetrokken_op", "laatst_gebruikt_op", "soort", "vervangen_op") VALUES ('0814aca3-3193-49f2-91dd-866d301160ab', 'b3d863ad-e584-4522-b8f0-cae707ce1fd1', '5d05da0e81f35fdfe5ee6cf741e1f21ab5d74f24d330384e26b654adaf9c5fde', '2812adea-ab80-4fab-bd00-08ad9d69b24d', '2026-12-02T07:14:01.817Z', NULL, NULL, 'ROOSTER', NULL);
INSERT INTO "dienstrooster_person_access_link" ("id", "person_id", "token_hash", "geldt_voor_periode_id", "aangemaakt_op", "ingetrokken_op", "laatst_gebruikt_op", "soort", "vervangen_op") VALUES ('089bdd3b-400a-4d46-a2df-19dcf5da35ab', 'eee5e5ec-a74e-45ea-9da3-f0f24c0e585b', '0e2c2550405b60f74e927060182223b6a448b76ef2a29c5fd149cf37464f31c2', '2812adea-ab80-4fab-bd00-08ad9d69b24d', '2026-12-02T07:14:01.817Z', NULL, NULL, 'ROOSTER', NULL);
INSERT INTO "dienstrooster_person_access_link" ("id", "person_id", "token_hash", "geldt_voor_periode_id", "aangemaakt_op", "ingetrokken_op", "laatst_gebruikt_op", "soort", "vervangen_op") VALUES ('141605a4-69c1-4185-a3f7-5cd60b59b40d', 'b22c48ac-758f-4194-9472-c3a3b09a70ae', '1301719b9595cf70eb9436935d16e339c6aa92402fba228018186d92e3fea317', '2812adea-ab80-4fab-bd00-08ad9d69b24d', '2026-12-02T07:14:01.817Z', NULL, NULL, 'ROOSTER', NULL);
INSERT INTO "dienstrooster_person_access_link" ("id", "person_id", "token_hash", "geldt_voor_periode_id", "aangemaakt_op", "ingetrokken_op", "laatst_gebruikt_op", "soort", "vervangen_op") VALUES ('1a1252ce-2b14-4f90-8dbe-fec219944782', '872fcc95-3c91-432b-9480-b13ef55ccfac', 'da36d478e928894fe017aff8bbdbb60421dc5e0f00756e5dde42a9fc1f6e9e26', '2812adea-ab80-4fab-bd00-08ad9d69b24d', '2026-12-02T07:14:01.817Z', NULL, NULL, 'ROOSTER', NULL);
INSERT INTO "dienstrooster_person_access_link" ("id", "person_id", "token_hash", "geldt_voor_periode_id", "aangemaakt_op", "ingetrokken_op", "laatst_gebruikt_op", "soort", "vervangen_op") VALUES ('1db20de3-0172-4f74-8b59-9dcb03a02fcd', '43d5c262-936e-4615-9427-a419d0ad6c74', 'b50ff66a52f57941626ef1a07bb80ffaf0ffa7144c9a9220769ffb86aaae0941', '2812adea-ab80-4fab-bd00-08ad9d69b24d', '2026-12-02T07:14:01.817Z', NULL, NULL, 'ROOSTER', NULL);
INSERT INTO "dienstrooster_person_access_link" ("id", "person_id", "token_hash", "geldt_voor_periode_id", "aangemaakt_op", "ingetrokken_op", "laatst_gebruikt_op", "soort", "vervangen_op") VALUES ('2a44a4ee-6d90-4e3e-8dab-42bcffdd882d', 'da3b69b3-103c-42a9-903c-ba77d205e92a', 'bd28fd58668cb62c6f399818962ba734faeb01a36cd47db31da8b95d0f03ceb1', '2812adea-ab80-4fab-bd00-08ad9d69b24d', '2026-12-02T07:14:01.817Z', NULL, NULL, 'ROOSTER', NULL);
INSERT INTO "dienstrooster_person_access_link" ("id", "person_id", "token_hash", "geldt_voor_periode_id", "aangemaakt_op", "ingetrokken_op", "laatst_gebruikt_op", "soort", "vervangen_op") VALUES ('2d6a5ddd-0ad9-4bdf-a16a-c55415cfd880', 'ea8a14ec-4faa-4f24-ab43-d8c303ec76c8', '462e95c7815a9804a609b4c02829100f58846cc4c8facb9e166db79a6def5cf1', '2812adea-ab80-4fab-bd00-08ad9d69b24d', '2026-12-02T07:14:01.817Z', NULL, NULL, 'ROOSTER', NULL);
INSERT INTO "dienstrooster_person_access_link" ("id", "person_id", "token_hash", "geldt_voor_periode_id", "aangemaakt_op", "ingetrokken_op", "laatst_gebruikt_op", "soort", "vervangen_op") VALUES ('3c2933db-84c4-4505-9330-519d54f6a8c4', '2c51fdc5-5652-492e-bf09-2dde05b3716c', 'a49749cc8d3c4cefc3ef70a44804a3522e3bf3eeb794353ed70c6e57f3d808c0', '2812adea-ab80-4fab-bd00-08ad9d69b24d', '2026-12-02T07:14:01.817Z', NULL, NULL, 'ROOSTER', NULL);
INSERT INTO "dienstrooster_person_access_link" ("id", "person_id", "token_hash", "geldt_voor_periode_id", "aangemaakt_op", "ingetrokken_op", "laatst_gebruikt_op", "soort", "vervangen_op") VALUES ('3d9b3c11-812d-46bf-8c1b-701d52527780', '820119e6-c651-48dd-ab9e-e060145660b3', 'e8af6048fed1db79ecc23f9173835c6f7e31c265849e05b66b4ea18205a1309f', '2812adea-ab80-4fab-bd00-08ad9d69b24d', '2026-12-02T07:14:01.817Z', NULL, NULL, 'ROOSTER', NULL);
INSERT INTO "dienstrooster_person_access_link" ("id", "person_id", "token_hash", "geldt_voor_periode_id", "aangemaakt_op", "ingetrokken_op", "laatst_gebruikt_op", "soort", "vervangen_op") VALUES ('586378e3-7b2e-44a6-a6f9-40c344fc799f', 'f0a70f1d-8a5d-4844-973b-b3bccc831232', 'a653e6c4ba716ca6deca9ac7a92415269e4f4cb4ed1fcb26b38749b685558d92', '2812adea-ab80-4fab-bd00-08ad9d69b24d', '2026-12-02T07:14:01.817Z', NULL, NULL, 'ROOSTER', NULL);
INSERT INTO "dienstrooster_person_access_link" ("id", "person_id", "token_hash", "geldt_voor_periode_id", "aangemaakt_op", "ingetrokken_op", "laatst_gebruikt_op", "soort", "vervangen_op") VALUES ('5bf08c74-3e61-42e8-93ff-baba7e6378b0', 'd8322c41-ec2d-46a6-a7e7-012393743e37', '8d202332290151403c8762a0cccbb257c1581c2845761fb70bf46731bb2efcbb', '2812adea-ab80-4fab-bd00-08ad9d69b24d', '2026-12-02T07:14:01.817Z', NULL, NULL, 'ROOSTER', NULL);
INSERT INTO "dienstrooster_person_access_link" ("id", "person_id", "token_hash", "geldt_voor_periode_id", "aangemaakt_op", "ingetrokken_op", "laatst_gebruikt_op", "soort", "vervangen_op") VALUES ('72e87811-ec14-416e-8578-6bb3167bbb9c', '43d96d9f-7aee-46e4-b304-2c8f3ed7bd98', '61bd354a31be10f5d7d0ad91c1ca46f6d25759c43a03900036995ffec8bd3190', '2812adea-ab80-4fab-bd00-08ad9d69b24d', '2026-12-02T07:14:01.817Z', NULL, NULL, 'ROOSTER', NULL);
INSERT INTO "dienstrooster_person_access_link" ("id", "person_id", "token_hash", "geldt_voor_periode_id", "aangemaakt_op", "ingetrokken_op", "laatst_gebruikt_op", "soort", "vervangen_op") VALUES ('74146904-81f3-46bb-a7b7-e2cd671eaad7', 'daec69bd-9d48-47bb-aea9-e16474ea4e62', '2aeff467c38bf514fe6c2e96a26239fba437632701ed64abde20cbbbf2644ab6', '2812adea-ab80-4fab-bd00-08ad9d69b24d', '2026-12-02T07:14:01.817Z', NULL, NULL, 'ROOSTER', NULL);
INSERT INTO "dienstrooster_person_access_link" ("id", "person_id", "token_hash", "geldt_voor_periode_id", "aangemaakt_op", "ingetrokken_op", "laatst_gebruikt_op", "soort", "vervangen_op") VALUES ('7917946a-4001-472f-98b6-a3672bf7c2dc', '033d935b-58e1-448f-9009-46d333a69124', '4fef416f9530bf0cbeaac631e74af9a163d487b55e7152e317a98c8632999f39', '2812adea-ab80-4fab-bd00-08ad9d69b24d', '2026-12-02T07:14:01.817Z', NULL, NULL, 'ROOSTER', NULL);
INSERT INTO "dienstrooster_person_access_link" ("id", "person_id", "token_hash", "geldt_voor_periode_id", "aangemaakt_op", "ingetrokken_op", "laatst_gebruikt_op", "soort", "vervangen_op") VALUES ('86ae39ee-829d-4e81-9147-edea8ecf03d7', '8cd4aa82-8613-4220-88d0-6140b0d01234', 'dc4fbaeb14de4bdbc94e2936812a0be8d5f123cb4d77560b87242ec5714d37bd', '2812adea-ab80-4fab-bd00-08ad9d69b24d', '2026-12-02T07:14:01.817Z', NULL, NULL, 'ROOSTER', NULL);
INSERT INTO "dienstrooster_person_access_link" ("id", "person_id", "token_hash", "geldt_voor_periode_id", "aangemaakt_op", "ingetrokken_op", "laatst_gebruikt_op", "soort", "vervangen_op") VALUES ('882726ca-4abb-405c-bf91-4590661d3be1', 'bb257c00-6192-49df-a42b-2e025ba04408', '640afe0be2cc0f35651cfc4cc2295eb3692a51682af7daf7bd3dfa5e30867af5', '2812adea-ab80-4fab-bd00-08ad9d69b24d', '2026-12-02T07:14:01.817Z', NULL, NULL, 'ROOSTER', NULL);
INSERT INTO "dienstrooster_person_access_link" ("id", "person_id", "token_hash", "geldt_voor_periode_id", "aangemaakt_op", "ingetrokken_op", "laatst_gebruikt_op", "soort", "vervangen_op") VALUES ('8f03b340-850b-42f9-b088-9caae3067de4', 'f44858ce-fbfc-4fee-a611-79dc631f0ee9', '9da7307999abf03ebd4778291a0b7ab42bfba2815d21dd1a3fbbaa82483c2a55', '2812adea-ab80-4fab-bd00-08ad9d69b24d', '2026-12-02T07:14:01.817Z', NULL, NULL, 'ROOSTER', NULL);
INSERT INTO "dienstrooster_person_access_link" ("id", "person_id", "token_hash", "geldt_voor_periode_id", "aangemaakt_op", "ingetrokken_op", "laatst_gebruikt_op", "soort", "vervangen_op") VALUES ('999fac2e-337a-4e38-8fea-25dbd4586c49', '27ce14c9-9059-4bde-aeb9-e4c9293e99d6', 'ec8472e7864a8dcbe6ae710026d2009fde18d7c471f4627e81b14f83c816a227', '2812adea-ab80-4fab-bd00-08ad9d69b24d', '2026-12-02T07:14:01.817Z', NULL, NULL, 'ROOSTER', NULL);
INSERT INTO "dienstrooster_person_access_link" ("id", "person_id", "token_hash", "geldt_voor_periode_id", "aangemaakt_op", "ingetrokken_op", "laatst_gebruikt_op", "soort", "vervangen_op") VALUES ('9d905c06-1ccd-4995-9e73-d824706ab58a', '236fd7f4-d3b4-44b6-93aa-815f5f061cb9', '174ce8cdb27adcbb2c91132f2ff7ad9538e9079c2334dfc15f2bcec63bc15f12', '2812adea-ab80-4fab-bd00-08ad9d69b24d', '2026-12-02T07:14:01.817Z', NULL, NULL, 'ROOSTER', NULL);
INSERT INTO "dienstrooster_person_access_link" ("id", "person_id", "token_hash", "geldt_voor_periode_id", "aangemaakt_op", "ingetrokken_op", "laatst_gebruikt_op", "soort", "vervangen_op") VALUES ('a6766e16-1113-45c1-a684-c074e9685440', 'e9350a2a-6eec-4ced-9d1b-745e83d5337a', '62fe4a418ab9b2ba32c68da8a99c8bcf4cb68fcdd4ac2a13c2e0e33b23f82585', '2812adea-ab80-4fab-bd00-08ad9d69b24d', '2026-12-02T07:14:01.817Z', NULL, NULL, 'ROOSTER', NULL);
INSERT INTO "dienstrooster_person_access_link" ("id", "person_id", "token_hash", "geldt_voor_periode_id", "aangemaakt_op", "ingetrokken_op", "laatst_gebruikt_op", "soort", "vervangen_op") VALUES ('a829bc60-dd19-4307-be43-f31c10e6a7fa', 'c645667b-9ace-4784-88aa-bdebbe7a45d1', 'b5d96ac9e951f8b91696d8c0fd3f47a9a1fbb5135afae958f62cbd53f732f121', '2812adea-ab80-4fab-bd00-08ad9d69b24d', '2026-12-02T07:14:01.817Z', NULL, NULL, 'ROOSTER', NULL);
INSERT INTO "dienstrooster_person_access_link" ("id", "person_id", "token_hash", "geldt_voor_periode_id", "aangemaakt_op", "ingetrokken_op", "laatst_gebruikt_op", "soort", "vervangen_op") VALUES ('b1be9779-1d41-4df7-91ea-f077f3cef989', 'dc83c60f-937e-41af-81b2-6bd7887a9e7e', 'e366c8848d565592fe09172031db925f13703715766f2177398475c31ec74cde', '2812adea-ab80-4fab-bd00-08ad9d69b24d', '2026-12-02T07:14:01.817Z', NULL, NULL, 'ROOSTER', NULL);
INSERT INTO "dienstrooster_person_access_link" ("id", "person_id", "token_hash", "geldt_voor_periode_id", "aangemaakt_op", "ingetrokken_op", "laatst_gebruikt_op", "soort", "vervangen_op") VALUES ('bd4ad9dd-dc21-4328-8774-90084ca243c9', '197f51d4-b4ff-4711-a94f-34ee3c37aef3', '4393d33fc8d194f4ad20b967c215fd1922e0b99821e0374766d6da7d9bb4aa94', '2812adea-ab80-4fab-bd00-08ad9d69b24d', '2026-12-02T07:14:01.817Z', NULL, NULL, 'ROOSTER', NULL);
INSERT INTO "dienstrooster_person_access_link" ("id", "person_id", "token_hash", "geldt_voor_periode_id", "aangemaakt_op", "ingetrokken_op", "laatst_gebruikt_op", "soort", "vervangen_op") VALUES ('c09a1a08-7d07-4357-9f2f-3df53a6065d7', '4d45f284-d117-432c-9d54-278ac2854ce8', 'f785ca327a5aea8555cf98af2c7baa8889c23290a45145ddda8ad4e875ec80ae', '2812adea-ab80-4fab-bd00-08ad9d69b24d', '2026-12-02T07:14:01.817Z', NULL, NULL, 'ROOSTER', NULL);
INSERT INTO "dienstrooster_person_access_link" ("id", "person_id", "token_hash", "geldt_voor_periode_id", "aangemaakt_op", "ingetrokken_op", "laatst_gebruikt_op", "soort", "vervangen_op") VALUES ('c9bc41e3-0e1d-4064-bd3e-371d2c75eca3', 'b85e3957-0c55-4bd6-83ed-5a696d06d92a', '7af7d280dee82c0705e1638d6f760fd22dd50a0fd0685b7c2a35e191ffe94c0f', '2812adea-ab80-4fab-bd00-08ad9d69b24d', '2026-12-02T07:14:01.817Z', NULL, NULL, 'ROOSTER', NULL);
INSERT INTO "dienstrooster_person_access_link" ("id", "person_id", "token_hash", "geldt_voor_periode_id", "aangemaakt_op", "ingetrokken_op", "laatst_gebruikt_op", "soort", "vervangen_op") VALUES ('cde90aa5-9106-4779-923e-15bf5e8a4494', 'd7be05c4-b967-42b7-b53a-b02bfce64e20', 'dc46415f828408fe8765340ed8901681cdaa2b34c5a8b8847e99ceb998162956', '2812adea-ab80-4fab-bd00-08ad9d69b24d', '2026-12-02T07:14:01.817Z', NULL, NULL, 'ROOSTER', NULL);
INSERT INTO "dienstrooster_person_access_link" ("id", "person_id", "token_hash", "geldt_voor_periode_id", "aangemaakt_op", "ingetrokken_op", "laatst_gebruikt_op", "soort", "vervangen_op") VALUES ('cf42bedb-4e26-4c61-b892-0655a20b4299', '4ca08ba6-71be-458e-b522-5f5a951d1bc8', '38bd25f1bbf143d9ed329a1c75597bfa9dc9bc47161a1a42d66ecf867e81ce36', '2812adea-ab80-4fab-bd00-08ad9d69b24d', '2026-12-02T07:14:01.817Z', NULL, NULL, 'ROOSTER', NULL);
INSERT INTO "dienstrooster_person_access_link" ("id", "person_id", "token_hash", "geldt_voor_periode_id", "aangemaakt_op", "ingetrokken_op", "laatst_gebruikt_op", "soort", "vervangen_op") VALUES ('dce11816-9705-485b-8b1a-a2f79b8ab35d', '687177cf-8ceb-4dd5-ae63-425046e5a327', 'd7f0647b78316de575444b9e1bd8b8cccf7dffc550cc608bfac75ee046a671b8', '2812adea-ab80-4fab-bd00-08ad9d69b24d', '2026-12-02T07:14:01.817Z', NULL, NULL, 'ROOSTER', NULL);
INSERT INTO "dienstrooster_person_access_link" ("id", "person_id", "token_hash", "geldt_voor_periode_id", "aangemaakt_op", "ingetrokken_op", "laatst_gebruikt_op", "soort", "vervangen_op") VALUES ('de047cda-3dec-4a7d-b8f7-201df6406842', '5dad698f-785a-4ba0-a4dd-8bc2b70b26e2', '3f73911312d3546821449de779077aa44c9de47c927473e55146451b8965b6e0', '2812adea-ab80-4fab-bd00-08ad9d69b24d', '2026-12-02T07:14:01.817Z', NULL, NULL, 'ROOSTER', NULL);
INSERT INTO "dienstrooster_person_access_link" ("id", "person_id", "token_hash", "geldt_voor_periode_id", "aangemaakt_op", "ingetrokken_op", "laatst_gebruikt_op", "soort", "vervangen_op") VALUES ('e1463e0a-7c9a-418a-914e-7ea768ba535a', '6d0b7cba-7813-4998-8283-fede38288a8c', '97b01fc7868bf5b4cddf271bb53b112131d5a76de2be0c1ed5c946c6c54cffa4', '2812adea-ab80-4fab-bd00-08ad9d69b24d', '2026-12-02T07:14:01.817Z', NULL, NULL, 'ROOSTER', NULL);
INSERT INTO "dienstrooster_pool" ("id", "naam", "type", "ruleset_id", "verdeelmodus", "actief", "aangemaakt_op") VALUES ('1496bfc7-9d48-4d3f-ab48-2a614f6bec58', 'Achterwacht', 'ACHTERWACHT', '99b46647-13f4-4440-af03-340c929514a7', 'GELIJK', 1, '2026-12-02T07:14:01.817Z');
INSERT INTO "dienstrooster_pool" ("id", "naam", "type", "ruleset_id", "verdeelmodus", "actief", "aangemaakt_op") VALUES ('b8ce11ff-6aa6-42ae-ac17-437fe6813fa7', 'AIOS', 'AIOS', 'b2d69c1d-c8c4-4ad5-9f8b-823d7b6aa65b', 'NAAR_RATO', 1, '2026-12-02T07:14:02.240Z');
INSERT INTO "dienstrooster_pool_membership" ("id", "person_id", "pool_id", "deelnamefactor", "geldig_vanaf", "geldig_tot") VALUES ('052b96b9-9680-4171-bc4f-551da44fa811', 'eee5e5ec-a74e-45ea-9da3-f0f24c0e585b', '1496bfc7-9d48-4d3f-ab48-2a614f6bec58', 1, '2027-01-15', '2030-01-14');
INSERT INTO "dienstrooster_pool_membership" ("id", "person_id", "pool_id", "deelnamefactor", "geldig_vanaf", "geldig_tot") VALUES ('09799c29-4bbb-49ad-8b9b-11f53db7c70f', 'dc83c60f-937e-41af-81b2-6bd7887a9e7e', '1496bfc7-9d48-4d3f-ab48-2a614f6bec58', 1, '2027-01-15', '2030-01-14');
INSERT INTO "dienstrooster_pool_membership" ("id", "person_id", "pool_id", "deelnamefactor", "geldig_vanaf", "geldig_tot") VALUES ('29040042-92e3-4a48-99c9-47ae2f0f012a', '43d5c262-936e-4615-9427-a419d0ad6c74', '1496bfc7-9d48-4d3f-ab48-2a614f6bec58', 1, '2027-01-15', '2030-01-14');
INSERT INTO "dienstrooster_pool_membership" ("id", "person_id", "pool_id", "deelnamefactor", "geldig_vanaf", "geldig_tot") VALUES ('2ae74efa-e9e1-4f94-800a-18d8d6a26159', 'b85e3957-0c55-4bd6-83ed-5a696d06d92a', '1496bfc7-9d48-4d3f-ab48-2a614f6bec58', 1, '2027-01-15', '2030-01-14');
INSERT INTO "dienstrooster_pool_membership" ("id", "person_id", "pool_id", "deelnamefactor", "geldig_vanaf", "geldig_tot") VALUES ('428fd581-ac46-4033-bdc4-9724881fa435', '687177cf-8ceb-4dd5-ae63-425046e5a327', '1496bfc7-9d48-4d3f-ab48-2a614f6bec58', 1, '2027-01-15', '2030-01-14');
INSERT INTO "dienstrooster_pool_membership" ("id", "person_id", "pool_id", "deelnamefactor", "geldig_vanaf", "geldig_tot") VALUES ('4f7553ab-2139-4a03-b048-127c850e058b', 'b22c48ac-758f-4194-9472-c3a3b09a70ae', '1496bfc7-9d48-4d3f-ab48-2a614f6bec58', 1, '2027-01-15', '2030-01-14');
INSERT INTO "dienstrooster_pool_membership" ("id", "person_id", "pool_id", "deelnamefactor", "geldig_vanaf", "geldig_tot") VALUES ('58f0e55e-4b87-4a3a-acc2-d8a9ebaca64e', 'd7be05c4-b967-42b7-b53a-b02bfce64e20', '1496bfc7-9d48-4d3f-ab48-2a614f6bec58', 1, '2027-01-15', '2030-01-14');
INSERT INTO "dienstrooster_pool_membership" ("id", "person_id", "pool_id", "deelnamefactor", "geldig_vanaf", "geldig_tot") VALUES ('652649a6-86ae-47a5-b55a-7fbe4c149c01', 'b3d863ad-e584-4522-b8f0-cae707ce1fd1', '1496bfc7-9d48-4d3f-ab48-2a614f6bec58', 1, '2027-01-15', '2030-01-14');
INSERT INTO "dienstrooster_pool_membership" ("id", "person_id", "pool_id", "deelnamefactor", "geldig_vanaf", "geldig_tot") VALUES ('6d243ffb-f89c-4cc7-ab07-ffd8889d64cc', '4ca08ba6-71be-458e-b522-5f5a951d1bc8', '1496bfc7-9d48-4d3f-ab48-2a614f6bec58', 1, '2027-01-15', '2030-01-14');
INSERT INTO "dienstrooster_pool_membership" ("id", "person_id", "pool_id", "deelnamefactor", "geldig_vanaf", "geldig_tot") VALUES ('70e9c4e1-08b5-4a6e-a6ee-a8554cb0a0c9', '5dad698f-785a-4ba0-a4dd-8bc2b70b26e2', '1496bfc7-9d48-4d3f-ab48-2a614f6bec58', 1, '2027-01-15', '2030-01-14');
INSERT INTO "dienstrooster_pool_membership" ("id", "person_id", "pool_id", "deelnamefactor", "geldig_vanaf", "geldig_tot") VALUES ('8e0e1165-96f0-4b1f-a3cb-b3dbd0c13fbf', 'daec69bd-9d48-47bb-aea9-e16474ea4e62', '1496bfc7-9d48-4d3f-ab48-2a614f6bec58', 1, '2027-01-15', '2030-01-14');
INSERT INTO "dienstrooster_pool_membership" ("id", "person_id", "pool_id", "deelnamefactor", "geldig_vanaf", "geldig_tot") VALUES ('9977975c-5364-4184-a5b9-7ac8fb42ac55', 'ea8a14ec-4faa-4f24-ab43-d8c303ec76c8', '1496bfc7-9d48-4d3f-ab48-2a614f6bec58', 1, '2027-01-15', '2030-01-14');
INSERT INTO "dienstrooster_pool_membership" ("id", "person_id", "pool_id", "deelnamefactor", "geldig_vanaf", "geldig_tot") VALUES ('99794ad3-d7bd-4086-9050-b19c3fd575a3', '820119e6-c651-48dd-ab9e-e060145660b3', '1496bfc7-9d48-4d3f-ab48-2a614f6bec58', 1, '2027-01-15', '2030-01-14');
INSERT INTO "dienstrooster_pool_membership" ("id", "person_id", "pool_id", "deelnamefactor", "geldig_vanaf", "geldig_tot") VALUES ('9dab49f1-97f2-40c9-946c-ff73d9cf079b', '033d935b-58e1-448f-9009-46d333a69124', '1496bfc7-9d48-4d3f-ab48-2a614f6bec58', 1, '2027-01-15', '2030-01-14');
INSERT INTO "dienstrooster_pool_membership" ("id", "person_id", "pool_id", "deelnamefactor", "geldig_vanaf", "geldig_tot") VALUES ('a165eb0e-df27-402a-89b8-e063ba0d316a', 'e9350a2a-6eec-4ced-9d1b-745e83d5337a', '1496bfc7-9d48-4d3f-ab48-2a614f6bec58', 1, '2027-01-15', '2030-01-14');
INSERT INTO "dienstrooster_pool_membership" ("id", "person_id", "pool_id", "deelnamefactor", "geldig_vanaf", "geldig_tot") VALUES ('b521be44-07b8-4831-baab-be026adb0b05', 'da3b69b3-103c-42a9-903c-ba77d205e92a', '1496bfc7-9d48-4d3f-ab48-2a614f6bec58', 1, '2027-01-15', '2030-01-14');
INSERT INTO "dienstrooster_pool_membership" ("id", "person_id", "pool_id", "deelnamefactor", "geldig_vanaf", "geldig_tot") VALUES ('b6f69137-c60d-465f-98ff-1c45834d7771', '9b7e6a90-5695-47e7-82da-40ac0ebe5b00', '1496bfc7-9d48-4d3f-ab48-2a614f6bec58', 1, '2027-01-15', '2030-01-14');
INSERT INTO "dienstrooster_pool_membership" ("id", "person_id", "pool_id", "deelnamefactor", "geldig_vanaf", "geldig_tot") VALUES ('b8a6dba9-b2df-4d9f-8043-8b0bdd3797aa', '4d45f284-d117-432c-9d54-278ac2854ce8', '1496bfc7-9d48-4d3f-ab48-2a614f6bec58', 1, '2027-01-15', '2030-01-14');
INSERT INTO "dienstrooster_pool_membership" ("id", "person_id", "pool_id", "deelnamefactor", "geldig_vanaf", "geldig_tot") VALUES ('bc9f9c59-61be-484c-9a3d-e26ccfc7d180', '872fcc95-3c91-432b-9480-b13ef55ccfac', '1496bfc7-9d48-4d3f-ab48-2a614f6bec58', 1, '2027-01-15', '2030-01-14');
INSERT INTO "dienstrooster_pool_membership" ("id", "person_id", "pool_id", "deelnamefactor", "geldig_vanaf", "geldig_tot") VALUES ('be632a72-0e6f-4d9d-8c7f-d3ed09b56489', 'd8322c41-ec2d-46a6-a7e7-012393743e37', '1496bfc7-9d48-4d3f-ab48-2a614f6bec58', 1, '2027-01-15', '2030-01-14');
INSERT INTO "dienstrooster_pool_membership" ("id", "person_id", "pool_id", "deelnamefactor", "geldig_vanaf", "geldig_tot") VALUES ('c3ec8615-54ef-4589-bad9-b850db33d97e', 'f44858ce-fbfc-4fee-a611-79dc631f0ee9', '1496bfc7-9d48-4d3f-ab48-2a614f6bec58', 1, '2027-01-15', '2030-01-14');
INSERT INTO "dienstrooster_pool_membership" ("id", "person_id", "pool_id", "deelnamefactor", "geldig_vanaf", "geldig_tot") VALUES ('c54a15c1-ae63-4201-b587-af360442c44a', 'c645667b-9ace-4784-88aa-bdebbe7a45d1', '1496bfc7-9d48-4d3f-ab48-2a614f6bec58', 1, '2027-01-15', '2030-01-14');
INSERT INTO "dienstrooster_pool_membership" ("id", "person_id", "pool_id", "deelnamefactor", "geldig_vanaf", "geldig_tot") VALUES ('cc5e71c7-f9f0-4662-a80a-195605aa31c6', '27ce14c9-9059-4bde-aeb9-e4c9293e99d6', '1496bfc7-9d48-4d3f-ab48-2a614f6bec58', 1, '2027-01-15', '2030-01-14');
INSERT INTO "dienstrooster_pool_membership" ("id", "person_id", "pool_id", "deelnamefactor", "geldig_vanaf", "geldig_tot") VALUES ('cdcfa194-1b02-4f4e-8c44-0d3ef22f73f3', '197f51d4-b4ff-4711-a94f-34ee3c37aef3', '1496bfc7-9d48-4d3f-ab48-2a614f6bec58', 1, '2027-01-15', '2030-01-14');
INSERT INTO "dienstrooster_pool_membership" ("id", "person_id", "pool_id", "deelnamefactor", "geldig_vanaf", "geldig_tot") VALUES ('d71e8f96-3206-47ce-bd01-396283045528', '2c51fdc5-5652-492e-bf09-2dde05b3716c', '1496bfc7-9d48-4d3f-ab48-2a614f6bec58', 1, '2027-01-15', '2030-01-14');
INSERT INTO "dienstrooster_pool_membership" ("id", "person_id", "pool_id", "deelnamefactor", "geldig_vanaf", "geldig_tot") VALUES ('e5c472fe-f9e2-4729-9990-33aaed5073e0', '236fd7f4-d3b4-44b6-93aa-815f5f061cb9', '1496bfc7-9d48-4d3f-ab48-2a614f6bec58', 1, '2027-01-15', '2030-01-14');
INSERT INTO "dienstrooster_pool_membership" ("id", "person_id", "pool_id", "deelnamefactor", "geldig_vanaf", "geldig_tot") VALUES ('eef28415-3fd2-412c-b07d-1ef47b3cba60', '43d96d9f-7aee-46e4-b304-2c8f3ed7bd98', '1496bfc7-9d48-4d3f-ab48-2a614f6bec58', 1, '2027-01-15', '2030-01-14');
INSERT INTO "dienstrooster_pool_membership" ("id", "person_id", "pool_id", "deelnamefactor", "geldig_vanaf", "geldig_tot") VALUES ('f9371afa-0b3e-4a79-8150-9b2791bd7669', 'f0a70f1d-8a5d-4844-973b-b3bccc831232', '1496bfc7-9d48-4d3f-ab48-2a614f6bec58', 1, '2027-01-15', '2030-01-14');
INSERT INTO "dienstrooster_pool_membership" ("id", "person_id", "pool_id", "deelnamefactor", "geldig_vanaf", "geldig_tot") VALUES ('fd47da8d-11d6-4ff6-87e4-022c25f740bb', '8cd4aa82-8613-4220-88d0-6140b0d01234', '1496bfc7-9d48-4d3f-ab48-2a614f6bec58', 1, '2027-01-15', '2030-01-14');
INSERT INTO "dienstrooster_pool_membership" ("id", "person_id", "pool_id", "deelnamefactor", "geldig_vanaf", "geldig_tot") VALUES ('fea2a47c-67ca-493d-a6b8-a6b209303078', 'bb257c00-6192-49df-a42b-2e025ba04408', '1496bfc7-9d48-4d3f-ab48-2a614f6bec58', 1, '2027-01-15', '2030-01-14');
INSERT INTO "dienstrooster_pool_membership" ("id", "person_id", "pool_id", "deelnamefactor", "geldig_vanaf", "geldig_tot") VALUES ('ffe7b03d-5d35-4176-9b0c-48f216536e18', '6d0b7cba-7813-4998-8283-fede38288a8c', '1496bfc7-9d48-4d3f-ab48-2a614f6bec58', 1, '2027-01-15', '2030-01-14');
INSERT INTO "dienstrooster_reminder_schedule" ("id", "period_id", "dagen_voor_deadline", "actief") VALUES ('d5c9d036-5492-4bde-a792-73bacdb81f71', '2812adea-ab80-4fab-bd00-08ad9d69b24d', 7, 1);
INSERT INTO "dienstrooster_reminder_schedule" ("id", "period_id", "dagen_voor_deadline", "actief") VALUES ('eb9d82b2-ed0c-4863-9862-61e987ea803b', '2812adea-ab80-4fab-bd00-08ad9d69b24d', 1, 1);
INSERT INTO "dienstrooster_ruleset" ("id", "naam", "config_json", "versie", "aangemaakt_op") VALUES ('99b46647-13f4-4440-af03-340c929514a7', 'Default Ruleset', '{"windowWeeks":2,"blockBudget":{"AVOND":{"maxFraction":1},"WEEKEND":{"maxFraction":1},"FEESTDAG":{"maxFraction":1},"parttimeExempt":true},"softBlockBudget":{"AVOND":{"maxFraction":1},"WEEKEND":{"maxFraction":1},"FEESTDAG":{"maxFraction":1}},"softBlockPenalty":3,"softBlockPenaltyPerPriorViolation":1,"softBlockPriorViolationCap":3,"largeBalanceThreshold":2,"bandDeviationPenalty":[10,40,160],"bandDeviationMultiplier":4,"holidaySpreadWithinPeriod":5}', 1, '2026-12-02T07:14:01.817Z');
INSERT INTO "dienstrooster_ruleset" ("id", "naam", "config_json", "versie", "aangemaakt_op") VALUES ('b2d69c1d-c8c4-4ad5-9f8b-823d7b6aa65b', 'AIOS', '{}', 1, '2026-12-02T07:14:02.240Z');
INSERT INTO "dienstrooster_schedule_period" ("id", "pool_id", "naam", "start_datum", "eind_datum", "deadline", "status", "bevroren_ruleset_json", "overloop_bevestigd_op", "gepubliceerd_op", "gepubliceerd_door_person_id", "row_version", "aangemaakt_op", "verwijderd_op", "auto_herinneren", "basis_url", "uitgenodigd_op", "definitief_op", "definitief_door_person_id", "voorlopig_rooster_json", "definitief_deadline", "voorlopig_gemaild_op", "deadline_herinnering_op") VALUES ('2812adea-ab80-4fab-bd00-08ad9d69b24d', '1496bfc7-9d48-4d3f-ab48-2a614f6bec58', '2027-1 (Jan-Jun)', '2027-01-18', '2027-06-20', '2026-12-29T17:00:00Z', 'CONCEPT', NULL, NULL, NULL, NULL, 1, '2026-12-02T07:14:01.817Z', NULL, 1, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL);
INSERT INTO "dienstrooster_shift_slot" ("id", "period_id", "shift_type_id", "datum", "iso_jaar", "iso_week", "weekend_id", "is_feestdag", "feestdag_naam", "feestdag_groep", "benodigd_aantal_personen", "shift_block_id") VALUES ('17c21353-50c6-40cf-b1af-b3c011ccf471', '2812adea-ab80-4fab-bd00-08ad9d69b24d', '754e335a-95de-43e9-8e07-eee74d5f3aed', '2027-01-21', 2027, 3, NULL, 0, NULL, NULL, 1, NULL);
INSERT INTO "dienstrooster_shift_slot" ("id", "period_id", "shift_type_id", "datum", "iso_jaar", "iso_week", "weekend_id", "is_feestdag", "feestdag_naam", "feestdag_groep", "benodigd_aantal_personen", "shift_block_id") VALUES ('1ba8dba5-863b-4f1f-b244-e0dd87654e39', '2812adea-ab80-4fab-bd00-08ad9d69b24d', '754e335a-95de-43e9-8e07-eee74d5f3aed', '2027-01-29', 2027, 4, NULL, 0, NULL, NULL, 1, NULL);
INSERT INTO "dienstrooster_shift_slot" ("id", "period_id", "shift_type_id", "datum", "iso_jaar", "iso_week", "weekend_id", "is_feestdag", "feestdag_naam", "feestdag_groep", "benodigd_aantal_personen", "shift_block_id") VALUES ('2dbd86d6-47a3-4c5b-9a31-f2a62878fe00', '2812adea-ab80-4fab-bd00-08ad9d69b24d', '5977d439-3e5c-445a-8231-43337e11493b', '2027-01-31', 2027, 4, '2027-W04-SUN', 0, NULL, NULL, 1, NULL);
INSERT INTO "dienstrooster_shift_slot" ("id", "period_id", "shift_type_id", "datum", "iso_jaar", "iso_week", "weekend_id", "is_feestdag", "feestdag_naam", "feestdag_groep", "benodigd_aantal_personen", "shift_block_id") VALUES ('56713ea2-754c-40ce-92d1-adffc10f2b11', '2812adea-ab80-4fab-bd00-08ad9d69b24d', '5977d439-3e5c-445a-8231-43337e11493b', '2027-01-30', 2027, 4, '2027-W04-SAT', 0, NULL, NULL, 1, NULL);
INSERT INTO "dienstrooster_shift_slot" ("id", "period_id", "shift_type_id", "datum", "iso_jaar", "iso_week", "weekend_id", "is_feestdag", "feestdag_naam", "feestdag_groep", "benodigd_aantal_personen", "shift_block_id") VALUES ('5e9a0be9-1361-42d0-a152-54f013592e21', '2812adea-ab80-4fab-bd00-08ad9d69b24d', '754e335a-95de-43e9-8e07-eee74d5f3aed', '2027-01-28', 2027, 4, NULL, 0, NULL, NULL, 1, NULL);
INSERT INTO "dienstrooster_shift_slot" ("id", "period_id", "shift_type_id", "datum", "iso_jaar", "iso_week", "weekend_id", "is_feestdag", "feestdag_naam", "feestdag_groep", "benodigd_aantal_personen", "shift_block_id") VALUES ('67ba905e-55b2-4a43-a966-329c2f8c2c4d', '2812adea-ab80-4fab-bd00-08ad9d69b24d', '754e335a-95de-43e9-8e07-eee74d5f3aed', '2027-01-20', 2027, 3, NULL, 0, NULL, NULL, 1, NULL);
INSERT INTO "dienstrooster_shift_slot" ("id", "period_id", "shift_type_id", "datum", "iso_jaar", "iso_week", "weekend_id", "is_feestdag", "feestdag_naam", "feestdag_groep", "benodigd_aantal_personen", "shift_block_id") VALUES ('681e5e96-9730-4ada-8f5e-b82b79acb493', '2812adea-ab80-4fab-bd00-08ad9d69b24d', '754e335a-95de-43e9-8e07-eee74d5f3aed', '2027-01-27', 2027, 4, NULL, 0, NULL, NULL, 1, NULL);
INSERT INTO "dienstrooster_shift_slot" ("id", "period_id", "shift_type_id", "datum", "iso_jaar", "iso_week", "weekend_id", "is_feestdag", "feestdag_naam", "feestdag_groep", "benodigd_aantal_personen", "shift_block_id") VALUES ('77ed46dc-15fe-4171-8024-a6d1f6ba99d4', '2812adea-ab80-4fab-bd00-08ad9d69b24d', '754e335a-95de-43e9-8e07-eee74d5f3aed', '2027-01-22', 2027, 3, NULL, 0, NULL, NULL, 1, NULL);
INSERT INTO "dienstrooster_shift_slot" ("id", "period_id", "shift_type_id", "datum", "iso_jaar", "iso_week", "weekend_id", "is_feestdag", "feestdag_naam", "feestdag_groep", "benodigd_aantal_personen", "shift_block_id") VALUES ('89754c79-de62-46f8-bdb1-da096bd29487', '2812adea-ab80-4fab-bd00-08ad9d69b24d', '754e335a-95de-43e9-8e07-eee74d5f3aed', '2027-01-26', 2027, 4, NULL, 0, NULL, NULL, 1, NULL);
INSERT INTO "dienstrooster_shift_slot" ("id", "period_id", "shift_type_id", "datum", "iso_jaar", "iso_week", "weekend_id", "is_feestdag", "feestdag_naam", "feestdag_groep", "benodigd_aantal_personen", "shift_block_id") VALUES ('a04deed8-046d-4bcd-87dd-11066bf6ad51', '2812adea-ab80-4fab-bd00-08ad9d69b24d', '754e335a-95de-43e9-8e07-eee74d5f3aed', '2027-01-18', 2027, 3, NULL, 0, NULL, NULL, 1, NULL);
INSERT INTO "dienstrooster_shift_slot" ("id", "period_id", "shift_type_id", "datum", "iso_jaar", "iso_week", "weekend_id", "is_feestdag", "feestdag_naam", "feestdag_groep", "benodigd_aantal_personen", "shift_block_id") VALUES ('b58c84f0-131f-44ca-bb4e-6ffed802601b', '2812adea-ab80-4fab-bd00-08ad9d69b24d', '5977d439-3e5c-445a-8231-43337e11493b', '2027-01-23', 2027, 3, '2027-W03-SAT', 0, NULL, NULL, 1, NULL);
INSERT INTO "dienstrooster_shift_slot" ("id", "period_id", "shift_type_id", "datum", "iso_jaar", "iso_week", "weekend_id", "is_feestdag", "feestdag_naam", "feestdag_groep", "benodigd_aantal_personen", "shift_block_id") VALUES ('ee1ffad7-475a-4d4c-8692-d290f9309de2', '2812adea-ab80-4fab-bd00-08ad9d69b24d', '5977d439-3e5c-445a-8231-43337e11493b', '2027-01-24', 2027, 3, '2027-W03-SUN', 0, NULL, NULL, 1, NULL);
INSERT INTO "dienstrooster_shift_slot" ("id", "period_id", "shift_type_id", "datum", "iso_jaar", "iso_week", "weekend_id", "is_feestdag", "feestdag_naam", "feestdag_groep", "benodigd_aantal_personen", "shift_block_id") VALUES ('f1b6e2ec-e012-47b9-910a-3333393a308c', '2812adea-ab80-4fab-bd00-08ad9d69b24d', '754e335a-95de-43e9-8e07-eee74d5f3aed', '2027-01-25', 2027, 4, NULL, 0, NULL, NULL, 1, NULL);
INSERT INTO "dienstrooster_shift_slot" ("id", "period_id", "shift_type_id", "datum", "iso_jaar", "iso_week", "weekend_id", "is_feestdag", "feestdag_naam", "feestdag_groep", "benodigd_aantal_personen", "shift_block_id") VALUES ('fd0b5309-5e14-4bcd-a553-ff0f6daf0b88', '2812adea-ab80-4fab-bd00-08ad9d69b24d', '754e335a-95de-43e9-8e07-eee74d5f3aed', '2027-01-19', 2027, 3, NULL, 0, NULL, NULL, 1, NULL);
INSERT INTO "dienstrooster_shift_type" ("id", "pool_id", "naam", "teller", "start_tijd", "eind_tijd", "code", "soort", "punten") VALUES ('21ba5168-9f4f-40ec-9106-0eb53f3b0c79', 'b8ce11ff-6aa6-42ae-ac17-437fe6813fa7', 'Dagdienst', 'WEEKEND', '08:30', '18:12', 'DD', 'DAG', 1);
INSERT INTO "dienstrooster_shift_type" ("id", "pool_id", "naam", "teller", "start_tijd", "eind_tijd", "code", "soort", "punten") VALUES ('44b8bd0d-c5a4-464b-ad45-227f6e1af2af', 'b8ce11ff-6aa6-42ae-ac17-437fe6813fa7', 'Avonddienst', 'AVOND', '17:36', '23:12', 'AD', 'AVOND', 0.6);
INSERT INTO "dienstrooster_shift_type" ("id", "pool_id", "naam", "teller", "start_tijd", "eind_tijd", "code", "soort", "punten") VALUES ('5977d439-3e5c-445a-8231-43337e11493b', '1496bfc7-9d48-4d3f-ab48-2a614f6bec58', 'Zondag', 'WEEKEND', NULL, NULL, NULL, NULL, NULL);
INSERT INTO "dienstrooster_shift_type" ("id", "pool_id", "naam", "teller", "start_tijd", "eind_tijd", "code", "soort", "punten") VALUES ('659df085-4151-4b64-9bb1-29312b456772', 'b8ce11ff-6aa6-42ae-ac17-437fe6813fa7', 'Avonddienst weekend', 'WEEKEND', '13:30', '23:12', 'ADW', 'AVOND', 1);
INSERT INTO "dienstrooster_shift_type" ("id", "pool_id", "naam", "teller", "start_tijd", "eind_tijd", "code", "soort", "punten") VALUES ('754e335a-95de-43e9-8e07-eee74d5f3aed', '1496bfc7-9d48-4d3f-ab48-2a614f6bec58', 'Avonddienst', 'AVOND', NULL, NULL, NULL, NULL, NULL);
INSERT INTO "dienstrooster_shift_type" ("id", "pool_id", "naam", "teller", "start_tijd", "eind_tijd", "code", "soort", "punten") VALUES ('7bfbf089-9255-453f-be20-6ab116c577ed', 'b8ce11ff-6aa6-42ae-ac17-437fe6813fa7', 'Nachtdienst', 'AVOND', '22:30', '08:30', 'ND', 'NACHT', 1);
INSERT INTO "dienstrooster_shift_type" ("id", "pool_id", "naam", "teller", "start_tijd", "eind_tijd", "code", "soort", "punten") VALUES ('9b3fe20a-4692-4ada-a703-66d5cceb2ac3', '1496bfc7-9d48-4d3f-ab48-2a614f6bec58', 'Feestdag', 'FEESTDAG', NULL, NULL, NULL, NULL, NULL);
INSERT INTO "dienstrooster_shift_type" ("id", "pool_id", "naam", "teller", "start_tijd", "eind_tijd", "code", "soort", "punten") VALUES ('abfcd883-c946-4ac7-af47-1148ea43bc2d', 'b8ce11ff-6aa6-42ae-ac17-437fe6813fa7', 'Uitloopdienst', 'AVOND', '17:36', '20:00', 'UD', 'UITLOOP', 0.2);
INSERT INTO "dienstrooster_shift_type" ("id", "pool_id", "naam", "teller", "start_tijd", "eind_tijd", "code", "soort", "punten") VALUES ('c5f528d5-cc27-4f55-a79b-35bac2209624', '1496bfc7-9d48-4d3f-ab48-2a614f6bec58', 'Zaterdag', 'WEEKEND', NULL, NULL, NULL, NULL, NULL);
INSERT INTO "dienstrooster_submission" ("id", "person_id", "schedule_period_id", "status", "ingediend_op", "row_version", "aangemaakt_op", "deeltijd_gecontroleerd_op") VALUES ('066acd21-e099-47f8-932a-9b8c50d82d9a', 'bb257c00-6192-49df-a42b-2e025ba04408', '2812adea-ab80-4fab-bd00-08ad9d69b24d', 'NIET_BEGONNEN', NULL, 1, '2026-12-02T07:14:01.817Z', NULL);
INSERT INTO "dienstrooster_submission" ("id", "person_id", "schedule_period_id", "status", "ingediend_op", "row_version", "aangemaakt_op", "deeltijd_gecontroleerd_op") VALUES ('167e8891-7087-463e-8dbb-a76b9521c6c2', 'd7be05c4-b967-42b7-b53a-b02bfce64e20', '2812adea-ab80-4fab-bd00-08ad9d69b24d', 'BEZIG', NULL, 1, '2026-12-02T07:14:01.817Z', NULL);
INSERT INTO "dienstrooster_submission" ("id", "person_id", "schedule_period_id", "status", "ingediend_op", "row_version", "aangemaakt_op", "deeltijd_gecontroleerd_op") VALUES ('1c4975f7-d3e2-4642-b5c7-de9bab1e866d', '033d935b-58e1-448f-9009-46d333a69124', '2812adea-ab80-4fab-bd00-08ad9d69b24d', 'BEVESTIGD', '2026-12-02T07:14:01.817Z', 1, '2026-12-02T07:14:01.817Z', NULL);
INSERT INTO "dienstrooster_submission" ("id", "person_id", "schedule_period_id", "status", "ingediend_op", "row_version", "aangemaakt_op", "deeltijd_gecontroleerd_op") VALUES ('1c6ee2da-4a02-44c3-aaf9-b3aac0876751', '197f51d4-b4ff-4711-a94f-34ee3c37aef3', '2812adea-ab80-4fab-bd00-08ad9d69b24d', 'BEZIG', NULL, 1, '2026-12-02T07:14:01.817Z', NULL);
INSERT INTO "dienstrooster_submission" ("id", "person_id", "schedule_period_id", "status", "ingediend_op", "row_version", "aangemaakt_op", "deeltijd_gecontroleerd_op") VALUES ('2042d076-fd9e-4a58-9aa4-47aa2d6fa504', 'b3d863ad-e584-4522-b8f0-cae707ce1fd1', '2812adea-ab80-4fab-bd00-08ad9d69b24d', 'BEVESTIGD', '2026-12-02T07:14:01.817Z', 1, '2026-12-02T07:14:01.817Z', NULL);
INSERT INTO "dienstrooster_submission" ("id", "person_id", "schedule_period_id", "status", "ingediend_op", "row_version", "aangemaakt_op", "deeltijd_gecontroleerd_op") VALUES ('28ac9f7c-2513-4967-92de-1ce06943b89a', '8cd4aa82-8613-4220-88d0-6140b0d01234', '2812adea-ab80-4fab-bd00-08ad9d69b24d', 'NIET_BEGONNEN', NULL, 1, '2026-12-02T07:14:01.817Z', NULL);
INSERT INTO "dienstrooster_submission" ("id", "person_id", "schedule_period_id", "status", "ingediend_op", "row_version", "aangemaakt_op", "deeltijd_gecontroleerd_op") VALUES ('29e30db0-539f-4e5e-842a-35b5188cada9', 'd8322c41-ec2d-46a6-a7e7-012393743e37', '2812adea-ab80-4fab-bd00-08ad9d69b24d', 'BEZIG', NULL, 1, '2026-12-02T07:14:01.817Z', NULL);
INSERT INTO "dienstrooster_submission" ("id", "person_id", "schedule_period_id", "status", "ingediend_op", "row_version", "aangemaakt_op", "deeltijd_gecontroleerd_op") VALUES ('2d2ebcbe-5d03-4cb5-b662-cd93cd3e4f77', '43d96d9f-7aee-46e4-b304-2c8f3ed7bd98', '2812adea-ab80-4fab-bd00-08ad9d69b24d', 'BEZIG', NULL, 1, '2026-12-02T07:14:01.817Z', NULL);
INSERT INTO "dienstrooster_submission" ("id", "person_id", "schedule_period_id", "status", "ingediend_op", "row_version", "aangemaakt_op", "deeltijd_gecontroleerd_op") VALUES ('2e65300c-75b6-4be4-9556-a80ca1536e8c', 'ea8a14ec-4faa-4f24-ab43-d8c303ec76c8', '2812adea-ab80-4fab-bd00-08ad9d69b24d', 'BEZIG', NULL, 1, '2026-12-02T07:14:01.817Z', NULL);
INSERT INTO "dienstrooster_submission" ("id", "person_id", "schedule_period_id", "status", "ingediend_op", "row_version", "aangemaakt_op", "deeltijd_gecontroleerd_op") VALUES ('3080e7b4-f8d0-4f84-be37-8621ba651b79', '9b7e6a90-5695-47e7-82da-40ac0ebe5b00', '2812adea-ab80-4fab-bd00-08ad9d69b24d', 'BEZIG', NULL, 1, '2026-12-02T07:14:01.817Z', NULL);
INSERT INTO "dienstrooster_submission" ("id", "person_id", "schedule_period_id", "status", "ingediend_op", "row_version", "aangemaakt_op", "deeltijd_gecontroleerd_op") VALUES ('373e8377-d000-43e6-9189-f6340ac819eb', '27ce14c9-9059-4bde-aeb9-e4c9293e99d6', '2812adea-ab80-4fab-bd00-08ad9d69b24d', 'NIET_BEGONNEN', NULL, 1, '2026-12-02T07:14:01.817Z', NULL);
INSERT INTO "dienstrooster_submission" ("id", "person_id", "schedule_period_id", "status", "ingediend_op", "row_version", "aangemaakt_op", "deeltijd_gecontroleerd_op") VALUES ('393699fc-e4cd-4350-9f05-950225832d28', '236fd7f4-d3b4-44b6-93aa-815f5f061cb9', '2812adea-ab80-4fab-bd00-08ad9d69b24d', 'BEVESTIGD', '2026-12-02T07:14:01.817Z', 1, '2026-12-02T07:14:01.817Z', NULL);
INSERT INTO "dienstrooster_submission" ("id", "person_id", "schedule_period_id", "status", "ingediend_op", "row_version", "aangemaakt_op", "deeltijd_gecontroleerd_op") VALUES ('3e88757e-03a3-4687-8570-ddca866406f7', 'b22c48ac-758f-4194-9472-c3a3b09a70ae', '2812adea-ab80-4fab-bd00-08ad9d69b24d', 'NIET_BEGONNEN', NULL, 1, '2026-12-02T07:14:01.817Z', NULL);
INSERT INTO "dienstrooster_submission" ("id", "person_id", "schedule_period_id", "status", "ingediend_op", "row_version", "aangemaakt_op", "deeltijd_gecontroleerd_op") VALUES ('44bd4170-d374-4b51-be85-52ee6a47cc9d', 'dc83c60f-937e-41af-81b2-6bd7887a9e7e', '2812adea-ab80-4fab-bd00-08ad9d69b24d', 'BEVESTIGD', '2026-12-02T07:14:01.817Z', 1, '2026-12-02T07:14:01.817Z', NULL);
INSERT INTO "dienstrooster_submission" ("id", "person_id", "schedule_period_id", "status", "ingediend_op", "row_version", "aangemaakt_op", "deeltijd_gecontroleerd_op") VALUES ('461e9e31-b914-4041-9815-f5f8d09613e9', 'f44858ce-fbfc-4fee-a611-79dc631f0ee9', '2812adea-ab80-4fab-bd00-08ad9d69b24d', 'BEVESTIGD', '2026-12-02T07:14:01.817Z', 1, '2026-12-02T07:14:01.817Z', NULL);
INSERT INTO "dienstrooster_submission" ("id", "person_id", "schedule_period_id", "status", "ingediend_op", "row_version", "aangemaakt_op", "deeltijd_gecontroleerd_op") VALUES ('4994bca1-2994-47c9-acc5-049185bf163e', '4ca08ba6-71be-458e-b522-5f5a951d1bc8', '2812adea-ab80-4fab-bd00-08ad9d69b24d', 'BEVESTIGD', '2026-12-02T07:14:01.817Z', 1, '2026-12-02T07:14:01.817Z', NULL);
INSERT INTO "dienstrooster_submission" ("id", "person_id", "schedule_period_id", "status", "ingediend_op", "row_version", "aangemaakt_op", "deeltijd_gecontroleerd_op") VALUES ('4bb0ef04-bc49-4d5b-ba05-a2436468c89e', 'b85e3957-0c55-4bd6-83ed-5a696d06d92a', '2812adea-ab80-4fab-bd00-08ad9d69b24d', 'BEZIG', NULL, 1, '2026-12-02T07:14:01.817Z', NULL);
INSERT INTO "dienstrooster_submission" ("id", "person_id", "schedule_period_id", "status", "ingediend_op", "row_version", "aangemaakt_op", "deeltijd_gecontroleerd_op") VALUES ('54031762-4442-436a-9224-76b86a8d3fbd', 'daec69bd-9d48-47bb-aea9-e16474ea4e62', '2812adea-ab80-4fab-bd00-08ad9d69b24d', 'BEZIG', NULL, 1, '2026-12-02T07:14:01.817Z', NULL);
INSERT INTO "dienstrooster_submission" ("id", "person_id", "schedule_period_id", "status", "ingediend_op", "row_version", "aangemaakt_op", "deeltijd_gecontroleerd_op") VALUES ('59dff4ea-be07-414d-b5b9-e84448e78033', '2c51fdc5-5652-492e-bf09-2dde05b3716c', '2812adea-ab80-4fab-bd00-08ad9d69b24d', 'BEVESTIGD', '2026-12-02T07:14:01.817Z', 1, '2026-12-02T07:14:01.817Z', NULL);
INSERT INTO "dienstrooster_submission" ("id", "person_id", "schedule_period_id", "status", "ingediend_op", "row_version", "aangemaakt_op", "deeltijd_gecontroleerd_op") VALUES ('66e1cb9f-6598-40ac-8543-4e8025ab87a3', 'c645667b-9ace-4784-88aa-bdebbe7a45d1', '2812adea-ab80-4fab-bd00-08ad9d69b24d', 'BEVESTIGD', '2026-12-02T07:14:01.817Z', 1, '2026-12-02T07:14:01.817Z', NULL);
INSERT INTO "dienstrooster_submission" ("id", "person_id", "schedule_period_id", "status", "ingediend_op", "row_version", "aangemaakt_op", "deeltijd_gecontroleerd_op") VALUES ('7d0347ab-da64-4de2-a469-569e1e7d4f79', 'eee5e5ec-a74e-45ea-9da3-f0f24c0e585b', '2812adea-ab80-4fab-bd00-08ad9d69b24d', 'BEVESTIGD', '2026-12-02T07:14:01.817Z', 1, '2026-12-02T07:14:01.817Z', NULL);
INSERT INTO "dienstrooster_submission" ("id", "person_id", "schedule_period_id", "status", "ingediend_op", "row_version", "aangemaakt_op", "deeltijd_gecontroleerd_op") VALUES ('83a9598c-b114-4b64-82c5-d6aa9bf0c300', '820119e6-c651-48dd-ab9e-e060145660b3', '2812adea-ab80-4fab-bd00-08ad9d69b24d', 'NIET_BEGONNEN', NULL, 1, '2026-12-02T07:14:01.817Z', NULL);
INSERT INTO "dienstrooster_submission" ("id", "person_id", "schedule_period_id", "status", "ingediend_op", "row_version", "aangemaakt_op", "deeltijd_gecontroleerd_op") VALUES ('9180d48c-e630-41ad-85ed-b8a0995616d5', '6d0b7cba-7813-4998-8283-fede38288a8c', '2812adea-ab80-4fab-bd00-08ad9d69b24d', 'NIET_BEGONNEN', NULL, 1, '2026-12-02T07:14:01.817Z', NULL);
INSERT INTO "dienstrooster_submission" ("id", "person_id", "schedule_period_id", "status", "ingediend_op", "row_version", "aangemaakt_op", "deeltijd_gecontroleerd_op") VALUES ('91fbf3f4-eab7-41ae-b7fa-08b4539c6efa', 'da3b69b3-103c-42a9-903c-ba77d205e92a', '2812adea-ab80-4fab-bd00-08ad9d69b24d', 'NIET_BEGONNEN', NULL, 1, '2026-12-02T07:14:01.817Z', NULL);
INSERT INTO "dienstrooster_submission" ("id", "person_id", "schedule_period_id", "status", "ingediend_op", "row_version", "aangemaakt_op", "deeltijd_gecontroleerd_op") VALUES ('a4421d72-641f-4cfd-bb53-d03c14dafadd', '5dad698f-785a-4ba0-a4dd-8bc2b70b26e2', '2812adea-ab80-4fab-bd00-08ad9d69b24d', 'NIET_BEGONNEN', NULL, 1, '2026-12-02T07:14:01.817Z', NULL);
INSERT INTO "dienstrooster_submission" ("id", "person_id", "schedule_period_id", "status", "ingediend_op", "row_version", "aangemaakt_op", "deeltijd_gecontroleerd_op") VALUES ('a9fe92bc-2ceb-4c6e-86f4-e66719e2d143', '872fcc95-3c91-432b-9480-b13ef55ccfac', '2812adea-ab80-4fab-bd00-08ad9d69b24d', 'NIET_BEGONNEN', NULL, 1, '2026-12-02T07:14:01.817Z', NULL);
INSERT INTO "dienstrooster_submission" ("id", "person_id", "schedule_period_id", "status", "ingediend_op", "row_version", "aangemaakt_op", "deeltijd_gecontroleerd_op") VALUES ('ad1ad725-54f2-43b7-8cdb-e976d9750fa9', 'f0a70f1d-8a5d-4844-973b-b3bccc831232', '2812adea-ab80-4fab-bd00-08ad9d69b24d', 'NIET_BEGONNEN', NULL, 1, '2026-12-02T07:14:01.817Z', NULL);
INSERT INTO "dienstrooster_submission" ("id", "person_id", "schedule_period_id", "status", "ingediend_op", "row_version", "aangemaakt_op", "deeltijd_gecontroleerd_op") VALUES ('e3149c90-b132-4837-859d-3d696311ab07', '687177cf-8ceb-4dd5-ae63-425046e5a327', '2812adea-ab80-4fab-bd00-08ad9d69b24d', 'BEVESTIGD', '2026-12-02T07:14:01.817Z', 1, '2026-12-02T07:14:01.817Z', NULL);
INSERT INTO "dienstrooster_submission" ("id", "person_id", "schedule_period_id", "status", "ingediend_op", "row_version", "aangemaakt_op", "deeltijd_gecontroleerd_op") VALUES ('e9890ef7-47bb-4e5c-90c4-16b661e74d54', '43d5c262-936e-4615-9427-a419d0ad6c74', '2812adea-ab80-4fab-bd00-08ad9d69b24d', 'BEZIG', NULL, 1, '2026-12-02T07:14:01.817Z', NULL);
INSERT INTO "dienstrooster_submission" ("id", "person_id", "schedule_period_id", "status", "ingediend_op", "row_version", "aangemaakt_op", "deeltijd_gecontroleerd_op") VALUES ('ea122d66-ab62-4251-8fdf-e875e761ed14', '4d45f284-d117-432c-9d54-278ac2854ce8', '2812adea-ab80-4fab-bd00-08ad9d69b24d', 'BEZIG', NULL, 1, '2026-12-02T07:14:01.817Z', NULL);
INSERT INTO "dienstrooster_submission" ("id", "person_id", "schedule_period_id", "status", "ingediend_op", "row_version", "aangemaakt_op", "deeltijd_gecontroleerd_op") VALUES ('f9d8aec5-b560-4f58-b80b-2dd5f70e4108', 'e9350a2a-6eec-4ced-9d1b-745e83d5337a', '2812adea-ab80-4fab-bd00-08ad9d69b24d', 'NIET_BEGONNEN', NULL, 1, '2026-12-02T07:14:01.817Z', NULL);
CREATE UNIQUE INDEX aios_beginstand_uniq
      ON dienstrooster_aios_beginstand(pool_id, person_id);
CREATE UNIQUE INDEX aios_blokkeuze_uniq
      ON dienstrooster_aios_blokkeuze(period_id, blok_id);
CREATE UNIQUE INDEX aios_doel_uniq
      ON dienstrooster_aios_doel(period_id, person_id);
CREATE UNIQUE INDEX aios_reden_uniq
      ON dienstrooster_aios_reden(period_id, person_id, datum);
CREATE INDEX aios_ruil_periode_idx ON dienstrooster_aios_ruil(period_id);
CREATE UNIQUE INDEX aios_wens_uniq
      ON dienstrooster_aios_wens(period_id, person_id);
CREATE INDEX assignment_edit_periode_idx ON dienstrooster_assignment_edit(periode_id);
CREATE INDEX assignment_person_idx
      ON dienstrooster_assignment(person_id);
CREATE INDEX assignment_slot_idx
      ON dienstrooster_assignment(slot_id);
CREATE UNIQUE INDEX assignment_uniq
      ON dienstrooster_assignment(schedule_version_id, slot_id);
CREATE INDEX audit_actor_idx ON dienstrooster_audit_log(actor_id);
CREATE INDEX audit_entiteit_idx ON dienstrooster_audit_log(entiteit, entiteit_id);
CREATE INDEX availability_slot_idx
      ON dienstrooster_availability(slot_id);
CREATE UNIQUE INDEX availability_uniq
      ON dienstrooster_availability(person_id, slot_id);
CREATE UNIQUE INDEX holiday_history_uniq
      ON dienstrooster_holiday_history(person_id, feestdag_groep, jaar);
CREATE INDEX ledger_person_period_idx
      ON dienstrooster_ledger_entry(person_id, geldt_voor_periode_id);
CREATE INDEX notification_person_idx ON dienstrooster_notification(person_id);
CREATE INDEX notification_type_idx ON dienstrooster_notification(type);
CREATE UNIQUE INDEX parttime_pattern_uniq
      ON dienstrooster_parttime_pattern(person_id, weekdag, geldig_vanaf, geldig_tot);
CREATE UNIQUE INDEX pending_undo_scope_id_uniq ON dienstrooster_pending_undo(scope_id);
CREATE UNIQUE INDEX period_excluded_day_uniq
      ON dienstrooster_period_excluded_day(period_id, datum);
CREATE UNIQUE INDEX period_factor_uniq
      ON dienstrooster_period_factor(period_id, person_id);
CREATE UNIQUE INDEX period_fellow_uniq
      ON dienstrooster_period_fellow(period_id, person_id);
CREATE INDEX person_access_link_person_idx
      ON dienstrooster_person_access_link(person_id);
CREATE UNIQUE INDEX pool_membership_uniq
      ON dienstrooster_pool_membership(person_id, pool_id, geldig_vanaf, geldig_tot);
CREATE UNIQUE INDEX prior_assignment_uniq
      ON dienstrooster_prior_assignment(period_id, datum, teller);
CREATE UNIQUE INDEX reminder_run_moment_uniq
      ON dienstrooster_reminder_run(period_id, dagen_voor_deadline, deadline);
CREATE INDEX shift_block_period_idx ON dienstrooster_shift_block(period_id);
CREATE INDEX slot_datum_idx ON dienstrooster_shift_slot(datum);
CREATE INDEX slot_period_idx ON dienstrooster_shift_slot(period_id);
CREATE UNIQUE INDEX submission_uniq
      ON dienstrooster_submission(person_id, schedule_period_id);
CREATE INDEX swap_request_periode_idx ON dienstrooster_swap_request(periode_id);
CREATE INDEX swap_request_status_idx ON dienstrooster_swap_request(status);
