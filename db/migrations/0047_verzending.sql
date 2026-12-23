CREATE TABLE `dienstrooster_verzending` (
	`id` text PRIMARY KEY NOT NULL,
	`period_id` text NOT NULL,
	`dienst` text NOT NULL,
	`code_hash` text NOT NULL,
	`soort` text NOT NULL,
	`automatisch` integer NOT NULL,
	`codenamen_json` text NOT NULL,
	`verstuurd_op` text NOT NULL,
	`gemeld_op` text,
	`uitslag_json` text,
	`afgehandeld_op` text,
	`controles` integer DEFAULT 0 NOT NULL,
	`laatste_controle_op` text,
	`gewaarschuwd_op` text,
	FOREIGN KEY (`period_id`) REFERENCES `dienstrooster_schedule_period`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `verzending_code_uniq` ON `dienstrooster_verzending` (`code_hash`);--> statement-breakpoint
CREATE INDEX `verzending_period_idx` ON `dienstrooster_verzending` (`period_id`);
