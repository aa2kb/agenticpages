CREATE TABLE `activity` (
	`id` text PRIMARY KEY NOT NULL,
	`workspace_id` text NOT NULL,
	`actor_email` text NOT NULL,
	`action` text NOT NULL,
	`target_type` text,
	`target_id` text,
	`target_name` text,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`workspace_id`) REFERENCES `workspaces`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `activity_ws_created_idx` ON `activity` (`workspace_id`,`created_at`);--> statement-breakpoint
CREATE TABLE `comments` (
	`id` text PRIMARY KEY NOT NULL,
	`site_id` text NOT NULL,
	`parent_id` text,
	`author_user_id` text,
	`author_email` text NOT NULL,
	`author_name` text,
	`body` text NOT NULL,
	`path` text,
	`pin_x` integer,
	`pin_y` integer,
	`internal` integer DEFAULT false NOT NULL,
	`resolved_at` integer,
	`resolved_by` text,
	`deleted_at` integer,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`site_id`) REFERENCES `sites`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `comments_site_idx` ON `comments` (`site_id`);--> statement-breakpoint
CREATE INDEX `comments_parent_idx` ON `comments` (`parent_id`);--> statement-breakpoint
CREATE INDEX `comments_author_idx` ON `comments` (`author_email`);--> statement-breakpoint
CREATE TABLE `folder_members` (
	`id` text PRIMARY KEY NOT NULL,
	`folder_id` text NOT NULL,
	`user_id` text NOT NULL,
	`role` text DEFAULT 'viewer' NOT NULL,
	`added_by` text,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`folder_id`) REFERENCES `folders`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `folder_members_folder_user_idx` ON `folder_members` (`folder_id`,`user_id`);--> statement-breakpoint
CREATE INDEX `folder_members_user_idx` ON `folder_members` (`user_id`);--> statement-breakpoint
CREATE TABLE `folders` (
	`id` text PRIMARY KEY NOT NULL,
	`workspace_id` text NOT NULL,
	`parent_id` text,
	`name` text NOT NULL,
	`kind` text DEFAULT 'folder' NOT NULL,
	`owner_id` text NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`workspace_id`) REFERENCES `workspaces`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`owner_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `folders_workspace_idx` ON `folders` (`workspace_id`);--> statement-breakpoint
CREATE INDEX `folders_parent_idx` ON `folders` (`parent_id`);--> statement-breakpoint
CREATE TABLE `page_view_days` (
	`site_id` text NOT NULL,
	`day` text NOT NULL,
	`visitor` text NOT NULL,
	`known` integer DEFAULT false NOT NULL,
	`views` integer DEFAULT 0 NOT NULL,
	PRIMARY KEY(`site_id`, `day`, `visitor`),
	FOREIGN KEY (`site_id`) REFERENCES `sites`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `page_view_days_day_idx` ON `page_view_days` (`day`);--> statement-breakpoint
CREATE TABLE `page_visits` (
	`site_id` text NOT NULL,
	`email` text NOT NULL,
	`views` integer DEFAULT 0 NOT NULL,
	`first_at` integer NOT NULL,
	`last_at` integer NOT NULL,
	PRIMARY KEY(`site_id`, `email`),
	FOREIGN KEY (`site_id`) REFERENCES `sites`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `page_visits_email_idx` ON `page_visits` (`email`);--> statement-breakpoint
CREATE TABLE `reader_codes` (
	`id` text PRIMARY KEY NOT NULL,
	`email` text NOT NULL,
	`code_hash` text NOT NULL,
	`attempts` integer DEFAULT 0 NOT NULL,
	`expires_at` integer NOT NULL,
	`created_at` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `reader_codes_email_idx` ON `reader_codes` (`email`);--> statement-breakpoint
CREATE TABLE `readers` (
	`email` text PRIMARY KEY NOT NULL,
	`name` text,
	`verified_at` integer NOT NULL,
	`epoch` integer DEFAULT 1 NOT NULL
);
--> statement-breakpoint
CREATE TABLE `stars` (
	`user_id` text NOT NULL,
	`item_type` text NOT NULL,
	`item_id` text NOT NULL,
	`created_at` integer NOT NULL,
	PRIMARY KEY(`user_id`, `item_type`, `item_id`),
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `workspace_members` (
	`id` text PRIMARY KEY NOT NULL,
	`workspace_id` text NOT NULL,
	`user_id` text,
	`email` text NOT NULL,
	`role` text DEFAULT 'member' NOT NULL,
	`status` text DEFAULT 'invited' NOT NULL,
	`invited_by` text,
	`joined_at` integer,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`workspace_id`) REFERENCES `workspaces`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `workspace_members_ws_email_idx` ON `workspace_members` (`workspace_id`,`email`);--> statement-breakpoint
CREATE INDEX `workspace_members_user_idx` ON `workspace_members` (`user_id`);--> statement-breakpoint
CREATE INDEX `workspace_members_email_idx` ON `workspace_members` (`email`);--> statement-breakpoint
CREATE TABLE `workspaces` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`owner_id` text NOT NULL,
	`personal` integer DEFAULT false NOT NULL,
	`domain` text,
	`domain_token` text,
	`domain_verified_at` integer,
	`allow_join` integer DEFAULT false NOT NULL,
	`domain_sharing` integer DEFAULT true NOT NULL,
	`client_access` integer DEFAULT true NOT NULL,
	`analytics_enabled` integer DEFAULT true NOT NULL,
	`comments_enabled` integer DEFAULT true NOT NULL,
	`comment_visibility` text DEFAULT 'all' NOT NULL,
	`header_show_name` integer DEFAULT true NOT NULL,
	`header_label` text,
	`header_notice` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`owner_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `workspaces_owner_idx` ON `workspaces` (`owner_id`);--> statement-breakpoint
CREATE INDEX `workspaces_domain_idx` ON `workspaces` (`domain`);--> statement-breakpoint
ALTER TABLE `site_shares` ADD `role` text DEFAULT 'comment' NOT NULL;--> statement-breakpoint
ALTER TABLE `site_shares` ADD `invited_by` text;--> statement-breakpoint
ALTER TABLE `sites` ADD `workspace_id` text;--> statement-breakpoint
ALTER TABLE `sites` ADD `folder_id` text;--> statement-breakpoint
ALTER TABLE `sites` ADD `kind` text DEFAULT 'website' NOT NULL;--> statement-breakpoint
ALTER TABLE `sites` ADD `source` text;--> statement-breakpoint
ALTER TABLE `sites` ADD `audience_role` text DEFAULT 'comment' NOT NULL;--> statement-breakpoint
ALTER TABLE `sites` ADD `comment_visibility` text;--> statement-breakpoint
ALTER TABLE `sites` ADD `archived_at` integer;--> statement-breakpoint
CREATE INDEX `sites_workspace_idx` ON `sites` (`workspace_id`);--> statement-breakpoint
CREATE INDEX `sites_folder_idx` ON `sites` (`folder_id`);--> statement-breakpoint
ALTER TABLE `users` ADD `current_workspace_id` text;--> statement-breakpoint
-- Data: every existing user gets a personal workspace that holds their pages (docs/features/team-workspaces.md).
INSERT INTO `workspaces` (`id`, `name`, `owner_id`, `personal`, `domain_sharing`, `client_access`, `analytics_enabled`, `comments_enabled`, `comment_visibility`, `header_show_name`, `allow_join`, `created_at`, `updated_at`)
SELECT 'ws_' || lower(hex(randomblob(8))), 'Personal', `id`, 1, 1, 1, 1, 1, 'all', 1, 0, CAST(unixepoch('subsec') * 1000 AS INTEGER), CAST(unixepoch('subsec') * 1000 AS INTEGER)
FROM `users` WHERE `deleted` = 0;--> statement-breakpoint
INSERT INTO `workspace_members` (`id`, `workspace_id`, `user_id`, `email`, `role`, `status`, `joined_at`, `created_at`)
SELECT 'wm_' || lower(hex(randomblob(8))), w.`id`, w.`owner_id`, lower(u.`email`), 'owner', 'active', w.`created_at`, w.`created_at`
FROM `workspaces` w JOIN `users` u ON u.`id` = w.`owner_id` WHERE w.`personal` = 1;--> statement-breakpoint
UPDATE `users` SET `current_workspace_id` = (SELECT w.`id` FROM `workspaces` w WHERE w.`owner_id` = `users`.`id` AND w.`personal` = 1) WHERE `current_workspace_id` IS NULL;--> statement-breakpoint
UPDATE `sites` SET `workspace_id` = (SELECT w.`id` FROM `workspaces` w WHERE w.`owner_id` = `sites`.`owner_id` AND w.`personal` = 1) WHERE `workspace_id` IS NULL;
