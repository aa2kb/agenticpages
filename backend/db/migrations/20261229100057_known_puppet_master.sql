CREATE TABLE `frame_tickets` (
	`digest` text PRIMARY KEY NOT NULL,
	`site_id` text NOT NULL,
	`epoch` integer NOT NULL,
	`parent` text NOT NULL,
	`email` text,
	`credential` text,
	`target` text NOT NULL,
	`expires_at` integer NOT NULL,
	FOREIGN KEY (`site_id`) REFERENCES `sites`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `frame_expiry` ON `frame_tickets` (`expires_at`);