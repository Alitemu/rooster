CREATE TABLE `dienstrooster_overname` (
	`id` text PRIMARY KEY NOT NULL,
	`period_id` text NOT NULL,
	`slot_id` text NOT NULL,
	`volgnummer` integer NOT NULL,
	`van_person_id` text NOT NULL,
	`naar_person_id` text,
	`soort` text NOT NULL,
	`delta_van` integer DEFAULT 0 NOT NULL,
	`delta_naar` integer DEFAULT 0 NOT NULL,
	`verrekend_in_periode_id` text,
	`aangemaakt_door` text NOT NULL,
	`aangemaakt_op` text NOT NULL,
	FOREIGN KEY (`period_id`) REFERENCES `dienstrooster_schedule_period`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`slot_id`) REFERENCES `dienstrooster_shift_slot`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`van_person_id`) REFERENCES `dienstrooster_person`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`naar_person_id`) REFERENCES `dienstrooster_person`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`verrekend_in_periode_id`) REFERENCES `dienstrooster_schedule_period`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`aangemaakt_door`) REFERENCES `dienstrooster_person`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `overname_uniq` ON `dienstrooster_overname` (`slot_id`,`volgnummer`);--> statement-breakpoint
CREATE INDEX `overname_period_idx` ON `dienstrooster_overname` (`period_id`);--> statement-breakpoint
ALTER TABLE `dienstrooster_ledger_entry` ADD `overname_id` text;
