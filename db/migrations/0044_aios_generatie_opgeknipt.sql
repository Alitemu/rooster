ALTER TABLE `dienstrooster_aios_generatie` ADD `opgeknipt_json` text;--> statement-breakpoint
UPDATE `dienstrooster_aios_generatie` SET `opgeknipt_json` = (
	SELECT json_group_array(k.`blok_id`) FROM `dienstrooster_aios_blokkeuze` k
	WHERE k.`period_id` = `dienstrooster_aios_generatie`.`period_id` AND k.`opknippen` = 1
);
