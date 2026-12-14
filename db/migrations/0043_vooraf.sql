ALTER TABLE `dienstrooster_schedule_period` ADD `vooraf_vastgelegd_op` text;--> statement-breakpoint
CREATE TABLE `dienstrooster_vooraf` (
	`period_id` text NOT NULL,
	`slot_id` text NOT NULL,
	`person_id` text NOT NULL,
	`bron` text NOT NULL,
	`vastgelegd_op` text NOT NULL,
	FOREIGN KEY (`period_id`) REFERENCES `dienstrooster_schedule_period`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`person_id`) REFERENCES `dienstrooster_person`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `vooraf_uniq` ON `dienstrooster_vooraf` (`period_id`,`slot_id`);
