CREATE TABLE `page_invites` (
	`share_id` text PRIMARY KEY NOT NULL,
	`token_hash` text NOT NULL,
	`created_at` integer NOT NULL,
	`expires_at` integer NOT NULL,
	`used_at` integer,
	`session_hash` text,
	`session_expires_at` integer,
	`reader_epoch` integer,
	FOREIGN KEY (`share_id`) REFERENCES `site_shares`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `page_invites_token_idx` ON `page_invites` (`token_hash`);--> statement-breakpoint
CREATE UNIQUE INDEX `page_invites_session_idx` ON `page_invites` (`session_hash`);--> statement-breakpoint
ALTER TABLE `sites` ADD `comments_enabled` integer DEFAULT true NOT NULL;