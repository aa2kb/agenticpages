CREATE TABLE `invite_messages` (
	`id` text PRIMARY KEY NOT NULL,
	`share_id` text NOT NULL,
	`created` integer NOT NULL,
	`sent_at` integer,
	`pixel_hash` text,
	`opened_at` integer,
	`linked_at` integer,
	`device` text,
	FOREIGN KEY (`share_id`) REFERENCES `site_shares`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `invite_messages_pixel` ON `invite_messages` (`pixel_hash`);--> statement-breakpoint
CREATE INDEX `invite_messages_share` ON `invite_messages` (`share_id`,`created`);--> statement-breakpoint
CREATE INDEX `invite_messages_age` ON `invite_messages` (`created`);--> statement-breakpoint
CREATE TABLE `reader_opens` (
	`id` text PRIMARY KEY NOT NULL,
	`site_id` text NOT NULL,
	`reader` text NOT NULL,
	`at` integer NOT NULL,
	`version` integer,
	`device` text NOT NULL,
	`browser` text,
	`platform` text,
	FOREIGN KEY (`site_id`) REFERENCES `sites`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `reader_opens_history` ON `reader_opens` (`site_id`,`reader`,`at`);--> statement-breakpoint
CREATE INDEX `reader_opens_age` ON `reader_opens` (`at`);--> statement-breakpoint
CREATE TABLE `viewer_device_days` (
	`site_id` text NOT NULL,
	`day` text NOT NULL,
	`device` text NOT NULL,
	`views` integer NOT NULL,
	PRIMARY KEY(`site_id`, `day`, `device`),
	FOREIGN KEY (`site_id`) REFERENCES `sites`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `viewer_devices_day` ON `viewer_device_days` (`day`);