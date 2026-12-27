CREATE TABLE `observations` (
	`id` text PRIMARY KEY NOT NULL,
	`workspace_id` text NOT NULL,
	`site_id` text NOT NULL,
	`version` integer,
	`kind` text NOT NULL,
	`at` integer NOT NULL,
	`verified` integer,
	`challenge` text,
	`view_id` text,
	`session` text,
	`browser_id` text,
	`reader` text,
	`known` integer DEFAULT 0 NOT NULL,
	`target` text,
	`device` text,
	`browser` text,
	`platform` text,
	`country` text,
	`region` text,
	`city` text,
	`language` text,
	`viewport` text,
	`source` text,
	FOREIGN KEY (`workspace_id`) REFERENCES `workspaces`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`site_id`) REFERENCES `sites`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `obs_time` ON `observations` (`at`);--> statement-breakpoint
CREATE INDEX `obs_ws` ON `observations` (`workspace_id`,`at`);--> statement-breakpoint
CREATE INDEX `obs_site` ON `observations` (`site_id`,`at`);--> statement-breakpoint
CREATE INDEX `obs_reader` ON `observations` (`workspace_id`,`reader`,`at`);--> statement-breakpoint
CREATE INDEX `obs_parent` ON `observations` (`view_id`,`kind`,`at`);--> statement-breakpoint
CREATE INDEX `obs_challenge` ON `observations` (`challenge`);--> statement-breakpoint
ALTER TABLE `workspaces` ADD `detailed_analytics` integer DEFAULT false NOT NULL;