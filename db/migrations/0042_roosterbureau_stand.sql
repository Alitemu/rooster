CREATE TABLE `dienstrooster_roosterbureau_stand` (
	`period_id` text NOT NULL,
	`slot_id` text NOT NULL,
	`person_id` text,
	`verstuurd_op` text NOT NULL,
	FOREIGN KEY (`period_id`) REFERENCES `dienstrooster_schedule_period`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `roosterbureau_stand_uniq` ON `dienstrooster_roosterbureau_stand` (`period_id`,`slot_id`);
