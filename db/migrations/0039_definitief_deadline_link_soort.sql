ALTER TABLE `dienstrooster_schedule_period` ADD `definitief_deadline` text;
--> statement-breakpoint
ALTER TABLE `dienstrooster_schedule_period` ADD `voorlopig_gemaild_op` text;
--> statement-breakpoint
ALTER TABLE `dienstrooster_schedule_period` ADD `deadline_herinnering_op` text;
--> statement-breakpoint
ALTER TABLE `dienstrooster_person_access_link` ADD `soort` text DEFAULT 'ROOSTER' NOT NULL;
--> statement-breakpoint
ALTER TABLE `dienstrooster_person_access_link` ADD `vervangen_op` text;
