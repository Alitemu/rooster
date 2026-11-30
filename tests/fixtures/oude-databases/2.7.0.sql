CREATE TABLE dienstrooster_absence (
      id TEXT PRIMARY KEY NOT NULL,
      person_id TEXT NOT NULL REFERENCES dienstrooster_person(id),
      van_datum TEXT NOT NULL,
      tot_datum TEXT NOT NULL,
      soort TEXT NOT NULL
        CHECK(soort IN ('VAKANTIE', 'CONGRES', 'ONDERWIJS', 'OVERIG')),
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
      laatst_gebruikt_op TEXT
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
      voorlopig_rooster_json TEXT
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
INSERT INTO "dienstrooster_absence" ("id", "person_id", "van_datum", "tot_datum", "soort", "notitie", "aangemaakt_door", "aangemaakt_op") VALUES ('22c6c9b3-5d37-44a7-bc4b-b05062b6bb33', '75dcedbe-12fc-4fec-a413-a925615b54d2', '2027-03-17', '2027-03-23', 'VAKANTIE', NULL, '75dcedbe-12fc-4fec-a413-a925615b54d2', '2026-11-30T21:40:27.666Z');
INSERT INTO "dienstrooster_absence" ("id", "person_id", "van_datum", "tot_datum", "soort", "notitie", "aangemaakt_door", "aangemaakt_op") VALUES ('232ded72-c0f2-4ea1-bdd8-412515062e06', '4ccb55bf-76dd-49bb-ae16-d9d4bbaaf435', '2027-02-14', '2027-02-21', 'VAKANTIE', NULL, '4ccb55bf-76dd-49bb-ae16-d9d4bbaaf435', '2026-11-30T21:40:27.666Z');
INSERT INTO "dienstrooster_absence" ("id", "person_id", "van_datum", "tot_datum", "soort", "notitie", "aangemaakt_door", "aangemaakt_op") VALUES ('570162f7-7c88-4a73-a184-ef4e183d0db1', 'cb442ce4-c7ee-429a-8cf0-1e8fe4a6c3d9', '2027-04-10', '2027-04-15', 'VAKANTIE', NULL, 'cb442ce4-c7ee-429a-8cf0-1e8fe4a6c3d9', '2026-11-30T21:40:27.666Z');
INSERT INTO "dienstrooster_absence" ("id", "person_id", "van_datum", "tot_datum", "soort", "notitie", "aangemaakt_door", "aangemaakt_op") VALUES ('7228fc36-540d-4000-9140-8fe198dff182', '9e000224-801c-41a4-89ab-23e191584bcf', '2027-02-08', '2027-02-12', 'VAKANTIE', NULL, '9e000224-801c-41a4-89ab-23e191584bcf', '2026-11-30T21:40:27.666Z');
INSERT INTO "dienstrooster_absence" ("id", "person_id", "van_datum", "tot_datum", "soort", "notitie", "aangemaakt_door", "aangemaakt_op") VALUES ('7aa45e7a-a71a-49bc-8068-0ab2e98f1e8d', '5838abbe-77f9-414c-8b1e-ecea9d168e54', '2027-04-24', '2027-04-28', 'VAKANTIE', NULL, '5838abbe-77f9-414c-8b1e-ecea9d168e54', '2026-11-30T21:40:27.666Z');
INSERT INTO "dienstrooster_absence" ("id", "person_id", "van_datum", "tot_datum", "soort", "notitie", "aangemaakt_door", "aangemaakt_op") VALUES ('827a15b8-6eff-4c23-b055-846baea96093', '494ea8ae-0a97-4088-9cb4-3b3fa5b58ed7', '2027-03-24', '2027-03-27', 'VAKANTIE', NULL, '494ea8ae-0a97-4088-9cb4-3b3fa5b58ed7', '2026-11-30T21:40:27.666Z');
INSERT INTO "dienstrooster_absence" ("id", "person_id", "van_datum", "tot_datum", "soort", "notitie", "aangemaakt_door", "aangemaakt_op") VALUES ('baf71b9c-66e0-4f53-b5f1-ef035cb752de', 'b5e9efbf-edd1-471b-9db0-2109b42ed612', '2027-02-08', '2027-02-15', 'VAKANTIE', NULL, 'b5e9efbf-edd1-471b-9db0-2109b42ed612', '2026-11-30T21:40:27.666Z');
INSERT INTO "dienstrooster_absence" ("id", "person_id", "van_datum", "tot_datum", "soort", "notitie", "aangemaakt_door", "aangemaakt_op") VALUES ('cb6222fc-624b-4ee2-a064-8d0972c8d867', 'bfdb94d6-0e72-481a-8edb-c1b42fb8d04f', '2027-02-12', '2027-02-21', 'VAKANTIE', NULL, 'bfdb94d6-0e72-481a-8edb-c1b42fb8d04f', '2026-11-30T21:40:27.666Z');
INSERT INTO "dienstrooster_absence" ("id", "person_id", "van_datum", "tot_datum", "soort", "notitie", "aangemaakt_door", "aangemaakt_op") VALUES ('f1fa707e-48b4-40e9-8abf-32729ee8199b', '51b42043-1374-4b41-bf8b-351be1799b56', '2027-03-01', '2027-03-06', 'VAKANTIE', NULL, '51b42043-1374-4b41-bf8b-351be1799b56', '2026-11-30T21:40:27.666Z');
INSERT INTO "dienstrooster_absence" ("id", "person_id", "van_datum", "tot_datum", "soort", "notitie", "aangemaakt_door", "aangemaakt_op") VALUES ('f70434ed-689f-4b40-a779-85cd6619efda', '28f36517-24a5-4d2f-9d6a-0c4e9a075539', '2027-04-24', '2027-04-29', 'VAKANTIE', NULL, '28f36517-24a5-4d2f-9d6a-0c4e9a075539', '2026-11-30T21:40:27.666Z');
INSERT INTO "dienstrooster_availability" ("id", "person_id", "slot_id", "blocking_level", "source", "bron_pattern_id", "bron_absence_id", "fellow_blok", "aangemaakt_op") VALUES ('021e8d02-feee-4c9e-8367-bbfe5e433d6f', '1f96a6fc-9f06-4b1f-ad0e-210c55a170ae', '665be3f6-447e-4128-809e-3323833206c7', 'ABSOLUUT', 'MANUAL', NULL, NULL, 0, '2026-11-30T21:40:27.666Z');
INSERT INTO "dienstrooster_availability" ("id", "person_id", "slot_id", "blocking_level", "source", "bron_pattern_id", "bron_absence_id", "fellow_blok", "aangemaakt_op") VALUES ('027b7e93-7343-40a7-8b97-c8122dd687c2', '9e000224-801c-41a4-89ab-23e191584bcf', 'c0b944df-b2f9-4d41-8fa0-f386f55d5bb5', 'ABSOLUUT', 'MANUAL', NULL, NULL, 0, '2026-11-30T21:40:27.666Z');
INSERT INTO "dienstrooster_availability" ("id", "person_id", "slot_id", "blocking_level", "source", "bron_pattern_id", "bron_absence_id", "fellow_blok", "aangemaakt_op") VALUES ('0496c5fd-32ce-45b8-96b8-247db0b10852', '5a53326a-7330-4447-bc68-2c04513139ad', '42ddb716-3ade-46b8-b16f-be11b3b9f3d2', 'ABSOLUUT', 'MANUAL', NULL, NULL, 0, '2026-11-30T21:40:27.666Z');
INSERT INTO "dienstrooster_availability" ("id", "person_id", "slot_id", "blocking_level", "source", "bron_pattern_id", "bron_absence_id", "fellow_blok", "aangemaakt_op") VALUES ('06f2f131-d51f-4adf-8a40-8dfefc818897', '9e000224-801c-41a4-89ab-23e191584bcf', '28f860a9-7a89-4c94-8f72-767964d41265', 'ABSOLUUT', 'MANUAL', NULL, NULL, 0, '2026-11-30T21:40:27.666Z');
INSERT INTO "dienstrooster_availability" ("id", "person_id", "slot_id", "blocking_level", "source", "bron_pattern_id", "bron_absence_id", "fellow_blok", "aangemaakt_op") VALUES ('09f5c891-c0b5-40a8-af94-9e53a5362b04', '5838abbe-77f9-414c-8b1e-ecea9d168e54', 'ac680a1a-225c-4c5d-8b5c-b9e7d944928d', 'ABSOLUUT', 'MANUAL', NULL, NULL, 0, '2026-11-30T21:40:27.666Z');
INSERT INTO "dienstrooster_availability" ("id", "person_id", "slot_id", "blocking_level", "source", "bron_pattern_id", "bron_absence_id", "fellow_blok", "aangemaakt_op") VALUES ('0aa16e41-0d82-40f4-a8f5-1801fe4a1d20', '134b3433-69dd-42aa-ac0c-c4cee33bf336', '94950138-57bc-4487-96c0-bc711ef797df', 'ABSOLUUT', 'MANUAL', NULL, NULL, 0, '2026-11-30T21:40:27.666Z');
INSERT INTO "dienstrooster_availability" ("id", "person_id", "slot_id", "blocking_level", "source", "bron_pattern_id", "bron_absence_id", "fellow_blok", "aangemaakt_op") VALUES ('1008ac75-98de-4793-a251-f66bb9cca672', 'e29e31c3-ea04-42e9-9ca1-d9ee665b2a7f', 'ac680a1a-225c-4c5d-8b5c-b9e7d944928d', 'ABSOLUUT', 'MANUAL', NULL, NULL, 0, '2026-11-30T21:40:27.666Z');
INSERT INTO "dienstrooster_availability" ("id", "person_id", "slot_id", "blocking_level", "source", "bron_pattern_id", "bron_absence_id", "fellow_blok", "aangemaakt_op") VALUES ('103ec327-3ae6-4f5f-9052-7b4054fbdd55', '9e000224-801c-41a4-89ab-23e191584bcf', '61c1f535-4d2a-41fd-8e48-eac68bef2f85', 'ABSOLUUT', 'MANUAL', NULL, NULL, 0, '2026-11-30T21:40:27.666Z');
INSERT INTO "dienstrooster_availability" ("id", "person_id", "slot_id", "blocking_level", "source", "bron_pattern_id", "bron_absence_id", "fellow_blok", "aangemaakt_op") VALUES ('1243322c-3903-4aa2-94ba-09b6297e62c8', '5a53326a-7330-4447-bc68-2c04513139ad', 'c48a5b84-a8d5-4e55-90dc-3f13c2c1c33b', 'ABSOLUUT', 'MANUAL', NULL, NULL, 0, '2026-11-30T21:40:27.666Z');
INSERT INTO "dienstrooster_availability" ("id", "person_id", "slot_id", "blocking_level", "source", "bron_pattern_id", "bron_absence_id", "fellow_blok", "aangemaakt_op") VALUES ('12a6b134-8e7e-4986-96fb-94290a540496', '9e000224-801c-41a4-89ab-23e191584bcf', 'dd4fcfa5-7879-4fa4-8fb2-6e9c290cd052', 'ABSOLUUT', 'MANUAL', NULL, NULL, 0, '2026-11-30T21:40:27.666Z');
INSERT INTO "dienstrooster_availability" ("id", "person_id", "slot_id", "blocking_level", "source", "bron_pattern_id", "bron_absence_id", "fellow_blok", "aangemaakt_op") VALUES ('12dca23a-09f8-405e-8cb6-f90d0277a341', '1f96a6fc-9f06-4b1f-ad0e-210c55a170ae', '61c1f535-4d2a-41fd-8e48-eac68bef2f85', 'ABSOLUUT', 'MANUAL', NULL, NULL, 0, '2026-11-30T21:40:27.666Z');
INSERT INTO "dienstrooster_availability" ("id", "person_id", "slot_id", "blocking_level", "source", "bron_pattern_id", "bron_absence_id", "fellow_blok", "aangemaakt_op") VALUES ('24497c1b-e550-4077-9c9f-29100890f830', '134b3433-69dd-42aa-ac0c-c4cee33bf336', '61c1f535-4d2a-41fd-8e48-eac68bef2f85', 'ABSOLUUT', 'MANUAL', NULL, NULL, 0, '2026-11-30T21:40:27.666Z');
INSERT INTO "dienstrooster_availability" ("id", "person_id", "slot_id", "blocking_level", "source", "bron_pattern_id", "bron_absence_id", "fellow_blok", "aangemaakt_op") VALUES ('2b9e8099-024b-4311-937b-e45b3ed0f5e4', '3b071e25-c675-42f2-897c-2ebf31af040d', '665be3f6-447e-4128-809e-3323833206c7', 'ABSOLUUT', 'MANUAL', NULL, NULL, 0, '2026-11-30T21:40:27.666Z');
INSERT INTO "dienstrooster_availability" ("id", "person_id", "slot_id", "blocking_level", "source", "bron_pattern_id", "bron_absence_id", "fellow_blok", "aangemaakt_op") VALUES ('2e4cb17e-f976-40c7-a9af-bce8007ed5f9', 'cb442ce4-c7ee-429a-8cf0-1e8fe4a6c3d9', '42ddb716-3ade-46b8-b16f-be11b3b9f3d2', 'ABSOLUUT', 'MANUAL', NULL, NULL, 0, '2026-11-30T21:40:27.666Z');
INSERT INTO "dienstrooster_availability" ("id", "person_id", "slot_id", "blocking_level", "source", "bron_pattern_id", "bron_absence_id", "fellow_blok", "aangemaakt_op") VALUES ('2fd0b46d-cc69-4ec5-9047-7c6fbbc12d23', '134b3433-69dd-42aa-ac0c-c4cee33bf336', '42ddb716-3ade-46b8-b16f-be11b3b9f3d2', 'ABSOLUUT', 'MANUAL', NULL, NULL, 0, '2026-11-30T21:40:27.666Z');
INSERT INTO "dienstrooster_availability" ("id", "person_id", "slot_id", "blocking_level", "source", "bron_pattern_id", "bron_absence_id", "fellow_blok", "aangemaakt_op") VALUES ('310d3802-3681-44aa-ae9d-c82b6f25b0e0', 'b5e9efbf-edd1-471b-9db0-2109b42ed612', 'dd4fcfa5-7879-4fa4-8fb2-6e9c290cd052', 'LIEVER_NIET', 'MANUAL', NULL, NULL, 0, '2026-11-30T21:40:27.666Z');
INSERT INTO "dienstrooster_availability" ("id", "person_id", "slot_id", "blocking_level", "source", "bron_pattern_id", "bron_absence_id", "fellow_blok", "aangemaakt_op") VALUES ('316450d4-ce31-4485-b41a-c555917824e1', '1f96a6fc-9f06-4b1f-ad0e-210c55a170ae', '94950138-57bc-4487-96c0-bc711ef797df', 'ABSOLUUT', 'MANUAL', NULL, NULL, 0, '2026-11-30T21:40:27.666Z');
INSERT INTO "dienstrooster_availability" ("id", "person_id", "slot_id", "blocking_level", "source", "bron_pattern_id", "bron_absence_id", "fellow_blok", "aangemaakt_op") VALUES ('347412bf-9d24-4e1f-b5c9-3d2ace9d81d4', '9e000224-801c-41a4-89ab-23e191584bcf', '665be3f6-447e-4128-809e-3323833206c7', 'ABSOLUUT', 'MANUAL', NULL, NULL, 0, '2026-11-30T21:40:27.666Z');
INSERT INTO "dienstrooster_availability" ("id", "person_id", "slot_id", "blocking_level", "source", "bron_pattern_id", "bron_absence_id", "fellow_blok", "aangemaakt_op") VALUES ('3538c720-97ea-43da-a518-c1f5b2f68346', '2de0f9ca-6029-4d42-baf0-214de463cd10', '42ddb716-3ade-46b8-b16f-be11b3b9f3d2', 'ABSOLUUT', 'MANUAL', NULL, NULL, 0, '2026-11-30T21:40:27.666Z');
INSERT INTO "dienstrooster_availability" ("id", "person_id", "slot_id", "blocking_level", "source", "bron_pattern_id", "bron_absence_id", "fellow_blok", "aangemaakt_op") VALUES ('3574c3c8-bc48-4250-abb1-fc93f1ba139f', '10287cf6-f1e4-4f68-85b7-f96d4a421e56', '61c1f535-4d2a-41fd-8e48-eac68bef2f85', 'ABSOLUUT', 'MANUAL', NULL, NULL, 0, '2026-11-30T21:40:27.666Z');
INSERT INTO "dienstrooster_availability" ("id", "person_id", "slot_id", "blocking_level", "source", "bron_pattern_id", "bron_absence_id", "fellow_blok", "aangemaakt_op") VALUES ('37734a14-e5a2-4274-8888-3641584cc6ad', '5838abbe-77f9-414c-8b1e-ecea9d168e54', '42ddb716-3ade-46b8-b16f-be11b3b9f3d2', 'ABSOLUUT', 'MANUAL', NULL, NULL, 0, '2026-11-30T21:40:27.666Z');
INSERT INTO "dienstrooster_availability" ("id", "person_id", "slot_id", "blocking_level", "source", "bron_pattern_id", "bron_absence_id", "fellow_blok", "aangemaakt_op") VALUES ('37dbcdc8-c7d2-4aae-a283-babf7fa64fb7', '10287cf6-f1e4-4f68-85b7-f96d4a421e56', '94950138-57bc-4487-96c0-bc711ef797df', 'ABSOLUUT', 'MANUAL', NULL, NULL, 0, '2026-11-30T21:40:27.666Z');
INSERT INTO "dienstrooster_availability" ("id", "person_id", "slot_id", "blocking_level", "source", "bron_pattern_id", "bron_absence_id", "fellow_blok", "aangemaakt_op") VALUES ('39b08d54-87c6-483b-bfd6-0e90ac272459', '5a53326a-7330-4447-bc68-2c04513139ad', 'c0b944df-b2f9-4d41-8fa0-f386f55d5bb5', 'ABSOLUUT', 'MANUAL', NULL, NULL, 0, '2026-11-30T21:40:27.666Z');
INSERT INTO "dienstrooster_availability" ("id", "person_id", "slot_id", "blocking_level", "source", "bron_pattern_id", "bron_absence_id", "fellow_blok", "aangemaakt_op") VALUES ('3f89fc75-a609-44c3-984f-0dfeaa5dde78', '9e000224-801c-41a4-89ab-23e191584bcf', '1b4e63b0-384b-44c9-a684-e4088f630434', 'ABSOLUUT', 'MANUAL', NULL, NULL, 0, '2026-11-30T21:40:27.666Z');
INSERT INTO "dienstrooster_availability" ("id", "person_id", "slot_id", "blocking_level", "source", "bron_pattern_id", "bron_absence_id", "fellow_blok", "aangemaakt_op") VALUES ('49b67061-5c2b-4188-b98c-2b3ed0d9cfc4', '5838abbe-77f9-414c-8b1e-ecea9d168e54', 'c0b944df-b2f9-4d41-8fa0-f386f55d5bb5', 'LIEVER_NIET', 'MANUAL', NULL, NULL, 0, '2026-11-30T21:40:27.666Z');
INSERT INTO "dienstrooster_availability" ("id", "person_id", "slot_id", "blocking_level", "source", "bron_pattern_id", "bron_absence_id", "fellow_blok", "aangemaakt_op") VALUES ('4f39d443-2ac4-4bf2-9de9-25684654ce79', 'b5e9efbf-edd1-471b-9db0-2109b42ed612', 'f03f9376-edd8-4bbe-91cf-6a91b5f7f122', 'ABSOLUUT', 'MANUAL', NULL, NULL, 0, '2026-11-30T21:40:27.666Z');
INSERT INTO "dienstrooster_availability" ("id", "person_id", "slot_id", "blocking_level", "source", "bron_pattern_id", "bron_absence_id", "fellow_blok", "aangemaakt_op") VALUES ('50e0902f-b2c0-4470-97ab-de4e17bd8159', 'e29e31c3-ea04-42e9-9ca1-d9ee665b2a7f', '42ddb716-3ade-46b8-b16f-be11b3b9f3d2', 'ABSOLUUT', 'MANUAL', NULL, NULL, 0, '2026-11-30T21:40:27.666Z');
INSERT INTO "dienstrooster_availability" ("id", "person_id", "slot_id", "blocking_level", "source", "bron_pattern_id", "bron_absence_id", "fellow_blok", "aangemaakt_op") VALUES ('51cd2c55-a691-43c7-8312-7ad88b2cde02', '9e000224-801c-41a4-89ab-23e191584bcf', '94950138-57bc-4487-96c0-bc711ef797df', 'ABSOLUUT', 'MANUAL', NULL, NULL, 0, '2026-11-30T21:40:27.666Z');
INSERT INTO "dienstrooster_availability" ("id", "person_id", "slot_id", "blocking_level", "source", "bron_pattern_id", "bron_absence_id", "fellow_blok", "aangemaakt_op") VALUES ('527e2101-ead5-4c6d-9608-501763780c8c', '10287cf6-f1e4-4f68-85b7-f96d4a421e56', '665be3f6-447e-4128-809e-3323833206c7', 'ABSOLUUT', 'MANUAL', NULL, NULL, 0, '2026-11-30T21:40:27.666Z');
INSERT INTO "dienstrooster_availability" ("id", "person_id", "slot_id", "blocking_level", "source", "bron_pattern_id", "bron_absence_id", "fellow_blok", "aangemaakt_op") VALUES ('57ed54d4-53e0-4721-8c32-b487f761caf1', '2de0f9ca-6029-4d42-baf0-214de463cd10', 'ac680a1a-225c-4c5d-8b5c-b9e7d944928d', 'ABSOLUUT', 'MANUAL', NULL, NULL, 0, '2026-11-30T21:40:27.666Z');
INSERT INTO "dienstrooster_availability" ("id", "person_id", "slot_id", "blocking_level", "source", "bron_pattern_id", "bron_absence_id", "fellow_blok", "aangemaakt_op") VALUES ('6107214e-efab-434e-bbf2-1c9884f042eb', '1f96a6fc-9f06-4b1f-ad0e-210c55a170ae', 'c48a5b84-a8d5-4e55-90dc-3f13c2c1c33b', 'LIEVER_NIET', 'MANUAL', NULL, NULL, 0, '2026-11-30T21:40:27.666Z');
INSERT INTO "dienstrooster_availability" ("id", "person_id", "slot_id", "blocking_level", "source", "bron_pattern_id", "bron_absence_id", "fellow_blok", "aangemaakt_op") VALUES ('65e84518-c8ab-4641-8457-68307eeef2c4', 'ba80c92b-29a1-4894-8950-6fb97de434b8', '665be3f6-447e-4128-809e-3323833206c7', 'ABSOLUUT', 'MANUAL', NULL, NULL, 0, '2026-11-30T21:40:27.666Z');
INSERT INTO "dienstrooster_availability" ("id", "person_id", "slot_id", "blocking_level", "source", "bron_pattern_id", "bron_absence_id", "fellow_blok", "aangemaakt_op") VALUES ('65eed3db-53bb-4162-a2dd-c920c9bdef6b', '3b071e25-c675-42f2-897c-2ebf31af040d', '1b4e63b0-384b-44c9-a684-e4088f630434', 'ABSOLUUT', 'MANUAL', NULL, NULL, 0, '2026-11-30T21:40:27.666Z');
INSERT INTO "dienstrooster_availability" ("id", "person_id", "slot_id", "blocking_level", "source", "bron_pattern_id", "bron_absence_id", "fellow_blok", "aangemaakt_op") VALUES ('6bb4dcd1-c043-4a6a-acab-b2ac7dd3cf5e', '9b36ff05-3033-4bf9-b092-79bc4047706a', '4134641d-ed44-4e2c-9201-663d665bc85d', 'ABSOLUUT', 'MANUAL', NULL, NULL, 0, '2026-11-30T21:40:27.666Z');
INSERT INTO "dienstrooster_availability" ("id", "person_id", "slot_id", "blocking_level", "source", "bron_pattern_id", "bron_absence_id", "fellow_blok", "aangemaakt_op") VALUES ('6d4952bd-180f-4925-9bf3-0bc6f392b2ac', '9e000224-801c-41a4-89ab-23e191584bcf', 'c48a5b84-a8d5-4e55-90dc-3f13c2c1c33b', 'ABSOLUUT', 'MANUAL', NULL, NULL, 0, '2026-11-30T21:40:27.666Z');
INSERT INTO "dienstrooster_availability" ("id", "person_id", "slot_id", "blocking_level", "source", "bron_pattern_id", "bron_absence_id", "fellow_blok", "aangemaakt_op") VALUES ('6e50b69d-39c5-4ab2-b243-a8b0e2ec523e', '9b36ff05-3033-4bf9-b092-79bc4047706a', 'ac680a1a-225c-4c5d-8b5c-b9e7d944928d', 'ABSOLUUT', 'MANUAL', NULL, NULL, 0, '2026-11-30T21:40:27.666Z');
INSERT INTO "dienstrooster_availability" ("id", "person_id", "slot_id", "blocking_level", "source", "bron_pattern_id", "bron_absence_id", "fellow_blok", "aangemaakt_op") VALUES ('73a452c3-a16c-4aae-bf3b-1b82957cab87', '3b071e25-c675-42f2-897c-2ebf31af040d', 'ff367d23-9472-4c46-8703-622cb25fc9f4', 'ABSOLUUT', 'MANUAL', NULL, NULL, 0, '2026-11-30T21:40:27.666Z');
INSERT INTO "dienstrooster_availability" ("id", "person_id", "slot_id", "blocking_level", "source", "bron_pattern_id", "bron_absence_id", "fellow_blok", "aangemaakt_op") VALUES ('76ed2cf3-d146-41d7-adf0-0b3710688d04', '9b36ff05-3033-4bf9-b092-79bc4047706a', 'f03f9376-edd8-4bbe-91cf-6a91b5f7f122', 'ABSOLUUT', 'MANUAL', NULL, NULL, 0, '2026-11-30T21:40:27.666Z');
INSERT INTO "dienstrooster_availability" ("id", "person_id", "slot_id", "blocking_level", "source", "bron_pattern_id", "bron_absence_id", "fellow_blok", "aangemaakt_op") VALUES ('78747566-1799-4ad7-b3bf-a4ed915429d7', 'c1bc657f-fcc4-4350-bf1f-360a0dc5347e', '42ddb716-3ade-46b8-b16f-be11b3b9f3d2', 'LIEVER_NIET', 'MANUAL', NULL, NULL, 0, '2026-11-30T21:40:27.666Z');
INSERT INTO "dienstrooster_availability" ("id", "person_id", "slot_id", "blocking_level", "source", "bron_pattern_id", "bron_absence_id", "fellow_blok", "aangemaakt_op") VALUES ('78e62754-5483-48c3-8229-9106c8348b6f', '9e000224-801c-41a4-89ab-23e191584bcf', 'f03f9376-edd8-4bbe-91cf-6a91b5f7f122', 'ABSOLUUT', 'MANUAL', NULL, NULL, 0, '2026-11-30T21:40:27.666Z');
INSERT INTO "dienstrooster_availability" ("id", "person_id", "slot_id", "blocking_level", "source", "bron_pattern_id", "bron_absence_id", "fellow_blok", "aangemaakt_op") VALUES ('7a3160b0-ee88-48c0-bc2f-e186e2ce8ade', '494ea8ae-0a97-4088-9cb4-3b3fa5b58ed7', 'f03f9376-edd8-4bbe-91cf-6a91b5f7f122', 'LIEVER_NIET', 'MANUAL', NULL, NULL, 0, '2026-11-30T21:40:27.666Z');
INSERT INTO "dienstrooster_availability" ("id", "person_id", "slot_id", "blocking_level", "source", "bron_pattern_id", "bron_absence_id", "fellow_blok", "aangemaakt_op") VALUES ('81bcc24e-978e-4f20-9caa-3b3fd6ca36c4', '9e000224-801c-41a4-89ab-23e191584bcf', 'ac680a1a-225c-4c5d-8b5c-b9e7d944928d', 'ABSOLUUT', 'MANUAL', NULL, NULL, 0, '2026-11-30T21:40:27.666Z');
INSERT INTO "dienstrooster_availability" ("id", "person_id", "slot_id", "blocking_level", "source", "bron_pattern_id", "bron_absence_id", "fellow_blok", "aangemaakt_op") VALUES ('84fd44dc-fc0a-4e6b-bec3-efdfe50461fa', '9e000224-801c-41a4-89ab-23e191584bcf', '4134641d-ed44-4e2c-9201-663d665bc85d', 'ABSOLUUT', 'MANUAL', NULL, NULL, 0, '2026-11-30T21:40:27.666Z');
INSERT INTO "dienstrooster_availability" ("id", "person_id", "slot_id", "blocking_level", "source", "bron_pattern_id", "bron_absence_id", "fellow_blok", "aangemaakt_op") VALUES ('9283cc2a-1875-4718-87b4-d18eb89143af', '10287cf6-f1e4-4f68-85b7-f96d4a421e56', 'ac680a1a-225c-4c5d-8b5c-b9e7d944928d', 'ABSOLUUT', 'MANUAL', NULL, NULL, 0, '2026-11-30T21:40:27.666Z');
INSERT INTO "dienstrooster_availability" ("id", "person_id", "slot_id", "blocking_level", "source", "bron_pattern_id", "bron_absence_id", "fellow_blok", "aangemaakt_op") VALUES ('96c0f9c1-c143-431c-b349-ffb44a0ee968', 'ba80c92b-29a1-4894-8950-6fb97de434b8', '94950138-57bc-4487-96c0-bc711ef797df', 'ABSOLUUT', 'MANUAL', NULL, NULL, 0, '2026-11-30T21:40:27.666Z');
INSERT INTO "dienstrooster_availability" ("id", "person_id", "slot_id", "blocking_level", "source", "bron_pattern_id", "bron_absence_id", "fellow_blok", "aangemaakt_op") VALUES ('979b60d9-7306-45cd-88a2-2827a5af8c97', '10287cf6-f1e4-4f68-85b7-f96d4a421e56', 'f03f9376-edd8-4bbe-91cf-6a91b5f7f122', 'ABSOLUUT', 'MANUAL', NULL, NULL, 0, '2026-11-30T21:40:27.666Z');
INSERT INTO "dienstrooster_availability" ("id", "person_id", "slot_id", "blocking_level", "source", "bron_pattern_id", "bron_absence_id", "fellow_blok", "aangemaakt_op") VALUES ('9ac83f1e-11b4-42d4-a519-3d63260137a0', '5838abbe-77f9-414c-8b1e-ecea9d168e54', '1b4e63b0-384b-44c9-a684-e4088f630434', 'LIEVER_NIET', 'MANUAL', NULL, NULL, 0, '2026-11-30T21:40:27.666Z');
INSERT INTO "dienstrooster_availability" ("id", "person_id", "slot_id", "blocking_level", "source", "bron_pattern_id", "bron_absence_id", "fellow_blok", "aangemaakt_op") VALUES ('9c10ba00-8b85-4862-bf34-1130be17ea05', '494ea8ae-0a97-4088-9cb4-3b3fa5b58ed7', '665be3f6-447e-4128-809e-3323833206c7', 'ABSOLUUT', 'MANUAL', NULL, NULL, 0, '2026-11-30T21:40:27.666Z');
INSERT INTO "dienstrooster_availability" ("id", "person_id", "slot_id", "blocking_level", "source", "bron_pattern_id", "bron_absence_id", "fellow_blok", "aangemaakt_op") VALUES ('a4086926-0afc-486d-bb10-b2768788e592', '0b2e5cc8-893f-456a-8fde-89c5c13e3df7', '42ddb716-3ade-46b8-b16f-be11b3b9f3d2', 'LIEVER_NIET', 'MANUAL', NULL, NULL, 0, '2026-11-30T21:40:27.666Z');
INSERT INTO "dienstrooster_availability" ("id", "person_id", "slot_id", "blocking_level", "source", "bron_pattern_id", "bron_absence_id", "fellow_blok", "aangemaakt_op") VALUES ('a8f81cf1-9d48-46e6-b2bc-1f0e4099e108', 'b5e9efbf-edd1-471b-9db0-2109b42ed612', 'ac680a1a-225c-4c5d-8b5c-b9e7d944928d', 'ABSOLUUT', 'MANUAL', NULL, NULL, 0, '2026-11-30T21:40:27.666Z');
INSERT INTO "dienstrooster_availability" ("id", "person_id", "slot_id", "blocking_level", "source", "bron_pattern_id", "bron_absence_id", "fellow_blok", "aangemaakt_op") VALUES ('ab6a8174-433c-45c8-b8ce-2591564ac3bc', '3b071e25-c675-42f2-897c-2ebf31af040d', '94950138-57bc-4487-96c0-bc711ef797df', 'ABSOLUUT', 'MANUAL', NULL, NULL, 0, '2026-11-30T21:40:27.666Z');
INSERT INTO "dienstrooster_availability" ("id", "person_id", "slot_id", "blocking_level", "source", "bron_pattern_id", "bron_absence_id", "fellow_blok", "aangemaakt_op") VALUES ('abca2bd9-4200-427a-befc-0b050a0cebe9', '9e000224-801c-41a4-89ab-23e191584bcf', 'ff367d23-9472-4c46-8703-622cb25fc9f4', 'ABSOLUUT', 'MANUAL', NULL, NULL, 0, '2026-11-30T21:40:27.666Z');
INSERT INTO "dienstrooster_availability" ("id", "person_id", "slot_id", "blocking_level", "source", "bron_pattern_id", "bron_absence_id", "fellow_blok", "aangemaakt_op") VALUES ('b2175ba3-a7d3-4412-8cfc-e17498657b7c', '95f95cf8-775b-40e9-a4e5-1ec1e985fd15', '94950138-57bc-4487-96c0-bc711ef797df', 'LIEVER_NIET', 'MANUAL', NULL, NULL, 0, '2026-11-30T21:40:27.666Z');
INSERT INTO "dienstrooster_availability" ("id", "person_id", "slot_id", "blocking_level", "source", "bron_pattern_id", "bron_absence_id", "fellow_blok", "aangemaakt_op") VALUES ('b3f90f63-99d8-4908-a4e0-8522fb9c6763', 'cb442ce4-c7ee-429a-8cf0-1e8fe4a6c3d9', 'ac680a1a-225c-4c5d-8b5c-b9e7d944928d', 'ABSOLUUT', 'MANUAL', NULL, NULL, 0, '2026-11-30T21:40:27.666Z');
INSERT INTO "dienstrooster_availability" ("id", "person_id", "slot_id", "blocking_level", "source", "bron_pattern_id", "bron_absence_id", "fellow_blok", "aangemaakt_op") VALUES ('b49927bf-17cc-4963-8211-326e6c2ecb64', '9b36ff05-3033-4bf9-b092-79bc4047706a', '665be3f6-447e-4128-809e-3323833206c7', 'ABSOLUUT', 'MANUAL', NULL, NULL, 0, '2026-11-30T21:40:27.666Z');
INSERT INTO "dienstrooster_availability" ("id", "person_id", "slot_id", "blocking_level", "source", "bron_pattern_id", "bron_absence_id", "fellow_blok", "aangemaakt_op") VALUES ('b8215316-80cf-491e-bc64-8bc3b2821a28', '1f96a6fc-9f06-4b1f-ad0e-210c55a170ae', '4134641d-ed44-4e2c-9201-663d665bc85d', 'LIEVER_NIET', 'MANUAL', NULL, NULL, 0, '2026-11-30T21:40:27.666Z');
INSERT INTO "dienstrooster_availability" ("id", "person_id", "slot_id", "blocking_level", "source", "bron_pattern_id", "bron_absence_id", "fellow_blok", "aangemaakt_op") VALUES ('b9191c2a-4f5a-4a8e-bd76-32200353939c', '2de0f9ca-6029-4d42-baf0-214de463cd10', '1b4e63b0-384b-44c9-a684-e4088f630434', 'LIEVER_NIET', 'MANUAL', NULL, NULL, 0, '2026-11-30T21:40:27.666Z');
INSERT INTO "dienstrooster_availability" ("id", "person_id", "slot_id", "blocking_level", "source", "bron_pattern_id", "bron_absence_id", "fellow_blok", "aangemaakt_op") VALUES ('bc9ab746-940d-4633-b82d-bcd57f91b872', 'cb442ce4-c7ee-429a-8cf0-1e8fe4a6c3d9', 'f03f9376-edd8-4bbe-91cf-6a91b5f7f122', 'ABSOLUUT', 'MANUAL', NULL, NULL, 0, '2026-11-30T21:40:27.666Z');
INSERT INTO "dienstrooster_availability" ("id", "person_id", "slot_id", "blocking_level", "source", "bron_pattern_id", "bron_absence_id", "fellow_blok", "aangemaakt_op") VALUES ('c28bcc8f-30d2-4df6-82a6-191c419e6a83', '28f36517-24a5-4d2f-9d6a-0c4e9a075539', '61c1f535-4d2a-41fd-8e48-eac68bef2f85', 'ABSOLUUT', 'MANUAL', NULL, NULL, 0, '2026-11-30T21:40:27.666Z');
INSERT INTO "dienstrooster_availability" ("id", "person_id", "slot_id", "blocking_level", "source", "bron_pattern_id", "bron_absence_id", "fellow_blok", "aangemaakt_op") VALUES ('c40fa577-fd7c-44b2-bb25-50fcf22138af', '3b071e25-c675-42f2-897c-2ebf31af040d', '61c1f535-4d2a-41fd-8e48-eac68bef2f85', 'ABSOLUUT', 'MANUAL', NULL, NULL, 0, '2026-11-30T21:40:27.666Z');
INSERT INTO "dienstrooster_availability" ("id", "person_id", "slot_id", "blocking_level", "source", "bron_pattern_id", "bron_absence_id", "fellow_blok", "aangemaakt_op") VALUES ('c4e2fc00-b872-4240-803b-650dde357901', '5a53326a-7330-4447-bc68-2c04513139ad', '665be3f6-447e-4128-809e-3323833206c7', 'ABSOLUUT', 'MANUAL', NULL, NULL, 0, '2026-11-30T21:40:27.666Z');
INSERT INTO "dienstrooster_availability" ("id", "person_id", "slot_id", "blocking_level", "source", "bron_pattern_id", "bron_absence_id", "fellow_blok", "aangemaakt_op") VALUES ('c58eef73-2b7c-4db8-8642-53600b4c549d', '9e000224-801c-41a4-89ab-23e191584bcf', '42ddb716-3ade-46b8-b16f-be11b3b9f3d2', 'ABSOLUUT', 'MANUAL', NULL, NULL, 0, '2026-11-30T21:40:27.666Z');
INSERT INTO "dienstrooster_availability" ("id", "person_id", "slot_id", "blocking_level", "source", "bron_pattern_id", "bron_absence_id", "fellow_blok", "aangemaakt_op") VALUES ('d3305b1c-5b9e-424e-8358-2c066417408e', 'ba80c92b-29a1-4894-8950-6fb97de434b8', '61c1f535-4d2a-41fd-8e48-eac68bef2f85', 'ABSOLUUT', 'MANUAL', NULL, NULL, 0, '2026-11-30T21:40:27.666Z');
INSERT INTO "dienstrooster_availability" ("id", "person_id", "slot_id", "blocking_level", "source", "bron_pattern_id", "bron_absence_id", "fellow_blok", "aangemaakt_op") VALUES ('da939a46-84f2-4d39-bc77-4cc1415bd2a4', 'c3567e6c-b1a3-4396-bc85-5abc0479a0ef', '42ddb716-3ade-46b8-b16f-be11b3b9f3d2', 'LIEVER_NIET', 'MANUAL', NULL, NULL, 0, '2026-11-30T21:40:27.666Z');
INSERT INTO "dienstrooster_availability" ("id", "person_id", "slot_id", "blocking_level", "source", "bron_pattern_id", "bron_absence_id", "fellow_blok", "aangemaakt_op") VALUES ('ddd0f7ee-6496-4714-85d8-ee4f98fac325', '3b071e25-c675-42f2-897c-2ebf31af040d', '28f860a9-7a89-4c94-8f72-767964d41265', 'LIEVER_NIET', 'MANUAL', NULL, NULL, 0, '2026-11-30T21:40:27.666Z');
INSERT INTO "dienstrooster_availability" ("id", "person_id", "slot_id", "blocking_level", "source", "bron_pattern_id", "bron_absence_id", "fellow_blok", "aangemaakt_op") VALUES ('e51054bf-1411-48cf-9548-225b74a50d98', '134b3433-69dd-42aa-ac0c-c4cee33bf336', '665be3f6-447e-4128-809e-3323833206c7', 'ABSOLUUT', 'MANUAL', NULL, NULL, 0, '2026-11-30T21:40:27.666Z');
INSERT INTO "dienstrooster_availability" ("id", "person_id", "slot_id", "blocking_level", "source", "bron_pattern_id", "bron_absence_id", "fellow_blok", "aangemaakt_op") VALUES ('e722f5fa-9e2b-4d39-87cc-16486b27c1bb', 'cb442ce4-c7ee-429a-8cf0-1e8fe4a6c3d9', '94950138-57bc-4487-96c0-bc711ef797df', 'ABSOLUUT', 'MANUAL', NULL, NULL, 0, '2026-11-30T21:40:27.666Z');
INSERT INTO "dienstrooster_availability" ("id", "person_id", "slot_id", "blocking_level", "source", "bron_pattern_id", "bron_absence_id", "fellow_blok", "aangemaakt_op") VALUES ('ea765111-201a-4c7b-8ed4-9a4371afc2a2', '494ea8ae-0a97-4088-9cb4-3b3fa5b58ed7', '42ddb716-3ade-46b8-b16f-be11b3b9f3d2', 'ABSOLUUT', 'MANUAL', NULL, NULL, 0, '2026-11-30T21:40:27.666Z');
INSERT INTO "dienstrooster_availability" ("id", "person_id", "slot_id", "blocking_level", "source", "bron_pattern_id", "bron_absence_id", "fellow_blok", "aangemaakt_op") VALUES ('eb089514-7437-4be4-8da6-6236d4e62d41', '5a53326a-7330-4447-bc68-2c04513139ad', '94950138-57bc-4487-96c0-bc711ef797df', 'ABSOLUUT', 'MANUAL', NULL, NULL, 0, '2026-11-30T21:40:27.666Z');
INSERT INTO "dienstrooster_availability" ("id", "person_id", "slot_id", "blocking_level", "source", "bron_pattern_id", "bron_absence_id", "fellow_blok", "aangemaakt_op") VALUES ('ef74375e-40d3-4756-b1ec-27f18042aad9', '5a53326a-7330-4447-bc68-2c04513139ad', '61c1f535-4d2a-41fd-8e48-eac68bef2f85', 'ABSOLUUT', 'MANUAL', NULL, NULL, 0, '2026-11-30T21:40:27.666Z');
INSERT INTO "dienstrooster_availability" ("id", "person_id", "slot_id", "blocking_level", "source", "bron_pattern_id", "bron_absence_id", "fellow_blok", "aangemaakt_op") VALUES ('f065e1eb-134d-4550-b87c-85ff74f984bd', '9b36ff05-3033-4bf9-b092-79bc4047706a', '94950138-57bc-4487-96c0-bc711ef797df', 'ABSOLUUT', 'MANUAL', NULL, NULL, 0, '2026-11-30T21:40:27.666Z');
INSERT INTO "dienstrooster_availability" ("id", "person_id", "slot_id", "blocking_level", "source", "bron_pattern_id", "bron_absence_id", "fellow_blok", "aangemaakt_op") VALUES ('f806c44d-a701-4bfa-8fe9-4c2f2a715e2b', 'e29e31c3-ea04-42e9-9ca1-d9ee665b2a7f', '28f860a9-7a89-4c94-8f72-767964d41265', 'LIEVER_NIET', 'MANUAL', NULL, NULL, 0, '2026-11-30T21:40:27.666Z');
INSERT INTO "dienstrooster_availability" ("id", "person_id", "slot_id", "blocking_level", "source", "bron_pattern_id", "bron_absence_id", "fellow_blok", "aangemaakt_op") VALUES ('f92e0929-fd3e-4720-aa1f-be97bd3ab35a', 'b5e9efbf-edd1-471b-9db0-2109b42ed612', '94950138-57bc-4487-96c0-bc711ef797df', 'ABSOLUUT', 'MANUAL', NULL, NULL, 0, '2026-11-30T21:40:27.666Z');
INSERT INTO "dienstrooster_availability" ("id", "person_id", "slot_id", "blocking_level", "source", "bron_pattern_id", "bron_absence_id", "fellow_blok", "aangemaakt_op") VALUES ('fa4ada60-80d7-46e8-a2d4-58d95c9c733e', '5838abbe-77f9-414c-8b1e-ecea9d168e54', '61c1f535-4d2a-41fd-8e48-eac68bef2f85', 'ABSOLUUT', 'MANUAL', NULL, NULL, 0, '2026-11-30T21:40:27.666Z');
INSERT INTO "dienstrooster_availability" ("id", "person_id", "slot_id", "blocking_level", "source", "bron_pattern_id", "bron_absence_id", "fellow_blok", "aangemaakt_op") VALUES ('fa70ec46-4a7b-4430-b9b3-cf9d732f03ec', '134b3433-69dd-42aa-ac0c-c4cee33bf336', 'f03f9376-edd8-4bbe-91cf-6a91b5f7f122', 'ABSOLUUT', 'MANUAL', NULL, NULL, 0, '2026-11-30T21:40:27.666Z');
INSERT INTO "dienstrooster_holiday_history" ("id", "person_id", "feestdag_groep", "jaar", "bron") VALUES ('01650e9e-bc5e-4be3-bcd3-314368c4800d', '494ea8ae-0a97-4088-9cb4-3b3fa5b58ed7', 'KERST', 2028, 'IMPORT');
INSERT INTO "dienstrooster_holiday_history" ("id", "person_id", "feestdag_groep", "jaar", "bron") VALUES ('148e372e-b846-4e76-b566-dc4d9b23daa7', 'c3567e6c-b1a3-4396-bc85-5abc0479a0ef', 'KERST', 2026, 'IMPORT');
INSERT INTO "dienstrooster_holiday_history" ("id", "person_id", "feestdag_groep", "jaar", "bron") VALUES ('18b5c239-c482-4df1-9ff6-8d636bd8f3ef', 'bfdb94d6-0e72-481a-8edb-c1b42fb8d04f', 'PINKSTEREN', 2026, 'IMPORT');
INSERT INTO "dienstrooster_holiday_history" ("id", "person_id", "feestdag_groep", "jaar", "bron") VALUES ('24988f3f-9489-46ef-adb1-34eaea2a9d38', 'a5587dd6-3c04-462d-8c3e-bb25653d0173', 'KONINGSDAG', 2025, 'IMPORT');
INSERT INTO "dienstrooster_holiday_history" ("id", "person_id", "feestdag_groep", "jaar", "bron") VALUES ('511bd29f-ddd6-4903-b74b-b9c1f4b86c8d', '51b42043-1374-4b41-bf8b-351be1799b56', 'KERST', 2027, 'IMPORT');
INSERT INTO "dienstrooster_holiday_history" ("id", "person_id", "feestdag_groep", "jaar", "bron") VALUES ('5ce50eab-769f-4ca9-a90c-5c25c77c3774', 'cb442ce4-c7ee-429a-8cf0-1e8fe4a6c3d9', 'KONINGSDAG', 2028, 'IMPORT');
INSERT INTO "dienstrooster_holiday_history" ("id", "person_id", "feestdag_groep", "jaar", "bron") VALUES ('7b35a3d6-b92d-4909-ae7e-d106a451454f', '28f36517-24a5-4d2f-9d6a-0c4e9a075539', 'PINKSTEREN', 2027, 'IMPORT');
INSERT INTO "dienstrooster_holiday_history" ("id", "person_id", "feestdag_groep", "jaar", "bron") VALUES ('9d280205-f119-47b1-a6cd-942ca83c8e00', 'b5e9efbf-edd1-471b-9db0-2109b42ed612', 'KONINGSDAG', 2026, 'IMPORT');
INSERT INTO "dienstrooster_holiday_history" ("id", "person_id", "feestdag_groep", "jaar", "bron") VALUES ('9e251a77-40ff-4672-91f9-754fb69f851e', '4ccb55bf-76dd-49bb-ae16-d9d4bbaaf435', 'KONINGSDAG', 2027, 'IMPORT');
INSERT INTO "dienstrooster_holiday_history" ("id", "person_id", "feestdag_groep", "jaar", "bron") VALUES ('aad457c1-66e5-4df2-b36d-79913ee94ef0', '10287cf6-f1e4-4f68-85b7-f96d4a421e56', 'PINKSTEREN', 2025, 'IMPORT');
INSERT INTO "dienstrooster_holiday_history" ("id", "person_id", "feestdag_groep", "jaar", "bron") VALUES ('c6b79f18-77ad-456b-a744-716ee41d58ce', 'ba80c92b-29a1-4894-8950-6fb97de434b8', 'KERST', 2025, 'IMPORT');
INSERT INTO "dienstrooster_holiday_history" ("id", "person_id", "feestdag_groep", "jaar", "bron") VALUES ('d20294c5-5f83-4ae1-841e-420f7aed49a8', '9e000224-801c-41a4-89ab-23e191584bcf', 'PASEN', 2028, 'IMPORT');
INSERT INTO "dienstrooster_holiday_history" ("id", "person_id", "feestdag_groep", "jaar", "bron") VALUES ('e836d93f-0eb2-4b41-9262-580ba39be034', '5838abbe-77f9-414c-8b1e-ecea9d168e54', 'PASEN', 2026, 'IMPORT');
INSERT INTO "dienstrooster_holiday_history" ("id", "person_id", "feestdag_groep", "jaar", "bron") VALUES ('f484cb09-d7bc-40e1-a652-8a87af466b89', '75dcedbe-12fc-4fec-a413-a925615b54d2', 'PASEN', 2027, 'IMPORT');
INSERT INTO "dienstrooster_holiday_history" ("id", "person_id", "feestdag_groep", "jaar", "bron") VALUES ('f7da20a6-575b-484a-8544-25ab7a271ace', 'b336feab-e75c-426c-919e-f2d85e2339c7', 'PASEN', 2025, 'IMPORT');
INSERT INTO "dienstrooster_ledger_entry" ("id", "person_id", "pool_id", "teller", "geldt_voor_periode_id", "datum", "delta", "reden", "categorie", "aangemaakt_door", "aangemaakt_op") VALUES ('120c2ad0-f05f-46bb-af44-0079fc19a251', '75dcedbe-12fc-4fec-a413-a925615b54d2', 'a8d9cd8b-d0e6-489e-9926-f611366e435a', 'AVOND', '3bed2283-8fa5-4f89-a2cc-a9623af7fd58', NULL, -1, 'Geïmporteerd beginsaldo', 'BEGINSALDO', '5b0fbb2c-3c19-41df-ae08-ab2548739a8f', '2026-11-30T21:40:27.666Z');
INSERT INTO "dienstrooster_ledger_entry" ("id", "person_id", "pool_id", "teller", "geldt_voor_periode_id", "datum", "delta", "reden", "categorie", "aangemaakt_door", "aangemaakt_op") VALUES ('1cd7d546-8867-4701-a57c-ee3d24f46f7c', '51b42043-1374-4b41-bf8b-351be1799b56', 'a8d9cd8b-d0e6-489e-9926-f611366e435a', 'AVOND', '3bed2283-8fa5-4f89-a2cc-a9623af7fd58', NULL, 1, 'Geïmporteerd beginsaldo', 'BEGINSALDO', '5b0fbb2c-3c19-41df-ae08-ab2548739a8f', '2026-11-30T21:40:27.666Z');
INSERT INTO "dienstrooster_ledger_entry" ("id", "person_id", "pool_id", "teller", "geldt_voor_periode_id", "datum", "delta", "reden", "categorie", "aangemaakt_door", "aangemaakt_op") VALUES ('3049e4ea-74e2-4ea2-b200-fe0905948de0', '10287cf6-f1e4-4f68-85b7-f96d4a421e56', 'a8d9cd8b-d0e6-489e-9926-f611366e435a', 'AVOND', '3bed2283-8fa5-4f89-a2cc-a9623af7fd58', NULL, -1, 'Geïmporteerd beginsaldo', 'BEGINSALDO', '5b0fbb2c-3c19-41df-ae08-ab2548739a8f', '2026-11-30T21:40:27.666Z');
INSERT INTO "dienstrooster_ledger_entry" ("id", "person_id", "pool_id", "teller", "geldt_voor_periode_id", "datum", "delta", "reden", "categorie", "aangemaakt_door", "aangemaakt_op") VALUES ('3dd279d2-12db-47c6-9b6e-268fa0974dbc', 'a5587dd6-3c04-462d-8c3e-bb25653d0173', 'a8d9cd8b-d0e6-489e-9926-f611366e435a', 'AVOND', '3bed2283-8fa5-4f89-a2cc-a9623af7fd58', NULL, 1, 'Geïmporteerd beginsaldo', 'BEGINSALDO', '5b0fbb2c-3c19-41df-ae08-ab2548739a8f', '2026-11-30T21:40:27.666Z');
INSERT INTO "dienstrooster_ledger_entry" ("id", "person_id", "pool_id", "teller", "geldt_voor_periode_id", "datum", "delta", "reden", "categorie", "aangemaakt_door", "aangemaakt_op") VALUES ('3feba2a3-b558-40f3-8f9f-939282e9b8bd', 'b5e9efbf-edd1-471b-9db0-2109b42ed612', 'a8d9cd8b-d0e6-489e-9926-f611366e435a', 'AVOND', '3bed2283-8fa5-4f89-a2cc-a9623af7fd58', NULL, -1, 'Geïmporteerd beginsaldo', 'BEGINSALDO', '5b0fbb2c-3c19-41df-ae08-ab2548739a8f', '2026-11-30T21:40:27.666Z');
INSERT INTO "dienstrooster_ledger_entry" ("id", "person_id", "pool_id", "teller", "geldt_voor_periode_id", "datum", "delta", "reden", "categorie", "aangemaakt_door", "aangemaakt_op") VALUES ('5f365b4d-c5ea-4612-9650-3f77df261e2e', 'ba80c92b-29a1-4894-8950-6fb97de434b8', 'a8d9cd8b-d0e6-489e-9926-f611366e435a', 'AVOND', '3bed2283-8fa5-4f89-a2cc-a9623af7fd58', NULL, -1, 'Geïmporteerd beginsaldo', 'BEGINSALDO', '5b0fbb2c-3c19-41df-ae08-ab2548739a8f', '2026-11-30T21:40:27.666Z');
INSERT INTO "dienstrooster_ledger_entry" ("id", "person_id", "pool_id", "teller", "geldt_voor_periode_id", "datum", "delta", "reden", "categorie", "aangemaakt_door", "aangemaakt_op") VALUES ('b0680818-c30c-4e84-89e8-8a3b8413e746', '5838abbe-77f9-414c-8b1e-ecea9d168e54', 'a8d9cd8b-d0e6-489e-9926-f611366e435a', 'AVOND', '3bed2283-8fa5-4f89-a2cc-a9623af7fd58', NULL, 1, 'Geïmporteerd beginsaldo', 'BEGINSALDO', '5b0fbb2c-3c19-41df-ae08-ab2548739a8f', '2026-11-30T21:40:27.666Z');
INSERT INTO "dienstrooster_notification_template" ("id", "sleutel", "onderwerp", "body_md") VALUES ('15ee8700-cd94-409e-b587-2d1d3c257b93', 'SWAP_REQUESTED', 'Ruilverzoek van {{aanvrager}}', 'Beste {{codenaam}},

{{aanvrager}} wil een dienst met je ruilen.

{{details}}

{{link}}');
INSERT INTO "dienstrooster_notification_template" ("id", "sleutel", "onderwerp", "body_md") VALUES ('1a154eb3-f6ba-49a7-8208-daae772b9ef5', 'PERIOD_OPENED', '{{periode}}: voorkeuren staan open', 'Beste {{codenaam}},

Het rooster voor **{{periode}}** staat open voor invoer.

Geef de dagen waarop je niet kunt werken door vóór **{{deadline}}**.

{{link}}

Vergeet niet je vakantiedagen te blokkeren. Die worden nergens anders vandaan gehaald.');
INSERT INTO "dienstrooster_notification_template" ("id", "sleutel", "onderwerp", "body_md") VALUES ('43bce82a-dae6-4696-9a64-82e86b55dd77', 'SWAP_RESULT', 'Je ruilverzoek is {{uitkomst}}', 'Beste {{codenaam}},

Je ruilverzoek is **{{uitkomst}}**.

{{details}}

{{link}}');
INSERT INTO "dienstrooster_notification_template" ("id", "sleutel", "onderwerp", "body_md") VALUES ('57e2186b-4ee3-471c-8657-83508d429ef4', 'DEADLINE_PASSED', '{{periode}}: de deadline is verstreken', 'Beste {{codenaam}},

De deadline voor **{{periode}}** is verstreken en voorkeuren zijn nu alleen-lezen.

Neem rechtstreeks contact op met de planner als er iets moet veranderen.');
INSERT INTO "dienstrooster_notification_template" ("id", "sleutel", "onderwerp", "body_md") VALUES ('90986d67-4b77-4496-ace1-4059d80a7604', 'PARTTIME_CHECK', '{{periode}}: controleer je deeltijddagen', 'Beste {{codenaam}},

We hebben je deeltijddagen voor **{{periode}}** gegenereerd op basis van je patroon.

Controleer ze goed, vooral rond de jaarwisseling. Daar kunnen weeknummers verschuiven.

{{link}}');
INSERT INTO "dienstrooster_notification_template" ("id", "sleutel", "onderwerp", "body_md") VALUES ('a68302ed-6ec1-41c4-ba3e-b222a2c7eebb', 'BLOCK_OVERRIDDEN', '{{periode}}: een van je voorkeuren kon niet worden gehonoreerd', 'Beste {{codenaam}},

Bij het samenstellen van **{{periode}}** konden we een van je markeringen niet honoreren:

{{details}}

Reden: {{reden}}

Neem contact op met de planner als dit een probleem is.');
INSERT INTO "dienstrooster_notification_template" ("id", "sleutel", "onderwerp", "body_md") VALUES ('b638a065-a0b8-489f-bf92-1d7c165796c5', 'CORRECTION_BOOKED', '{{periode}}: een correctie is geregistreerd', 'Beste {{codenaam}},

Er is een correctie voor je geregistreerd die wordt toegepast op **{{periode}}**.

{{details}}

Reden: {{reden}}');
INSERT INTO "dienstrooster_notification_template" ("id", "sleutel", "onderwerp", "body_md") VALUES ('d6f9934b-523f-40db-92ab-e72b083e74be', 'SCHEDULE_PUBLISHED', '{{periode}}: het rooster is gepubliceerd', 'Beste {{codenaam}},

Het voorlopige rooster voor **{{periode}}** staat klaar. Kijk je diensten na en laat het de planner weten als er iets niet klopt.

{{link}}

Je kunt vanuit je eigen overzicht een ruil met een collega aanvragen.');
INSERT INTO "dienstrooster_notification_template" ("id", "sleutel", "onderwerp", "body_md") VALUES ('d7339b7d-a8b8-4c3f-960c-27ada4d6592b', 'REMINDER', 'Herinnering: voorkeuren {{periode}} nog niet ontvangen', 'Beste {{codenaam}},

We hebben je voorkeuren voor **{{periode}}** nog niet ontvangen.

De deadline is **{{deadline}}**.

{{link}}');
INSERT INTO "dienstrooster_notification_template" ("id", "sleutel", "onderwerp", "body_md") VALUES ('f44ce1d9-3e63-4072-a6dd-f8b543e22a6e', 'FINAL_WARNING', 'Laatste kans: voorkeuren {{periode}} sluiten binnenkort', 'Beste {{codenaam}},

De deadline voor **{{periode}}** is **{{deadline}}** en je voorkeuren ontbreken nog.

Als er niets binnenkomt, wordt het rooster gegenereerd zonder je geblokkeerde dagen.

{{link}}');
INSERT INTO "dienstrooster_parttime_pattern" ("id", "person_id", "weekdag", "frequentie", "geldig_vanaf", "geldig_tot", "aangemaakt_door", "aangemaakt_op") VALUES ('2ad49a72-4694-4104-a808-15d8497b62de', 'b336feab-e75c-426c-919e-f2d85e2339c7', 'DI', 'EVEN_WEKEN', '2027-01-11', '2027-06-13', 'b336feab-e75c-426c-919e-f2d85e2339c7', '2026-11-30T21:40:27.666Z');
INSERT INTO "dienstrooster_parttime_pattern" ("id", "person_id", "weekdag", "frequentie", "geldig_vanaf", "geldig_tot", "aangemaakt_door", "aangemaakt_op") VALUES ('3dfd800e-0c8d-4741-b099-c8b74a352907', '51b42043-1374-4b41-bf8b-351be1799b56', 'DI', 'ONEVEN_WEKEN', '2027-01-11', '2027-06-13', '51b42043-1374-4b41-bf8b-351be1799b56', '2026-11-30T21:40:27.666Z');
INSERT INTO "dienstrooster_parttime_pattern" ("id", "person_id", "weekdag", "frequentie", "geldig_vanaf", "geldig_tot", "aangemaakt_door", "aangemaakt_op") VALUES ('460f6933-7213-491b-9773-1c0935359f89', '5838abbe-77f9-414c-8b1e-ecea9d168e54', 'ZA', 'ONEVEN_WEKEN', '2027-01-11', '2027-06-13', '5838abbe-77f9-414c-8b1e-ecea9d168e54', '2026-11-30T21:40:27.666Z');
INSERT INTO "dienstrooster_parttime_pattern" ("id", "person_id", "weekdag", "frequentie", "geldig_vanaf", "geldig_tot", "aangemaakt_door", "aangemaakt_op") VALUES ('5b038af6-2979-4993-ada6-f4a1db6dd446', 'c3567e6c-b1a3-4396-bc85-5abc0479a0ef', 'VR', 'EVEN_WEKEN', '2027-01-11', '2027-06-13', 'c3567e6c-b1a3-4396-bc85-5abc0479a0ef', '2026-11-30T21:40:27.666Z');
INSERT INTO "dienstrooster_parttime_pattern" ("id", "person_id", "weekdag", "frequentie", "geldig_vanaf", "geldig_tot", "aangemaakt_door", "aangemaakt_op") VALUES ('906aee92-09d9-4f4e-8240-ebca8dc2e95b', 'a5587dd6-3c04-462d-8c3e-bb25653d0173', 'WO', 'ONEVEN_WEKEN', '2027-01-11', '2027-06-13', 'a5587dd6-3c04-462d-8c3e-bb25653d0173', '2026-11-30T21:40:27.666Z');
INSERT INTO "dienstrooster_parttime_pattern" ("id", "person_id", "weekdag", "frequentie", "geldig_vanaf", "geldig_tot", "aangemaakt_door", "aangemaakt_op") VALUES ('b0f269d8-9dad-4edb-935f-3c2e0904dad5', 'b5e9efbf-edd1-471b-9db0-2109b42ed612', 'ZO', 'ELKE_WEEK', '2027-01-11', '2027-06-13', 'b5e9efbf-edd1-471b-9db0-2109b42ed612', '2026-11-30T21:40:27.666Z');
INSERT INTO "dienstrooster_parttime_pattern" ("id", "person_id", "weekdag", "frequentie", "geldig_vanaf", "geldig_tot", "aangemaakt_door", "aangemaakt_op") VALUES ('bf845635-3d1e-4a3f-9343-cbd5d8248c12', 'bfdb94d6-0e72-481a-8edb-c1b42fb8d04f', 'MA', 'EVEN_WEKEN', '2027-01-11', '2027-06-13', 'bfdb94d6-0e72-481a-8edb-c1b42fb8d04f', '2026-11-30T21:40:27.666Z');
INSERT INTO "dienstrooster_parttime_pattern" ("id", "person_id", "weekdag", "frequentie", "geldig_vanaf", "geldig_tot", "aangemaakt_door", "aangemaakt_op") VALUES ('da9e563d-73d5-459b-84fc-081d3d65e4fe', '10287cf6-f1e4-4f68-85b7-f96d4a421e56', 'DO', 'ELKE_WEEK', '2027-01-11', '2027-06-13', '10287cf6-f1e4-4f68-85b7-f96d4a421e56', '2026-11-30T21:40:27.666Z');
INSERT INTO "dienstrooster_parttime_pattern" ("id", "person_id", "weekdag", "frequentie", "geldig_vanaf", "geldig_tot", "aangemaakt_door", "aangemaakt_op") VALUES ('ecf98de2-2701-4380-b71e-d60b07ecc356', 'ba80c92b-29a1-4894-8950-6fb97de434b8', 'MA', 'ELKE_WEEK', '2027-01-11', '2027-06-13', 'ba80c92b-29a1-4894-8950-6fb97de434b8', '2026-11-30T21:40:27.666Z');
INSERT INTO "dienstrooster_parttime_pattern" ("id", "person_id", "weekdag", "frequentie", "geldig_vanaf", "geldig_tot", "aangemaakt_door", "aangemaakt_op") VALUES ('f59cbc42-9b0e-4397-9394-96c2760104fc', '75dcedbe-12fc-4fec-a413-a925615b54d2', 'WO', 'ELKE_WEEK', '2027-01-11', '2027-06-13', '75dcedbe-12fc-4fec-a413-a925615b54d2', '2026-11-30T21:40:27.666Z');
INSERT INTO "dienstrooster_person" ("id", "codenaam", "rol", "actief", "wachtwoord_hash", "totp_secret", "sessie_versie", "aangemaakt_op", "wachtwoord_moet_wijzigen", "dienst_type") VALUES ('01ca33ca-1985-4700-83e7-b346e9b67adc', 'admin', 'ADMIN', 1, '$2b$12$8j/ol7jlxgb2h2S3s1XZYOm53erKFLEeEFWLBo8x9o043MP3eXHB2', NULL, 1, '2026-11-30T21:40:28.167Z', 0, 'ACHTERWACHT');
INSERT INTO "dienstrooster_person" ("id", "codenaam", "rol", "actief", "wachtwoord_hash", "totp_secret", "sessie_versie", "aangemaakt_op", "wachtwoord_moet_wijzigen", "dienst_type") VALUES ('0b2e5cc8-893f-456a-8fde-89c5c13e3df7', 'Persoon-31', 'DEELNEMER', 1, NULL, NULL, 1, '2026-11-30T21:40:27.666Z', 0, NULL);
INSERT INTO "dienstrooster_person" ("id", "codenaam", "rol", "actief", "wachtwoord_hash", "totp_secret", "sessie_versie", "aangemaakt_op", "wachtwoord_moet_wijzigen", "dienst_type") VALUES ('10287cf6-f1e4-4f68-85b7-f96d4a421e56', 'Persoon-04', 'DEELNEMER', 1, NULL, NULL, 1, '2026-11-30T21:40:27.666Z', 0, NULL);
INSERT INTO "dienstrooster_person" ("id", "codenaam", "rol", "actief", "wachtwoord_hash", "totp_secret", "sessie_versie", "aangemaakt_op", "wachtwoord_moet_wijzigen", "dienst_type") VALUES ('134b3433-69dd-42aa-ac0c-c4cee33bf336', 'Persoon-27', 'DEELNEMER', 1, NULL, NULL, 1, '2026-11-30T21:40:27.666Z', 0, NULL);
INSERT INTO "dienstrooster_person" ("id", "codenaam", "rol", "actief", "wachtwoord_hash", "totp_secret", "sessie_versie", "aangemaakt_op", "wachtwoord_moet_wijzigen", "dienst_type") VALUES ('1f96a6fc-9f06-4b1f-ad0e-210c55a170ae', 'Persoon-30', 'DEELNEMER', 1, NULL, NULL, 1, '2026-11-30T21:40:27.666Z', 0, NULL);
INSERT INTO "dienstrooster_person" ("id", "codenaam", "rol", "actief", "wachtwoord_hash", "totp_secret", "sessie_versie", "aangemaakt_op", "wachtwoord_moet_wijzigen", "dienst_type") VALUES ('28f36517-24a5-4d2f-9d6a-0c4e9a075539', 'Persoon-12', 'DEELNEMER', 1, NULL, NULL, 1, '2026-11-30T21:40:27.666Z', 0, NULL);
INSERT INTO "dienstrooster_person" ("id", "codenaam", "rol", "actief", "wachtwoord_hash", "totp_secret", "sessie_versie", "aangemaakt_op", "wachtwoord_moet_wijzigen", "dienst_type") VALUES ('2de0f9ca-6029-4d42-baf0-214de463cd10', 'Persoon-16', 'DEELNEMER', 1, NULL, NULL, 1, '2026-11-30T21:40:27.666Z', 0, NULL);
INSERT INTO "dienstrooster_person" ("id", "codenaam", "rol", "actief", "wachtwoord_hash", "totp_secret", "sessie_versie", "aangemaakt_op", "wachtwoord_moet_wijzigen", "dienst_type") VALUES ('3b071e25-c675-42f2-897c-2ebf31af040d', 'Persoon-20', 'DEELNEMER', 1, NULL, NULL, 1, '2026-11-30T21:40:27.666Z', 0, NULL);
INSERT INTO "dienstrooster_person" ("id", "codenaam", "rol", "actief", "wachtwoord_hash", "totp_secret", "sessie_versie", "aangemaakt_op", "wachtwoord_moet_wijzigen", "dienst_type") VALUES ('4111ca09-5eee-4514-a849-08f8a9d6d7f2', 'Persoon-19', 'DEELNEMER', 1, NULL, NULL, 1, '2026-11-30T21:40:27.666Z', 0, NULL);
INSERT INTO "dienstrooster_person" ("id", "codenaam", "rol", "actief", "wachtwoord_hash", "totp_secret", "sessie_versie", "aangemaakt_op", "wachtwoord_moet_wijzigen", "dienst_type") VALUES ('4310fd11-9499-4a1c-8660-8fd0a75f5bf8', 'Persoon-18', 'DEELNEMER', 1, NULL, NULL, 1, '2026-11-30T21:40:27.666Z', 0, NULL);
INSERT INTO "dienstrooster_person" ("id", "codenaam", "rol", "actief", "wachtwoord_hash", "totp_secret", "sessie_versie", "aangemaakt_op", "wachtwoord_moet_wijzigen", "dienst_type") VALUES ('46fca377-1b83-4b38-a1b2-784ec77577f6', 'Persoon-25', 'DEELNEMER', 1, NULL, NULL, 1, '2026-11-30T21:40:27.666Z', 0, NULL);
INSERT INTO "dienstrooster_person" ("id", "codenaam", "rol", "actief", "wachtwoord_hash", "totp_secret", "sessie_versie", "aangemaakt_op", "wachtwoord_moet_wijzigen", "dienst_type") VALUES ('494ea8ae-0a97-4088-9cb4-3b3fa5b58ed7', 'Persoon-13', 'DEELNEMER', 1, NULL, NULL, 1, '2026-11-30T21:40:27.666Z', 0, NULL);
INSERT INTO "dienstrooster_person" ("id", "codenaam", "rol", "actief", "wachtwoord_hash", "totp_secret", "sessie_versie", "aangemaakt_op", "wachtwoord_moet_wijzigen", "dienst_type") VALUES ('4ccb55bf-76dd-49bb-ae16-d9d4bbaaf435', 'Persoon-11', 'DEELNEMER', 1, NULL, NULL, 1, '2026-11-30T21:40:27.666Z', 0, NULL);
INSERT INTO "dienstrooster_person" ("id", "codenaam", "rol", "actief", "wachtwoord_hash", "totp_secret", "sessie_versie", "aangemaakt_op", "wachtwoord_moet_wijzigen", "dienst_type") VALUES ('51b42043-1374-4b41-bf8b-351be1799b56', 'Persoon-09', 'DEELNEMER', 1, NULL, NULL, 1, '2026-11-30T21:40:27.666Z', 0, NULL);
INSERT INTO "dienstrooster_person" ("id", "codenaam", "rol", "actief", "wachtwoord_hash", "totp_secret", "sessie_versie", "aangemaakt_op", "wachtwoord_moet_wijzigen", "dienst_type") VALUES ('5838abbe-77f9-414c-8b1e-ecea9d168e54', 'Persoon-06', 'DEELNEMER', 1, NULL, NULL, 1, '2026-11-30T21:40:27.666Z', 0, NULL);
INSERT INTO "dienstrooster_person" ("id", "codenaam", "rol", "actief", "wachtwoord_hash", "totp_secret", "sessie_versie", "aangemaakt_op", "wachtwoord_moet_wijzigen", "dienst_type") VALUES ('5a53326a-7330-4447-bc68-2c04513139ad', 'Persoon-29', 'DEELNEMER', 1, NULL, NULL, 1, '2026-11-30T21:40:27.666Z', 0, NULL);
INSERT INTO "dienstrooster_person" ("id", "codenaam", "rol", "actief", "wachtwoord_hash", "totp_secret", "sessie_versie", "aangemaakt_op", "wachtwoord_moet_wijzigen", "dienst_type") VALUES ('5b0fbb2c-3c19-41df-ae08-ab2548739a8f', 'planner', 'PLANNER', 1, '$2b$12$upjszPSDM5vgQFUxiW4uvOZH2rJBnGvJ.arMPcOkGYS8uISLgJkSi', NULL, 1, '2026-11-30T21:40:27.666Z', 0, 'ACHTERWACHT');
INSERT INTO "dienstrooster_person" ("id", "codenaam", "rol", "actief", "wachtwoord_hash", "totp_secret", "sessie_versie", "aangemaakt_op", "wachtwoord_moet_wijzigen", "dienst_type") VALUES ('75dcedbe-12fc-4fec-a413-a925615b54d2', 'Persoon-10', 'DEELNEMER', 1, NULL, NULL, 1, '2026-11-30T21:40:27.666Z', 0, NULL);
INSERT INTO "dienstrooster_person" ("id", "codenaam", "rol", "actief", "wachtwoord_hash", "totp_secret", "sessie_versie", "aangemaakt_op", "wachtwoord_moet_wijzigen", "dienst_type") VALUES ('8aa82895-1108-44fb-8d13-766d6679d4a3', 'Persoon-26', 'DEELNEMER', 1, NULL, NULL, 1, '2026-11-30T21:40:27.666Z', 0, NULL);
INSERT INTO "dienstrooster_person" ("id", "codenaam", "rol", "actief", "wachtwoord_hash", "totp_secret", "sessie_versie", "aangemaakt_op", "wachtwoord_moet_wijzigen", "dienst_type") VALUES ('95f95cf8-775b-40e9-a4e5-1ec1e985fd15', 'Persoon-21', 'DEELNEMER', 1, NULL, NULL, 1, '2026-11-30T21:40:27.666Z', 0, NULL);
INSERT INTO "dienstrooster_person" ("id", "codenaam", "rol", "actief", "wachtwoord_hash", "totp_secret", "sessie_versie", "aangemaakt_op", "wachtwoord_moet_wijzigen", "dienst_type") VALUES ('9b36ff05-3033-4bf9-b092-79bc4047706a', 'Persoon-28', 'DEELNEMER', 1, NULL, NULL, 1, '2026-11-30T21:40:27.666Z', 0, NULL);
INSERT INTO "dienstrooster_person" ("id", "codenaam", "rol", "actief", "wachtwoord_hash", "totp_secret", "sessie_versie", "aangemaakt_op", "wachtwoord_moet_wijzigen", "dienst_type") VALUES ('9e000224-801c-41a4-89ab-23e191584bcf', 'Persoon-14', 'DEELNEMER', 1, NULL, NULL, 1, '2026-11-30T21:40:27.666Z', 0, NULL);
INSERT INTO "dienstrooster_person" ("id", "codenaam", "rol", "actief", "wachtwoord_hash", "totp_secret", "sessie_versie", "aangemaakt_op", "wachtwoord_moet_wijzigen", "dienst_type") VALUES ('a5587dd6-3c04-462d-8c3e-bb25653d0173', 'Persoon-03', 'DEELNEMER', 1, NULL, NULL, 1, '2026-11-30T21:40:27.666Z', 0, NULL);
INSERT INTO "dienstrooster_person" ("id", "codenaam", "rol", "actief", "wachtwoord_hash", "totp_secret", "sessie_versie", "aangemaakt_op", "wachtwoord_moet_wijzigen", "dienst_type") VALUES ('b07b0b87-b04e-4375-8711-592f3d7411fb', 'Persoon-17', 'DEELNEMER', 1, NULL, NULL, 1, '2026-11-30T21:40:27.666Z', 0, NULL);
INSERT INTO "dienstrooster_person" ("id", "codenaam", "rol", "actief", "wachtwoord_hash", "totp_secret", "sessie_versie", "aangemaakt_op", "wachtwoord_moet_wijzigen", "dienst_type") VALUES ('b336feab-e75c-426c-919e-f2d85e2339c7', 'Persoon-02', 'DEELNEMER', 1, NULL, NULL, 1, '2026-11-30T21:40:27.666Z', 0, NULL);
INSERT INTO "dienstrooster_person" ("id", "codenaam", "rol", "actief", "wachtwoord_hash", "totp_secret", "sessie_versie", "aangemaakt_op", "wachtwoord_moet_wijzigen", "dienst_type") VALUES ('b5e9efbf-edd1-471b-9db0-2109b42ed612', 'Persoon-07', 'DEELNEMER', 1, NULL, NULL, 1, '2026-11-30T21:40:27.666Z', 0, NULL);
INSERT INTO "dienstrooster_person" ("id", "codenaam", "rol", "actief", "wachtwoord_hash", "totp_secret", "sessie_versie", "aangemaakt_op", "wachtwoord_moet_wijzigen", "dienst_type") VALUES ('ba80c92b-29a1-4894-8950-6fb97de434b8', 'Persoon-01', 'DEELNEMER', 1, NULL, NULL, 1, '2026-11-30T21:40:27.666Z', 0, NULL);
INSERT INTO "dienstrooster_person" ("id", "codenaam", "rol", "actief", "wachtwoord_hash", "totp_secret", "sessie_versie", "aangemaakt_op", "wachtwoord_moet_wijzigen", "dienst_type") VALUES ('bfdb94d6-0e72-481a-8edb-c1b42fb8d04f', 'Persoon-08', 'DEELNEMER', 1, NULL, NULL, 1, '2026-11-30T21:40:27.666Z', 0, NULL);
INSERT INTO "dienstrooster_person" ("id", "codenaam", "rol", "actief", "wachtwoord_hash", "totp_secret", "sessie_versie", "aangemaakt_op", "wachtwoord_moet_wijzigen", "dienst_type") VALUES ('c1bc657f-fcc4-4350-bf1f-360a0dc5347e', 'Persoon-22', 'DEELNEMER', 1, NULL, NULL, 1, '2026-11-30T21:40:27.666Z', 0, NULL);
INSERT INTO "dienstrooster_person" ("id", "codenaam", "rol", "actief", "wachtwoord_hash", "totp_secret", "sessie_versie", "aangemaakt_op", "wachtwoord_moet_wijzigen", "dienst_type") VALUES ('c3567e6c-b1a3-4396-bc85-5abc0479a0ef', 'Persoon-05', 'DEELNEMER', 1, NULL, NULL, 1, '2026-11-30T21:40:27.666Z', 0, NULL);
INSERT INTO "dienstrooster_person" ("id", "codenaam", "rol", "actief", "wachtwoord_hash", "totp_secret", "sessie_versie", "aangemaakt_op", "wachtwoord_moet_wijzigen", "dienst_type") VALUES ('cb442ce4-c7ee-429a-8cf0-1e8fe4a6c3d9', 'Persoon-15', 'DEELNEMER', 1, NULL, NULL, 1, '2026-11-30T21:40:27.666Z', 0, NULL);
INSERT INTO "dienstrooster_person" ("id", "codenaam", "rol", "actief", "wachtwoord_hash", "totp_secret", "sessie_versie", "aangemaakt_op", "wachtwoord_moet_wijzigen", "dienst_type") VALUES ('e29e31c3-ea04-42e9-9ca1-d9ee665b2a7f', 'Persoon-23', 'DEELNEMER', 1, NULL, NULL, 1, '2026-11-30T21:40:27.666Z', 0, NULL);
INSERT INTO "dienstrooster_person" ("id", "codenaam", "rol", "actief", "wachtwoord_hash", "totp_secret", "sessie_versie", "aangemaakt_op", "wachtwoord_moet_wijzigen", "dienst_type") VALUES ('e7039e9a-bb7c-41f1-934b-79bd89efdedf', 'Persoon-24', 'DEELNEMER', 1, NULL, NULL, 1, '2026-11-30T21:40:27.666Z', 0, NULL);
INSERT INTO "dienstrooster_person_access_link" ("id", "person_id", "token_hash", "geldt_voor_periode_id", "aangemaakt_op", "ingetrokken_op", "laatst_gebruikt_op") VALUES ('003ed217-5516-426a-a691-55c75a89db34', '5a53326a-7330-4447-bc68-2c04513139ad', 'c92a48fb9744202d382c402bd3dfc9f2932050b6e2430963e0274ef24ef640c5', '3bed2283-8fa5-4f89-a2cc-a9623af7fd58', '2026-11-30T21:40:27.666Z', NULL, NULL);
INSERT INTO "dienstrooster_person_access_link" ("id", "person_id", "token_hash", "geldt_voor_periode_id", "aangemaakt_op", "ingetrokken_op", "laatst_gebruikt_op") VALUES ('01808807-8713-48f1-8570-892e3deeaf9b', 'a5587dd6-3c04-462d-8c3e-bb25653d0173', '27cf2982e9a595bac266471af40dfb2de3124daed50ad2605e223cb81d368df9', '3bed2283-8fa5-4f89-a2cc-a9623af7fd58', '2026-11-30T21:40:27.666Z', NULL, NULL);
INSERT INTO "dienstrooster_person_access_link" ("id", "person_id", "token_hash", "geldt_voor_periode_id", "aangemaakt_op", "ingetrokken_op", "laatst_gebruikt_op") VALUES ('025933f2-7d52-4e65-8fcc-06cd20364e6c', 'bfdb94d6-0e72-481a-8edb-c1b42fb8d04f', 'c73fa5b9554a98b32ebc2c6196ff5d28b581e6677c5fe04b2bb6b00fd4da05e9', '3bed2283-8fa5-4f89-a2cc-a9623af7fd58', '2026-11-30T21:40:27.666Z', NULL, NULL);
INSERT INTO "dienstrooster_person_access_link" ("id", "person_id", "token_hash", "geldt_voor_periode_id", "aangemaakt_op", "ingetrokken_op", "laatst_gebruikt_op") VALUES ('0c1cf42b-3d35-4070-8e6e-4a6850555293', 'e7039e9a-bb7c-41f1-934b-79bd89efdedf', 'c7ff882aa229f8378b3ce98abb990208bc96ec717ec23c6bd8c893f3551aa67c', '3bed2283-8fa5-4f89-a2cc-a9623af7fd58', '2026-11-30T21:40:27.666Z', NULL, NULL);
INSERT INTO "dienstrooster_person_access_link" ("id", "person_id", "token_hash", "geldt_voor_periode_id", "aangemaakt_op", "ingetrokken_op", "laatst_gebruikt_op") VALUES ('121b5560-41eb-47e1-8737-302ca667bc95', '4111ca09-5eee-4514-a849-08f8a9d6d7f2', '0fb80887245d9d3dc152fd0faa76b5b333023b6c373588f963ead1552ca7cc1a', '3bed2283-8fa5-4f89-a2cc-a9623af7fd58', '2026-11-30T21:40:27.666Z', NULL, NULL);
INSERT INTO "dienstrooster_person_access_link" ("id", "person_id", "token_hash", "geldt_voor_periode_id", "aangemaakt_op", "ingetrokken_op", "laatst_gebruikt_op") VALUES ('126cc5ce-003d-46df-8ca0-7e31aeb4a373', '10287cf6-f1e4-4f68-85b7-f96d4a421e56', '7ea0052982bd22466d494acbb46a1c08fc4211a1cbe6dc17b5cc23c8de99c720', '3bed2283-8fa5-4f89-a2cc-a9623af7fd58', '2026-11-30T21:40:27.666Z', NULL, NULL);
INSERT INTO "dienstrooster_person_access_link" ("id", "person_id", "token_hash", "geldt_voor_periode_id", "aangemaakt_op", "ingetrokken_op", "laatst_gebruikt_op") VALUES ('15c1492b-e7da-4536-a052-aa86a3b40de9', 'b07b0b87-b04e-4375-8711-592f3d7411fb', '261e3f234e9d14aec3d3532d798b8eee22b34c3199444b7769eb4ef0470cf428', '3bed2283-8fa5-4f89-a2cc-a9623af7fd58', '2026-11-30T21:40:27.666Z', NULL, NULL);
INSERT INTO "dienstrooster_person_access_link" ("id", "person_id", "token_hash", "geldt_voor_periode_id", "aangemaakt_op", "ingetrokken_op", "laatst_gebruikt_op") VALUES ('1af039dd-c32b-4947-b7f2-279fd29da857', '3b071e25-c675-42f2-897c-2ebf31af040d', 'db2758221133f5f3832760cd9e2f04dfbaea2164b163163e258942dfd8ceb82b', '3bed2283-8fa5-4f89-a2cc-a9623af7fd58', '2026-11-30T21:40:27.666Z', NULL, NULL);
INSERT INTO "dienstrooster_person_access_link" ("id", "person_id", "token_hash", "geldt_voor_periode_id", "aangemaakt_op", "ingetrokken_op", "laatst_gebruikt_op") VALUES ('1b13c1ec-e26b-4667-8d35-1c39b01251d3', '8aa82895-1108-44fb-8d13-766d6679d4a3', '80bfcab2bbe38150847e450a2a36f836fda449d321a7f0937a75e53416eec590', '3bed2283-8fa5-4f89-a2cc-a9623af7fd58', '2026-11-30T21:40:27.666Z', NULL, NULL);
INSERT INTO "dienstrooster_person_access_link" ("id", "person_id", "token_hash", "geldt_voor_periode_id", "aangemaakt_op", "ingetrokken_op", "laatst_gebruikt_op") VALUES ('1dd9b7e6-921d-4aeb-82c6-11add4a5d5d2', 'cb442ce4-c7ee-429a-8cf0-1e8fe4a6c3d9', 'eac30d24fb31c3daf05d603724431758815adad6a686cf711ef6f10ee15aaac5', '3bed2283-8fa5-4f89-a2cc-a9623af7fd58', '2026-11-30T21:40:27.666Z', NULL, NULL);
INSERT INTO "dienstrooster_person_access_link" ("id", "person_id", "token_hash", "geldt_voor_periode_id", "aangemaakt_op", "ingetrokken_op", "laatst_gebruikt_op") VALUES ('21e0b55a-b4e7-4fe5-9a23-264e18a9d992', '0b2e5cc8-893f-456a-8fde-89c5c13e3df7', 'aeef12811a638fb258dce752276baa0866890b4ad8d20d7953169e2efc89dcaa', '3bed2283-8fa5-4f89-a2cc-a9623af7fd58', '2026-11-30T21:40:27.666Z', NULL, NULL);
INSERT INTO "dienstrooster_person_access_link" ("id", "person_id", "token_hash", "geldt_voor_periode_id", "aangemaakt_op", "ingetrokken_op", "laatst_gebruikt_op") VALUES ('253dc71b-3299-4887-ab4c-cda125c49429', '2de0f9ca-6029-4d42-baf0-214de463cd10', 'c24e43a37f5b176d9844cf47fe54927cdb4753284cf6f3159826abb7f47786df', '3bed2283-8fa5-4f89-a2cc-a9623af7fd58', '2026-11-30T21:40:27.666Z', NULL, NULL);
INSERT INTO "dienstrooster_person_access_link" ("id", "person_id", "token_hash", "geldt_voor_periode_id", "aangemaakt_op", "ingetrokken_op", "laatst_gebruikt_op") VALUES ('28e03b15-2408-4dad-9496-361063cadfd2', '46fca377-1b83-4b38-a1b2-784ec77577f6', '68c8e6b0e3db10cdf0827bad5c306ef2be4c90594b6447cc41e3962d86d77af1', '3bed2283-8fa5-4f89-a2cc-a9623af7fd58', '2026-11-30T21:40:27.666Z', NULL, NULL);
INSERT INTO "dienstrooster_person_access_link" ("id", "person_id", "token_hash", "geldt_voor_periode_id", "aangemaakt_op", "ingetrokken_op", "laatst_gebruikt_op") VALUES ('36a08400-d915-4451-ac5a-888e6c79dd7f', '28f36517-24a5-4d2f-9d6a-0c4e9a075539', 'aece3ead1696642ae78a96aea2e78b112cbac4cfd93e153088e48e0987fa20c3', '3bed2283-8fa5-4f89-a2cc-a9623af7fd58', '2026-11-30T21:40:27.666Z', NULL, NULL);
INSERT INTO "dienstrooster_person_access_link" ("id", "person_id", "token_hash", "geldt_voor_periode_id", "aangemaakt_op", "ingetrokken_op", "laatst_gebruikt_op") VALUES ('5f969535-93dc-4322-8213-c8e2c3a4c461', '9e000224-801c-41a4-89ab-23e191584bcf', '9f3142f89f947c65acaa58dae62670fbc7c52e8ed0059391888f86bca4a71a61', '3bed2283-8fa5-4f89-a2cc-a9623af7fd58', '2026-11-30T21:40:27.666Z', NULL, NULL);
INSERT INTO "dienstrooster_person_access_link" ("id", "person_id", "token_hash", "geldt_voor_periode_id", "aangemaakt_op", "ingetrokken_op", "laatst_gebruikt_op") VALUES ('65b43838-3b44-4188-a699-2b680d4b3278', '5838abbe-77f9-414c-8b1e-ecea9d168e54', '1e08c604b2a0e402bbd34080a6335767adc6f34614d7e5cb64106bb40c9f5c48', '3bed2283-8fa5-4f89-a2cc-a9623af7fd58', '2026-11-30T21:40:27.666Z', NULL, NULL);
INSERT INTO "dienstrooster_person_access_link" ("id", "person_id", "token_hash", "geldt_voor_periode_id", "aangemaakt_op", "ingetrokken_op", "laatst_gebruikt_op") VALUES ('6f5d4e80-a94a-482b-b83d-4a51b8e08de3', 'b336feab-e75c-426c-919e-f2d85e2339c7', '57fe0e5ce93edf1e281b92fb9b8caa6fe9a7070c61d0a28e8d34f5387ece54e7', '3bed2283-8fa5-4f89-a2cc-a9623af7fd58', '2026-11-30T21:40:27.666Z', NULL, NULL);
INSERT INTO "dienstrooster_person_access_link" ("id", "person_id", "token_hash", "geldt_voor_periode_id", "aangemaakt_op", "ingetrokken_op", "laatst_gebruikt_op") VALUES ('755599e4-1346-48d6-95ca-1083eedde88c', '494ea8ae-0a97-4088-9cb4-3b3fa5b58ed7', 'b52acc7418ed6462005efe1f9edac2f3727575e021b7aa64bc72e286576ce466', '3bed2283-8fa5-4f89-a2cc-a9623af7fd58', '2026-11-30T21:40:27.666Z', NULL, NULL);
INSERT INTO "dienstrooster_person_access_link" ("id", "person_id", "token_hash", "geldt_voor_periode_id", "aangemaakt_op", "ingetrokken_op", "laatst_gebruikt_op") VALUES ('7dd2415b-f6a0-47d6-b4a4-d4280494fc81', '4ccb55bf-76dd-49bb-ae16-d9d4bbaaf435', '1fa80fde8762b2b7c0398d505ec45503e8bcde7faa58453bd36396da3d5244ee', '3bed2283-8fa5-4f89-a2cc-a9623af7fd58', '2026-11-30T21:40:27.666Z', NULL, NULL);
INSERT INTO "dienstrooster_person_access_link" ("id", "person_id", "token_hash", "geldt_voor_periode_id", "aangemaakt_op", "ingetrokken_op", "laatst_gebruikt_op") VALUES ('82865c6b-a981-4826-b7f4-75cf6faa42f6', '9b36ff05-3033-4bf9-b092-79bc4047706a', '0ebe2cdfab5eb1443f13a11737650ca04f9604a5de3bb8a6957bbe01fe6c8c7e', '3bed2283-8fa5-4f89-a2cc-a9623af7fd58', '2026-11-30T21:40:27.666Z', NULL, NULL);
INSERT INTO "dienstrooster_person_access_link" ("id", "person_id", "token_hash", "geldt_voor_periode_id", "aangemaakt_op", "ingetrokken_op", "laatst_gebruikt_op") VALUES ('82eebc5f-5bbf-4e7d-87b1-f3e9caa0fcb5', '4310fd11-9499-4a1c-8660-8fd0a75f5bf8', 'dd4bde5f75e10d67a4a0cc935569e80ba3d0af0e27dcd743bb2dfa66c51f6152', '3bed2283-8fa5-4f89-a2cc-a9623af7fd58', '2026-11-30T21:40:27.666Z', NULL, NULL);
INSERT INTO "dienstrooster_person_access_link" ("id", "person_id", "token_hash", "geldt_voor_periode_id", "aangemaakt_op", "ingetrokken_op", "laatst_gebruikt_op") VALUES ('8991966d-133a-430f-9ce7-272525b69110', '75dcedbe-12fc-4fec-a413-a925615b54d2', '51a279b78a0f3335a8f9821e9551bfe1f81cf3dc896f8cb6517103a45c1b212e', '3bed2283-8fa5-4f89-a2cc-a9623af7fd58', '2026-11-30T21:40:27.666Z', NULL, NULL);
INSERT INTO "dienstrooster_person_access_link" ("id", "person_id", "token_hash", "geldt_voor_periode_id", "aangemaakt_op", "ingetrokken_op", "laatst_gebruikt_op") VALUES ('91b70d98-58ff-4d86-ae98-69ed5749cea8', 'c1bc657f-fcc4-4350-bf1f-360a0dc5347e', '5af0672cf52cc96a464488ca294019a0578e2196c4bd34158e5ebd2c090ff68f', '3bed2283-8fa5-4f89-a2cc-a9623af7fd58', '2026-11-30T21:40:27.666Z', NULL, NULL);
INSERT INTO "dienstrooster_person_access_link" ("id", "person_id", "token_hash", "geldt_voor_periode_id", "aangemaakt_op", "ingetrokken_op", "laatst_gebruikt_op") VALUES ('96011528-7b0e-463d-8d8a-75555e4c324a', '51b42043-1374-4b41-bf8b-351be1799b56', '11af8fd988e0f8ee23b2ec495f4e6051bd729e553f23ce5196cb42ab26b228af', '3bed2283-8fa5-4f89-a2cc-a9623af7fd58', '2026-11-30T21:40:27.666Z', NULL, NULL);
INSERT INTO "dienstrooster_person_access_link" ("id", "person_id", "token_hash", "geldt_voor_periode_id", "aangemaakt_op", "ingetrokken_op", "laatst_gebruikt_op") VALUES ('9f826e0c-cc52-45ca-85dc-09a042a2150f', 'b5e9efbf-edd1-471b-9db0-2109b42ed612', 'ce6ec38215c93d15bf87ddd861d5c324f802f5cd30dcb50d9d67475a06241976', '3bed2283-8fa5-4f89-a2cc-a9623af7fd58', '2026-11-30T21:40:27.666Z', NULL, NULL);
INSERT INTO "dienstrooster_person_access_link" ("id", "person_id", "token_hash", "geldt_voor_periode_id", "aangemaakt_op", "ingetrokken_op", "laatst_gebruikt_op") VALUES ('ab634e74-ce3b-4911-91e5-3b1e4240d12c', 'ba80c92b-29a1-4894-8950-6fb97de434b8', 'def25188b3c1affa855249d983b761996acecb8d1f9ba7b90ceee123815e9ed6', '3bed2283-8fa5-4f89-a2cc-a9623af7fd58', '2026-11-30T21:40:27.666Z', NULL, NULL);
INSERT INTO "dienstrooster_person_access_link" ("id", "person_id", "token_hash", "geldt_voor_periode_id", "aangemaakt_op", "ingetrokken_op", "laatst_gebruikt_op") VALUES ('aee15efa-fcfe-454d-9978-b3601d70dd17', 'c3567e6c-b1a3-4396-bc85-5abc0479a0ef', 'bcca4d47135a183d912f0bf521f6abc41176789b540e952d2d91bf24432e4ca2', '3bed2283-8fa5-4f89-a2cc-a9623af7fd58', '2026-11-30T21:40:27.666Z', NULL, NULL);
INSERT INTO "dienstrooster_person_access_link" ("id", "person_id", "token_hash", "geldt_voor_periode_id", "aangemaakt_op", "ingetrokken_op", "laatst_gebruikt_op") VALUES ('b1f7c31d-e0b3-420f-b130-df3fb9cd6d4f', '134b3433-69dd-42aa-ac0c-c4cee33bf336', '0f77a443f466f493e7fa964c5a94da5f5e369f228c1cdc655d8df402528e9760', '3bed2283-8fa5-4f89-a2cc-a9623af7fd58', '2026-11-30T21:40:27.666Z', NULL, NULL);
INSERT INTO "dienstrooster_person_access_link" ("id", "person_id", "token_hash", "geldt_voor_periode_id", "aangemaakt_op", "ingetrokken_op", "laatst_gebruikt_op") VALUES ('d4692c76-106e-4ca9-9b9a-bdf7a3c9bafd', 'e29e31c3-ea04-42e9-9ca1-d9ee665b2a7f', 'ab8fa825c1046661c5c80b24c6c5b9a71f5db248f18ce2487ca5388412edd5fd', '3bed2283-8fa5-4f89-a2cc-a9623af7fd58', '2026-11-30T21:40:27.666Z', NULL, NULL);
INSERT INTO "dienstrooster_person_access_link" ("id", "person_id", "token_hash", "geldt_voor_periode_id", "aangemaakt_op", "ingetrokken_op", "laatst_gebruikt_op") VALUES ('d7fcd6b4-b6ab-49f3-8667-4864b4ea964e', '95f95cf8-775b-40e9-a4e5-1ec1e985fd15', '11faf8bcd8f2ac40ccac6ed6a1c8062045766ea1a9c9011cb7aa7e67d8b2674d', '3bed2283-8fa5-4f89-a2cc-a9623af7fd58', '2026-11-30T21:40:27.666Z', NULL, NULL);
INSERT INTO "dienstrooster_person_access_link" ("id", "person_id", "token_hash", "geldt_voor_periode_id", "aangemaakt_op", "ingetrokken_op", "laatst_gebruikt_op") VALUES ('e0376392-ddb3-4d33-83c2-5a213140269a', '1f96a6fc-9f06-4b1f-ad0e-210c55a170ae', '3591030f2b1a6e70096874a519457da558598f7e8a904273f01670be7980952c', '3bed2283-8fa5-4f89-a2cc-a9623af7fd58', '2026-11-30T21:40:27.666Z', NULL, NULL);
INSERT INTO "dienstrooster_pool" ("id", "naam", "type", "ruleset_id", "verdeelmodus", "actief", "aangemaakt_op") VALUES ('2c202a88-a975-408e-9253-e27db4e2fa66', 'AIOS', 'AIOS', '6a3c2f80-7cce-4379-ab13-af47dfc5af61', 'NAAR_RATO', 1, '2026-11-30T21:40:28.174Z');
INSERT INTO "dienstrooster_pool" ("id", "naam", "type", "ruleset_id", "verdeelmodus", "actief", "aangemaakt_op") VALUES ('a8d9cd8b-d0e6-489e-9926-f611366e435a', 'Achterwacht', 'ACHTERWACHT', 'a4da5f3d-6fa7-461d-9789-f426e650c7b1', 'GELIJK', 1, '2026-11-30T21:40:27.666Z');
INSERT INTO "dienstrooster_pool_membership" ("id", "person_id", "pool_id", "deelnamefactor", "geldig_vanaf", "geldig_tot") VALUES ('02b29bed-daad-4827-bef0-54296279a61b', 'b07b0b87-b04e-4375-8711-592f3d7411fb', 'a8d9cd8b-d0e6-489e-9926-f611366e435a', 1, '2027-01-08', '2030-01-07');
INSERT INTO "dienstrooster_pool_membership" ("id", "person_id", "pool_id", "deelnamefactor", "geldig_vanaf", "geldig_tot") VALUES ('0f8fec3b-005d-4b1a-a2c8-cf1b81538e90', '51b42043-1374-4b41-bf8b-351be1799b56', 'a8d9cd8b-d0e6-489e-9926-f611366e435a', 1, '2027-01-08', '2030-01-07');
INSERT INTO "dienstrooster_pool_membership" ("id", "person_id", "pool_id", "deelnamefactor", "geldig_vanaf", "geldig_tot") VALUES ('12a0d4f6-63b7-4423-bfc8-0900d7dc0f56', '5a53326a-7330-4447-bc68-2c04513139ad', 'a8d9cd8b-d0e6-489e-9926-f611366e435a', 1, '2027-01-08', '2030-01-07');
INSERT INTO "dienstrooster_pool_membership" ("id", "person_id", "pool_id", "deelnamefactor", "geldig_vanaf", "geldig_tot") VALUES ('15d5aa4d-ee4c-42e9-b1be-10147a6f64e3', 'bfdb94d6-0e72-481a-8edb-c1b42fb8d04f', 'a8d9cd8b-d0e6-489e-9926-f611366e435a', 1, '2027-01-08', '2030-01-07');
INSERT INTO "dienstrooster_pool_membership" ("id", "person_id", "pool_id", "deelnamefactor", "geldig_vanaf", "geldig_tot") VALUES ('1b0efcd2-34bf-44ae-a2b9-d71692dffc66', 'c1bc657f-fcc4-4350-bf1f-360a0dc5347e', 'a8d9cd8b-d0e6-489e-9926-f611366e435a', 1, '2027-01-08', '2030-01-07');
INSERT INTO "dienstrooster_pool_membership" ("id", "person_id", "pool_id", "deelnamefactor", "geldig_vanaf", "geldig_tot") VALUES ('1c297d28-3159-4d9f-820f-9d9218f488d6', '9b36ff05-3033-4bf9-b092-79bc4047706a', 'a8d9cd8b-d0e6-489e-9926-f611366e435a', 1, '2027-01-08', '2030-01-07');
INSERT INTO "dienstrooster_pool_membership" ("id", "person_id", "pool_id", "deelnamefactor", "geldig_vanaf", "geldig_tot") VALUES ('1cc30ca0-e8ff-40cf-9deb-3d9cf7d38897', 'a5587dd6-3c04-462d-8c3e-bb25653d0173', 'a8d9cd8b-d0e6-489e-9926-f611366e435a', 1, '2027-01-08', '2030-01-07');
INSERT INTO "dienstrooster_pool_membership" ("id", "person_id", "pool_id", "deelnamefactor", "geldig_vanaf", "geldig_tot") VALUES ('263d500c-10a2-444e-b6ab-d97130903958', 'b5e9efbf-edd1-471b-9db0-2109b42ed612', 'a8d9cd8b-d0e6-489e-9926-f611366e435a', 1, '2027-01-08', '2030-01-07');
INSERT INTO "dienstrooster_pool_membership" ("id", "person_id", "pool_id", "deelnamefactor", "geldig_vanaf", "geldig_tot") VALUES ('2f235d35-c8d7-4b71-827f-7653ca7aae46', '10287cf6-f1e4-4f68-85b7-f96d4a421e56', 'a8d9cd8b-d0e6-489e-9926-f611366e435a', 1, '2027-01-08', '2030-01-07');
INSERT INTO "dienstrooster_pool_membership" ("id", "person_id", "pool_id", "deelnamefactor", "geldig_vanaf", "geldig_tot") VALUES ('337b6a01-7b3f-4450-8f9e-175413b2c8c7', '3b071e25-c675-42f2-897c-2ebf31af040d', 'a8d9cd8b-d0e6-489e-9926-f611366e435a', 1, '2027-01-08', '2030-01-07');
INSERT INTO "dienstrooster_pool_membership" ("id", "person_id", "pool_id", "deelnamefactor", "geldig_vanaf", "geldig_tot") VALUES ('42a2b939-3d61-463d-b156-cb35387b346a', '2de0f9ca-6029-4d42-baf0-214de463cd10', 'a8d9cd8b-d0e6-489e-9926-f611366e435a', 1, '2027-01-08', '2030-01-07');
INSERT INTO "dienstrooster_pool_membership" ("id", "person_id", "pool_id", "deelnamefactor", "geldig_vanaf", "geldig_tot") VALUES ('5701bada-f23b-443c-9f02-cff966ac8f4b', '494ea8ae-0a97-4088-9cb4-3b3fa5b58ed7', 'a8d9cd8b-d0e6-489e-9926-f611366e435a', 1, '2027-01-08', '2030-01-07');
INSERT INTO "dienstrooster_pool_membership" ("id", "person_id", "pool_id", "deelnamefactor", "geldig_vanaf", "geldig_tot") VALUES ('64c7a1aa-805e-484c-8888-e5edcdd4258d', 'e7039e9a-bb7c-41f1-934b-79bd89efdedf', 'a8d9cd8b-d0e6-489e-9926-f611366e435a', 1, '2027-01-08', '2030-01-07');
INSERT INTO "dienstrooster_pool_membership" ("id", "person_id", "pool_id", "deelnamefactor", "geldig_vanaf", "geldig_tot") VALUES ('654f7328-1f89-4558-bb21-b76fb544d4e3', '4ccb55bf-76dd-49bb-ae16-d9d4bbaaf435', 'a8d9cd8b-d0e6-489e-9926-f611366e435a', 1, '2027-01-08', '2030-01-07');
INSERT INTO "dienstrooster_pool_membership" ("id", "person_id", "pool_id", "deelnamefactor", "geldig_vanaf", "geldig_tot") VALUES ('92b55817-12e4-431f-b3fb-b04037e599b7', '28f36517-24a5-4d2f-9d6a-0c4e9a075539', 'a8d9cd8b-d0e6-489e-9926-f611366e435a', 1, '2027-01-08', '2030-01-07');
INSERT INTO "dienstrooster_pool_membership" ("id", "person_id", "pool_id", "deelnamefactor", "geldig_vanaf", "geldig_tot") VALUES ('a54e4d19-4427-49d0-9749-9ef641089334', '8aa82895-1108-44fb-8d13-766d6679d4a3', 'a8d9cd8b-d0e6-489e-9926-f611366e435a', 1, '2027-01-08', '2030-01-07');
INSERT INTO "dienstrooster_pool_membership" ("id", "person_id", "pool_id", "deelnamefactor", "geldig_vanaf", "geldig_tot") VALUES ('a795fb09-c9fe-4866-8ba6-76cbcb10d7a0', 'cb442ce4-c7ee-429a-8cf0-1e8fe4a6c3d9', 'a8d9cd8b-d0e6-489e-9926-f611366e435a', 1, '2027-01-08', '2030-01-07');
INSERT INTO "dienstrooster_pool_membership" ("id", "person_id", "pool_id", "deelnamefactor", "geldig_vanaf", "geldig_tot") VALUES ('a8904508-0174-42fa-a11d-cbe135ba1cb4', 'b336feab-e75c-426c-919e-f2d85e2339c7', 'a8d9cd8b-d0e6-489e-9926-f611366e435a', 1, '2027-01-08', '2030-01-07');
INSERT INTO "dienstrooster_pool_membership" ("id", "person_id", "pool_id", "deelnamefactor", "geldig_vanaf", "geldig_tot") VALUES ('ae98c3a2-6a9f-4442-be06-82248c06285a', '5838abbe-77f9-414c-8b1e-ecea9d168e54', 'a8d9cd8b-d0e6-489e-9926-f611366e435a', 1, '2027-01-08', '2030-01-07');
INSERT INTO "dienstrooster_pool_membership" ("id", "person_id", "pool_id", "deelnamefactor", "geldig_vanaf", "geldig_tot") VALUES ('c8801e5d-6860-4040-9545-5683bd1312a2', '95f95cf8-775b-40e9-a4e5-1ec1e985fd15', 'a8d9cd8b-d0e6-489e-9926-f611366e435a', 1, '2027-01-08', '2030-01-07');
INSERT INTO "dienstrooster_pool_membership" ("id", "person_id", "pool_id", "deelnamefactor", "geldig_vanaf", "geldig_tot") VALUES ('cc794b24-88e0-4f74-b20e-da3a8a4811a1', '4111ca09-5eee-4514-a849-08f8a9d6d7f2', 'a8d9cd8b-d0e6-489e-9926-f611366e435a', 1, '2027-01-08', '2030-01-07');
INSERT INTO "dienstrooster_pool_membership" ("id", "person_id", "pool_id", "deelnamefactor", "geldig_vanaf", "geldig_tot") VALUES ('cf97ec0f-4eab-4503-bb34-c94cba42ec5a', 'c3567e6c-b1a3-4396-bc85-5abc0479a0ef', 'a8d9cd8b-d0e6-489e-9926-f611366e435a', 1, '2027-01-08', '2030-01-07');
INSERT INTO "dienstrooster_pool_membership" ("id", "person_id", "pool_id", "deelnamefactor", "geldig_vanaf", "geldig_tot") VALUES ('d402f115-60f0-4c14-96c3-faf6e609dc47', 'ba80c92b-29a1-4894-8950-6fb97de434b8', 'a8d9cd8b-d0e6-489e-9926-f611366e435a', 1, '2027-01-08', '2030-01-07');
INSERT INTO "dienstrooster_pool_membership" ("id", "person_id", "pool_id", "deelnamefactor", "geldig_vanaf", "geldig_tot") VALUES ('d70e1b90-fe48-4ba3-b35a-3bec1af7169c', '4310fd11-9499-4a1c-8660-8fd0a75f5bf8', 'a8d9cd8b-d0e6-489e-9926-f611366e435a', 1, '2027-01-08', '2030-01-07');
INSERT INTO "dienstrooster_pool_membership" ("id", "person_id", "pool_id", "deelnamefactor", "geldig_vanaf", "geldig_tot") VALUES ('e4057323-5c96-4a34-841e-f7a056479c2e', '9e000224-801c-41a4-89ab-23e191584bcf', 'a8d9cd8b-d0e6-489e-9926-f611366e435a', 1, '2027-01-08', '2030-01-07');
INSERT INTO "dienstrooster_pool_membership" ("id", "person_id", "pool_id", "deelnamefactor", "geldig_vanaf", "geldig_tot") VALUES ('e93fdc48-cbc6-4dbb-975f-1cadbeba0811', '134b3433-69dd-42aa-ac0c-c4cee33bf336', 'a8d9cd8b-d0e6-489e-9926-f611366e435a', 1, '2027-01-08', '2030-01-07');
INSERT INTO "dienstrooster_pool_membership" ("id", "person_id", "pool_id", "deelnamefactor", "geldig_vanaf", "geldig_tot") VALUES ('e967f385-ebe5-4ea7-a6fa-32574037da21', '1f96a6fc-9f06-4b1f-ad0e-210c55a170ae', 'a8d9cd8b-d0e6-489e-9926-f611366e435a', 1, '2027-01-08', '2030-01-07');
INSERT INTO "dienstrooster_pool_membership" ("id", "person_id", "pool_id", "deelnamefactor", "geldig_vanaf", "geldig_tot") VALUES ('eacc526f-6305-4d95-a394-fae9a2ce580a', 'e29e31c3-ea04-42e9-9ca1-d9ee665b2a7f', 'a8d9cd8b-d0e6-489e-9926-f611366e435a', 1, '2027-01-08', '2030-01-07');
INSERT INTO "dienstrooster_pool_membership" ("id", "person_id", "pool_id", "deelnamefactor", "geldig_vanaf", "geldig_tot") VALUES ('f55c608a-ea69-4cf5-a469-6db75c303ea0', '46fca377-1b83-4b38-a1b2-784ec77577f6', 'a8d9cd8b-d0e6-489e-9926-f611366e435a', 1, '2027-01-08', '2030-01-07');
INSERT INTO "dienstrooster_pool_membership" ("id", "person_id", "pool_id", "deelnamefactor", "geldig_vanaf", "geldig_tot") VALUES ('f83b5db5-7e72-4b9b-a275-e72a71416737', '75dcedbe-12fc-4fec-a413-a925615b54d2', 'a8d9cd8b-d0e6-489e-9926-f611366e435a', 1, '2027-01-08', '2030-01-07');
INSERT INTO "dienstrooster_pool_membership" ("id", "person_id", "pool_id", "deelnamefactor", "geldig_vanaf", "geldig_tot") VALUES ('ffa8ce96-173f-45ae-bfc5-0232479a2e41', '0b2e5cc8-893f-456a-8fde-89c5c13e3df7', 'a8d9cd8b-d0e6-489e-9926-f611366e435a', 1, '2027-01-08', '2030-01-07');
INSERT INTO "dienstrooster_reminder_schedule" ("id", "period_id", "dagen_voor_deadline", "actief") VALUES ('9ecbfa53-9674-4d67-9499-dfa898f00daf', '3bed2283-8fa5-4f89-a2cc-a9623af7fd58', 7, 1);
INSERT INTO "dienstrooster_reminder_schedule" ("id", "period_id", "dagen_voor_deadline", "actief") VALUES ('d46f1cb4-7aba-4365-8afd-d90b720f1724', '3bed2283-8fa5-4f89-a2cc-a9623af7fd58', 1, 1);
INSERT INTO "dienstrooster_ruleset" ("id", "naam", "config_json", "versie", "aangemaakt_op") VALUES ('6a3c2f80-7cce-4379-ab13-af47dfc5af61', 'AIOS', '{}', 1, '2026-11-30T21:40:28.174Z');
INSERT INTO "dienstrooster_ruleset" ("id", "naam", "config_json", "versie", "aangemaakt_op") VALUES ('a4da5f3d-6fa7-461d-9789-f426e650c7b1', 'Default Ruleset', '{"windowWeeks":2,"blockBudget":{"AVOND":{"maxFraction":1},"WEEKEND":{"maxFraction":1},"FEESTDAG":{"maxFraction":1},"parttimeExempt":true},"softBlockBudget":{"AVOND":{"maxFraction":1},"WEEKEND":{"maxFraction":1},"FEESTDAG":{"maxFraction":1}},"softBlockPenalty":3,"softBlockPenaltyPerPriorViolation":1,"softBlockPriorViolationCap":3,"largeBalanceThreshold":2,"bandDeviationPenalty":[10,40,160],"bandDeviationMultiplier":4,"holidaySpreadWithinPeriod":5}', 1, '2026-11-30T21:40:27.666Z');
INSERT INTO "dienstrooster_schedule_period" ("id", "pool_id", "naam", "start_datum", "eind_datum", "deadline", "status", "bevroren_ruleset_json", "overloop_bevestigd_op", "gepubliceerd_op", "gepubliceerd_door_person_id", "row_version", "aangemaakt_op", "verwijderd_op", "auto_herinneren", "basis_url", "uitgenodigd_op", "definitief_op", "definitief_door_person_id", "voorlopig_rooster_json") VALUES ('3bed2283-8fa5-4f89-a2cc-a9623af7fd58', 'a8d9cd8b-d0e6-489e-9926-f611366e435a', '2027-1 (Jan-Jun)', '2027-01-11', '2027-06-13', '2026-12-22T17:00:00Z', 'CONCEPT', NULL, NULL, NULL, NULL, 1, '2026-11-30T21:40:27.666Z', NULL, 1, NULL, NULL, NULL, NULL, NULL);
INSERT INTO "dienstrooster_shift_slot" ("id", "period_id", "shift_type_id", "datum", "iso_jaar", "iso_week", "weekend_id", "is_feestdag", "feestdag_naam", "feestdag_groep", "benodigd_aantal_personen", "shift_block_id") VALUES ('1b4e63b0-384b-44c9-a684-e4088f630434', '3bed2283-8fa5-4f89-a2cc-a9623af7fd58', '605ebb13-a6dc-45b7-80bf-b17bf0fb81d8', '2027-01-12', 2027, 2, NULL, 0, NULL, NULL, 1, NULL);
INSERT INTO "dienstrooster_shift_slot" ("id", "period_id", "shift_type_id", "datum", "iso_jaar", "iso_week", "weekend_id", "is_feestdag", "feestdag_naam", "feestdag_groep", "benodigd_aantal_personen", "shift_block_id") VALUES ('28f860a9-7a89-4c94-8f72-767964d41265', '3bed2283-8fa5-4f89-a2cc-a9623af7fd58', '605ebb13-a6dc-45b7-80bf-b17bf0fb81d8', '2027-01-15', 2027, 2, NULL, 0, NULL, NULL, 1, NULL);
INSERT INTO "dienstrooster_shift_slot" ("id", "period_id", "shift_type_id", "datum", "iso_jaar", "iso_week", "weekend_id", "is_feestdag", "feestdag_naam", "feestdag_groep", "benodigd_aantal_personen", "shift_block_id") VALUES ('4134641d-ed44-4e2c-9201-663d665bc85d', '3bed2283-8fa5-4f89-a2cc-a9623af7fd58', '605ebb13-a6dc-45b7-80bf-b17bf0fb81d8', '2027-01-19', 2027, 3, NULL, 0, NULL, NULL, 1, NULL);
INSERT INTO "dienstrooster_shift_slot" ("id", "period_id", "shift_type_id", "datum", "iso_jaar", "iso_week", "weekend_id", "is_feestdag", "feestdag_naam", "feestdag_groep", "benodigd_aantal_personen", "shift_block_id") VALUES ('42ddb716-3ade-46b8-b16f-be11b3b9f3d2', '3bed2283-8fa5-4f89-a2cc-a9623af7fd58', '605ebb13-a6dc-45b7-80bf-b17bf0fb81d8', '2027-01-21', 2027, 3, NULL, 0, NULL, NULL, 1, NULL);
INSERT INTO "dienstrooster_shift_slot" ("id", "period_id", "shift_type_id", "datum", "iso_jaar", "iso_week", "weekend_id", "is_feestdag", "feestdag_naam", "feestdag_groep", "benodigd_aantal_personen", "shift_block_id") VALUES ('61c1f535-4d2a-41fd-8e48-eac68bef2f85', '3bed2283-8fa5-4f89-a2cc-a9623af7fd58', '605ebb13-a6dc-45b7-80bf-b17bf0fb81d8', '2027-01-22', 2027, 3, NULL, 0, NULL, NULL, 1, NULL);
INSERT INTO "dienstrooster_shift_slot" ("id", "period_id", "shift_type_id", "datum", "iso_jaar", "iso_week", "weekend_id", "is_feestdag", "feestdag_naam", "feestdag_groep", "benodigd_aantal_personen", "shift_block_id") VALUES ('665be3f6-447e-4128-809e-3323833206c7', '3bed2283-8fa5-4f89-a2cc-a9623af7fd58', 'e5ff8df2-5c2f-421d-a991-2ad13db6674a', '2027-01-24', 2027, 3, '2027-W03-SUN', 0, NULL, NULL, 1, NULL);
INSERT INTO "dienstrooster_shift_slot" ("id", "period_id", "shift_type_id", "datum", "iso_jaar", "iso_week", "weekend_id", "is_feestdag", "feestdag_naam", "feestdag_groep", "benodigd_aantal_personen", "shift_block_id") VALUES ('76fee50e-06a8-4809-8b14-2b4e3aa9f898', '3bed2283-8fa5-4f89-a2cc-a9623af7fd58', '605ebb13-a6dc-45b7-80bf-b17bf0fb81d8', '2027-01-11', 2027, 2, NULL, 0, NULL, NULL, 1, NULL);
INSERT INTO "dienstrooster_shift_slot" ("id", "period_id", "shift_type_id", "datum", "iso_jaar", "iso_week", "weekend_id", "is_feestdag", "feestdag_naam", "feestdag_groep", "benodigd_aantal_personen", "shift_block_id") VALUES ('94950138-57bc-4487-96c0-bc711ef797df', '3bed2283-8fa5-4f89-a2cc-a9623af7fd58', 'e5ff8df2-5c2f-421d-a991-2ad13db6674a', '2027-01-23', 2027, 3, '2027-W03-SAT', 0, NULL, NULL, 1, NULL);
INSERT INTO "dienstrooster_shift_slot" ("id", "period_id", "shift_type_id", "datum", "iso_jaar", "iso_week", "weekend_id", "is_feestdag", "feestdag_naam", "feestdag_groep", "benodigd_aantal_personen", "shift_block_id") VALUES ('ac680a1a-225c-4c5d-8b5c-b9e7d944928d', '3bed2283-8fa5-4f89-a2cc-a9623af7fd58', '605ebb13-a6dc-45b7-80bf-b17bf0fb81d8', '2027-01-20', 2027, 3, NULL, 0, NULL, NULL, 1, NULL);
INSERT INTO "dienstrooster_shift_slot" ("id", "period_id", "shift_type_id", "datum", "iso_jaar", "iso_week", "weekend_id", "is_feestdag", "feestdag_naam", "feestdag_groep", "benodigd_aantal_personen", "shift_block_id") VALUES ('c0b944df-b2f9-4d41-8fa0-f386f55d5bb5', '3bed2283-8fa5-4f89-a2cc-a9623af7fd58', 'e5ff8df2-5c2f-421d-a991-2ad13db6674a', '2027-01-16', 2027, 2, '2027-W02-SAT', 0, NULL, NULL, 1, NULL);
INSERT INTO "dienstrooster_shift_slot" ("id", "period_id", "shift_type_id", "datum", "iso_jaar", "iso_week", "weekend_id", "is_feestdag", "feestdag_naam", "feestdag_groep", "benodigd_aantal_personen", "shift_block_id") VALUES ('c48a5b84-a8d5-4e55-90dc-3f13c2c1c33b', '3bed2283-8fa5-4f89-a2cc-a9623af7fd58', 'e5ff8df2-5c2f-421d-a991-2ad13db6674a', '2027-01-17', 2027, 2, '2027-W02-SUN', 0, NULL, NULL, 1, NULL);
INSERT INTO "dienstrooster_shift_slot" ("id", "period_id", "shift_type_id", "datum", "iso_jaar", "iso_week", "weekend_id", "is_feestdag", "feestdag_naam", "feestdag_groep", "benodigd_aantal_personen", "shift_block_id") VALUES ('dd4fcfa5-7879-4fa4-8fb2-6e9c290cd052', '3bed2283-8fa5-4f89-a2cc-a9623af7fd58', '605ebb13-a6dc-45b7-80bf-b17bf0fb81d8', '2027-01-14', 2027, 2, NULL, 0, NULL, NULL, 1, NULL);
INSERT INTO "dienstrooster_shift_slot" ("id", "period_id", "shift_type_id", "datum", "iso_jaar", "iso_week", "weekend_id", "is_feestdag", "feestdag_naam", "feestdag_groep", "benodigd_aantal_personen", "shift_block_id") VALUES ('f03f9376-edd8-4bbe-91cf-6a91b5f7f122', '3bed2283-8fa5-4f89-a2cc-a9623af7fd58', '605ebb13-a6dc-45b7-80bf-b17bf0fb81d8', '2027-01-18', 2027, 3, NULL, 0, NULL, NULL, 1, NULL);
INSERT INTO "dienstrooster_shift_slot" ("id", "period_id", "shift_type_id", "datum", "iso_jaar", "iso_week", "weekend_id", "is_feestdag", "feestdag_naam", "feestdag_groep", "benodigd_aantal_personen", "shift_block_id") VALUES ('ff367d23-9472-4c46-8703-622cb25fc9f4', '3bed2283-8fa5-4f89-a2cc-a9623af7fd58', '605ebb13-a6dc-45b7-80bf-b17bf0fb81d8', '2027-01-13', 2027, 2, NULL, 0, NULL, NULL, 1, NULL);
INSERT INTO "dienstrooster_shift_type" ("id", "pool_id", "naam", "teller", "start_tijd", "eind_tijd", "code", "soort", "punten") VALUES ('120c3331-1bbb-4012-9cb5-b2fb19d59234', 'a8d9cd8b-d0e6-489e-9926-f611366e435a', 'Zaterdag', 'WEEKEND', NULL, NULL, NULL, NULL, NULL);
INSERT INTO "dienstrooster_shift_type" ("id", "pool_id", "naam", "teller", "start_tijd", "eind_tijd", "code", "soort", "punten") VALUES ('3e53f7c8-faa7-42c8-93f7-90cbd0910c7c', '2c202a88-a975-408e-9253-e27db4e2fa66', 'Avonddienst weekend', 'WEEKEND', '13:30', '23:12', 'ADW', 'AVOND', 1);
INSERT INTO "dienstrooster_shift_type" ("id", "pool_id", "naam", "teller", "start_tijd", "eind_tijd", "code", "soort", "punten") VALUES ('605ebb13-a6dc-45b7-80bf-b17bf0fb81d8', 'a8d9cd8b-d0e6-489e-9926-f611366e435a', 'Avonddienst', 'AVOND', NULL, NULL, NULL, NULL, NULL);
INSERT INTO "dienstrooster_shift_type" ("id", "pool_id", "naam", "teller", "start_tijd", "eind_tijd", "code", "soort", "punten") VALUES ('7000a3f5-cdb7-4346-a498-32fc91fd65cb', 'a8d9cd8b-d0e6-489e-9926-f611366e435a', 'Feestdag', 'FEESTDAG', NULL, NULL, NULL, NULL, NULL);
INSERT INTO "dienstrooster_shift_type" ("id", "pool_id", "naam", "teller", "start_tijd", "eind_tijd", "code", "soort", "punten") VALUES ('7fd818d8-c816-46aa-bffa-b1a1c346f824', '2c202a88-a975-408e-9253-e27db4e2fa66', 'Avonddienst', 'AVOND', '17:36', '23:12', 'AD', 'AVOND', 0.6);
INSERT INTO "dienstrooster_shift_type" ("id", "pool_id", "naam", "teller", "start_tijd", "eind_tijd", "code", "soort", "punten") VALUES ('841140b6-2573-4710-a350-a6723eaab8ad', '2c202a88-a975-408e-9253-e27db4e2fa66', 'Dagdienst', 'WEEKEND', '08:30', '18:12', 'DD', 'DAG', 1);
INSERT INTO "dienstrooster_shift_type" ("id", "pool_id", "naam", "teller", "start_tijd", "eind_tijd", "code", "soort", "punten") VALUES ('892056c3-a8d6-427e-a9cd-c840ecd4509c', '2c202a88-a975-408e-9253-e27db4e2fa66', 'Nachtdienst', 'AVOND', '22:30', '08:30', 'ND', 'NACHT', 1);
INSERT INTO "dienstrooster_shift_type" ("id", "pool_id", "naam", "teller", "start_tijd", "eind_tijd", "code", "soort", "punten") VALUES ('d5089312-0546-4d28-9b11-e95e3ec75b09', '2c202a88-a975-408e-9253-e27db4e2fa66', 'Uitloopdienst', 'AVOND', '17:36', '20:00', 'UD', 'UITLOOP', 0.2);
INSERT INTO "dienstrooster_shift_type" ("id", "pool_id", "naam", "teller", "start_tijd", "eind_tijd", "code", "soort", "punten") VALUES ('e5ff8df2-5c2f-421d-a991-2ad13db6674a', 'a8d9cd8b-d0e6-489e-9926-f611366e435a', 'Zondag', 'WEEKEND', NULL, NULL, NULL, NULL, NULL);
INSERT INTO "dienstrooster_submission" ("id", "person_id", "schedule_period_id", "status", "ingediend_op", "row_version", "aangemaakt_op", "deeltijd_gecontroleerd_op") VALUES ('02470f59-b341-4147-ac2e-da8781910601', '10287cf6-f1e4-4f68-85b7-f96d4a421e56', '3bed2283-8fa5-4f89-a2cc-a9623af7fd58', 'BEVESTIGD', '2026-11-30T21:40:27.666Z', 1, '2026-11-30T21:40:27.666Z', NULL);
INSERT INTO "dienstrooster_submission" ("id", "person_id", "schedule_period_id", "status", "ingediend_op", "row_version", "aangemaakt_op", "deeltijd_gecontroleerd_op") VALUES ('0f02f494-8bda-4b63-8e37-5f88e2d3795e', '8aa82895-1108-44fb-8d13-766d6679d4a3', '3bed2283-8fa5-4f89-a2cc-a9623af7fd58', 'NIET_BEGONNEN', NULL, 1, '2026-11-30T21:40:27.666Z', NULL);
INSERT INTO "dienstrooster_submission" ("id", "person_id", "schedule_period_id", "status", "ingediend_op", "row_version", "aangemaakt_op", "deeltijd_gecontroleerd_op") VALUES ('104085f7-c326-402b-890b-6779eaee378f', '1f96a6fc-9f06-4b1f-ad0e-210c55a170ae', '3bed2283-8fa5-4f89-a2cc-a9623af7fd58', 'NIET_BEGONNEN', NULL, 1, '2026-11-30T21:40:27.666Z', NULL);
INSERT INTO "dienstrooster_submission" ("id", "person_id", "schedule_period_id", "status", "ingediend_op", "row_version", "aangemaakt_op", "deeltijd_gecontroleerd_op") VALUES ('1e9c93ff-773e-42e8-8925-1e0d72ff3730', 'cb442ce4-c7ee-429a-8cf0-1e8fe4a6c3d9', '3bed2283-8fa5-4f89-a2cc-a9623af7fd58', 'BEZIG', NULL, 1, '2026-11-30T21:40:27.666Z', NULL);
INSERT INTO "dienstrooster_submission" ("id", "person_id", "schedule_period_id", "status", "ingediend_op", "row_version", "aangemaakt_op", "deeltijd_gecontroleerd_op") VALUES ('1f2bc7b3-c78e-499d-bb22-a96e61b1228a', 'c3567e6c-b1a3-4396-bc85-5abc0479a0ef', '3bed2283-8fa5-4f89-a2cc-a9623af7fd58', 'BEVESTIGD', '2026-11-30T21:40:27.666Z', 1, '2026-11-30T21:40:27.666Z', NULL);
INSERT INTO "dienstrooster_submission" ("id", "person_id", "schedule_period_id", "status", "ingediend_op", "row_version", "aangemaakt_op", "deeltijd_gecontroleerd_op") VALUES ('2d0a0fa3-09d6-4176-a8f6-1db588df4fa7', '0b2e5cc8-893f-456a-8fde-89c5c13e3df7', '3bed2283-8fa5-4f89-a2cc-a9623af7fd58', 'NIET_BEGONNEN', NULL, 1, '2026-11-30T21:40:27.666Z', NULL);
INSERT INTO "dienstrooster_submission" ("id", "person_id", "schedule_period_id", "status", "ingediend_op", "row_version", "aangemaakt_op", "deeltijd_gecontroleerd_op") VALUES ('38dd349c-657e-4f28-97fc-d7194403b6c5', '4310fd11-9499-4a1c-8660-8fd0a75f5bf8', '3bed2283-8fa5-4f89-a2cc-a9623af7fd58', 'BEZIG', NULL, 1, '2026-11-30T21:40:27.666Z', NULL);
INSERT INTO "dienstrooster_submission" ("id", "person_id", "schedule_period_id", "status", "ingediend_op", "row_version", "aangemaakt_op", "deeltijd_gecontroleerd_op") VALUES ('473a2fb4-07b8-4e4d-aeaa-35f1509a3924', '5a53326a-7330-4447-bc68-2c04513139ad', '3bed2283-8fa5-4f89-a2cc-a9623af7fd58', 'NIET_BEGONNEN', NULL, 1, '2026-11-30T21:40:27.666Z', NULL);
INSERT INTO "dienstrooster_submission" ("id", "person_id", "schedule_period_id", "status", "ingediend_op", "row_version", "aangemaakt_op", "deeltijd_gecontroleerd_op") VALUES ('4c74f26a-f9b9-4ff6-99d1-0a91ad757119', '9b36ff05-3033-4bf9-b092-79bc4047706a', '3bed2283-8fa5-4f89-a2cc-a9623af7fd58', 'NIET_BEGONNEN', NULL, 1, '2026-11-30T21:40:27.666Z', NULL);
INSERT INTO "dienstrooster_submission" ("id", "person_id", "schedule_period_id", "status", "ingediend_op", "row_version", "aangemaakt_op", "deeltijd_gecontroleerd_op") VALUES ('56993a2f-4959-4329-95a4-813dddb6469b', 'e7039e9a-bb7c-41f1-934b-79bd89efdedf', '3bed2283-8fa5-4f89-a2cc-a9623af7fd58', 'NIET_BEGONNEN', NULL, 1, '2026-11-30T21:40:27.666Z', NULL);
INSERT INTO "dienstrooster_submission" ("id", "person_id", "schedule_period_id", "status", "ingediend_op", "row_version", "aangemaakt_op", "deeltijd_gecontroleerd_op") VALUES ('58cae0c1-49b8-40c6-8b30-6a9609af37a8', '95f95cf8-775b-40e9-a4e5-1ec1e985fd15', '3bed2283-8fa5-4f89-a2cc-a9623af7fd58', 'NIET_BEGONNEN', NULL, 1, '2026-11-30T21:40:27.666Z', NULL);
INSERT INTO "dienstrooster_submission" ("id", "person_id", "schedule_period_id", "status", "ingediend_op", "row_version", "aangemaakt_op", "deeltijd_gecontroleerd_op") VALUES ('5965af07-fdec-497e-85b8-78431b13d790', '46fca377-1b83-4b38-a1b2-784ec77577f6', '3bed2283-8fa5-4f89-a2cc-a9623af7fd58', 'NIET_BEGONNEN', NULL, 1, '2026-11-30T21:40:27.666Z', NULL);
INSERT INTO "dienstrooster_submission" ("id", "person_id", "schedule_period_id", "status", "ingediend_op", "row_version", "aangemaakt_op", "deeltijd_gecontroleerd_op") VALUES ('606cb3c1-7ff5-40ce-b62c-58d14ebf5f65', 'a5587dd6-3c04-462d-8c3e-bb25653d0173', '3bed2283-8fa5-4f89-a2cc-a9623af7fd58', 'BEVESTIGD', '2026-11-30T21:40:27.666Z', 1, '2026-11-30T21:40:27.666Z', NULL);
INSERT INTO "dienstrooster_submission" ("id", "person_id", "schedule_period_id", "status", "ingediend_op", "row_version", "aangemaakt_op", "deeltijd_gecontroleerd_op") VALUES ('679a7f95-9de7-4aa3-a29c-2367ee4ebeed', '2de0f9ca-6029-4d42-baf0-214de463cd10', '3bed2283-8fa5-4f89-a2cc-a9623af7fd58', 'BEZIG', NULL, 1, '2026-11-30T21:40:27.666Z', NULL);
INSERT INTO "dienstrooster_submission" ("id", "person_id", "schedule_period_id", "status", "ingediend_op", "row_version", "aangemaakt_op", "deeltijd_gecontroleerd_op") VALUES ('7cb6e5d8-bdd3-4198-aa48-fa509a36b23c', '3b071e25-c675-42f2-897c-2ebf31af040d', '3bed2283-8fa5-4f89-a2cc-a9623af7fd58', 'BEZIG', NULL, 1, '2026-11-30T21:40:27.666Z', NULL);
INSERT INTO "dienstrooster_submission" ("id", "person_id", "schedule_period_id", "status", "ingediend_op", "row_version", "aangemaakt_op", "deeltijd_gecontroleerd_op") VALUES ('a244b58a-5e69-4736-8712-101e2d9425ad', '4111ca09-5eee-4514-a849-08f8a9d6d7f2', '3bed2283-8fa5-4f89-a2cc-a9623af7fd58', 'BEZIG', NULL, 1, '2026-11-30T21:40:27.666Z', NULL);
INSERT INTO "dienstrooster_submission" ("id", "person_id", "schedule_period_id", "status", "ingediend_op", "row_version", "aangemaakt_op", "deeltijd_gecontroleerd_op") VALUES ('a98753f5-4efe-4c19-8c69-7a981e7d3309', '494ea8ae-0a97-4088-9cb4-3b3fa5b58ed7', '3bed2283-8fa5-4f89-a2cc-a9623af7fd58', 'BEZIG', NULL, 1, '2026-11-30T21:40:27.666Z', NULL);
INSERT INTO "dienstrooster_submission" ("id", "person_id", "schedule_period_id", "status", "ingediend_op", "row_version", "aangemaakt_op", "deeltijd_gecontroleerd_op") VALUES ('b618ea51-335b-447a-a9cc-1ee0b3ddb42a', '75dcedbe-12fc-4fec-a413-a925615b54d2', '3bed2283-8fa5-4f89-a2cc-a9623af7fd58', 'BEVESTIGD', '2026-11-30T21:40:27.666Z', 1, '2026-11-30T21:40:27.666Z', NULL);
INSERT INTO "dienstrooster_submission" ("id", "person_id", "schedule_period_id", "status", "ingediend_op", "row_version", "aangemaakt_op", "deeltijd_gecontroleerd_op") VALUES ('b94b0cf1-cbbf-44bb-9795-a13c1cf2edd0', '5838abbe-77f9-414c-8b1e-ecea9d168e54', '3bed2283-8fa5-4f89-a2cc-a9623af7fd58', 'BEVESTIGD', '2026-11-30T21:40:27.666Z', 1, '2026-11-30T21:40:27.666Z', NULL);
INSERT INTO "dienstrooster_submission" ("id", "person_id", "schedule_period_id", "status", "ingediend_op", "row_version", "aangemaakt_op", "deeltijd_gecontroleerd_op") VALUES ('bb1e9a85-2e7a-49ca-aeec-af5a9c6a5130', 'e29e31c3-ea04-42e9-9ca1-d9ee665b2a7f', '3bed2283-8fa5-4f89-a2cc-a9623af7fd58', 'NIET_BEGONNEN', NULL, 1, '2026-11-30T21:40:27.666Z', NULL);
INSERT INTO "dienstrooster_submission" ("id", "person_id", "schedule_period_id", "status", "ingediend_op", "row_version", "aangemaakt_op", "deeltijd_gecontroleerd_op") VALUES ('c4d363b8-dec1-4c56-bcdc-439578405cd7', '28f36517-24a5-4d2f-9d6a-0c4e9a075539', '3bed2283-8fa5-4f89-a2cc-a9623af7fd58', 'BEZIG', NULL, 1, '2026-11-30T21:40:27.666Z', NULL);
INSERT INTO "dienstrooster_submission" ("id", "person_id", "schedule_period_id", "status", "ingediend_op", "row_version", "aangemaakt_op", "deeltijd_gecontroleerd_op") VALUES ('c6015142-00d1-49ca-9734-8df51dbb8dd0', 'c1bc657f-fcc4-4350-bf1f-360a0dc5347e', '3bed2283-8fa5-4f89-a2cc-a9623af7fd58', 'NIET_BEGONNEN', NULL, 1, '2026-11-30T21:40:27.666Z', NULL);
INSERT INTO "dienstrooster_submission" ("id", "person_id", "schedule_period_id", "status", "ingediend_op", "row_version", "aangemaakt_op", "deeltijd_gecontroleerd_op") VALUES ('cd9bbc30-f445-43a0-beaa-7c4219375c42', 'ba80c92b-29a1-4894-8950-6fb97de434b8', '3bed2283-8fa5-4f89-a2cc-a9623af7fd58', 'BEVESTIGD', '2026-11-30T21:40:27.666Z', 1, '2026-11-30T21:40:27.666Z', NULL);
INSERT INTO "dienstrooster_submission" ("id", "person_id", "schedule_period_id", "status", "ingediend_op", "row_version", "aangemaakt_op", "deeltijd_gecontroleerd_op") VALUES ('cdaf9775-f5ce-467a-8301-27cc06d65968', 'bfdb94d6-0e72-481a-8edb-c1b42fb8d04f', '3bed2283-8fa5-4f89-a2cc-a9623af7fd58', 'BEVESTIGD', '2026-11-30T21:40:27.666Z', 1, '2026-11-30T21:40:27.666Z', NULL);
INSERT INTO "dienstrooster_submission" ("id", "person_id", "schedule_period_id", "status", "ingediend_op", "row_version", "aangemaakt_op", "deeltijd_gecontroleerd_op") VALUES ('d5ad5513-2c30-43c9-9df2-3cf4e4702b12', '4ccb55bf-76dd-49bb-ae16-d9d4bbaaf435', '3bed2283-8fa5-4f89-a2cc-a9623af7fd58', 'BEZIG', NULL, 1, '2026-11-30T21:40:27.666Z', NULL);
INSERT INTO "dienstrooster_submission" ("id", "person_id", "schedule_period_id", "status", "ingediend_op", "row_version", "aangemaakt_op", "deeltijd_gecontroleerd_op") VALUES ('e2601605-5c8d-4d9e-a1c9-8db28454894e', 'b336feab-e75c-426c-919e-f2d85e2339c7', '3bed2283-8fa5-4f89-a2cc-a9623af7fd58', 'BEVESTIGD', '2026-11-30T21:40:27.666Z', 1, '2026-11-30T21:40:27.666Z', NULL);
INSERT INTO "dienstrooster_submission" ("id", "person_id", "schedule_period_id", "status", "ingediend_op", "row_version", "aangemaakt_op", "deeltijd_gecontroleerd_op") VALUES ('e7463268-8867-44d9-b35b-ecd9dcaade73', 'b07b0b87-b04e-4375-8711-592f3d7411fb', '3bed2283-8fa5-4f89-a2cc-a9623af7fd58', 'BEZIG', NULL, 1, '2026-11-30T21:40:27.666Z', NULL);
INSERT INTO "dienstrooster_submission" ("id", "person_id", "schedule_period_id", "status", "ingediend_op", "row_version", "aangemaakt_op", "deeltijd_gecontroleerd_op") VALUES ('e873a3f9-c645-4fc0-ae3f-aaafd2c97920', '51b42043-1374-4b41-bf8b-351be1799b56', '3bed2283-8fa5-4f89-a2cc-a9623af7fd58', 'BEVESTIGD', '2026-11-30T21:40:27.666Z', 1, '2026-11-30T21:40:27.666Z', NULL);
INSERT INTO "dienstrooster_submission" ("id", "person_id", "schedule_period_id", "status", "ingediend_op", "row_version", "aangemaakt_op", "deeltijd_gecontroleerd_op") VALUES ('ee4b1776-3119-4496-8b85-87240fe47762', '134b3433-69dd-42aa-ac0c-c4cee33bf336', '3bed2283-8fa5-4f89-a2cc-a9623af7fd58', 'NIET_BEGONNEN', NULL, 1, '2026-11-30T21:40:27.666Z', NULL);
INSERT INTO "dienstrooster_submission" ("id", "person_id", "schedule_period_id", "status", "ingediend_op", "row_version", "aangemaakt_op", "deeltijd_gecontroleerd_op") VALUES ('f4500145-2be8-4eff-83d1-33881cab6ea6', '9e000224-801c-41a4-89ab-23e191584bcf', '3bed2283-8fa5-4f89-a2cc-a9623af7fd58', 'BEZIG', NULL, 1, '2026-11-30T21:40:27.666Z', NULL);
INSERT INTO "dienstrooster_submission" ("id", "person_id", "schedule_period_id", "status", "ingediend_op", "row_version", "aangemaakt_op", "deeltijd_gecontroleerd_op") VALUES ('f9ab84ce-a7d8-43c8-bd02-2b37f887faed', 'b5e9efbf-edd1-471b-9db0-2109b42ed612', '3bed2283-8fa5-4f89-a2cc-a9623af7fd58', 'BEVESTIGD', '2026-11-30T21:40:27.666Z', 1, '2026-11-30T21:40:27.666Z', NULL);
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
