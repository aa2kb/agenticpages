ALTER TABLE `sites` ADD `site_subdomain` text;--> statement-breakpoint
ALTER TABLE `sites` ADD `subdomain_change_allowed_at` integer;--> statement-breakpoint
CREATE UNIQUE INDEX `sites_workspace_label_idx` ON `sites` (`workspace_id`,`site_subdomain`);--> statement-breakpoint
ALTER TABLE `workspaces` ADD `workspace_subdomain` text;--> statement-breakpoint
ALTER TABLE `workspaces` ADD `subdomain_change_allowed_at` integer;--> statement-breakpoint
CREATE UNIQUE INDEX `workspaces_label_idx` ON `workspaces` (`workspace_subdomain`);--> statement-breakpoint
UPDATE workspaces SET workspace_subdomain = 'ws-' || lower(hex(randomblob(8))) WHERE workspace_subdomain IS NULL;--> statement-breakpoint
UPDATE sites SET site_subdomain = subdomain WHERE site_subdomain IS NULL;
