ALTER TABLE `dienstrooster_verzending` ADD `opnieuw_json` text;--> statement-breakpoint
ALTER TABLE `dienstrooster_verzending` ADD `pogingen` integer DEFAULT 0 NOT NULL;
