ALTER TABLE `sites` ADD `header_enabled` integer DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE `workspaces` ADD `header_logo` text;--> statement-breakpoint
ALTER TABLE `workspaces` ADD `header_background` text;--> statement-breakpoint
ALTER TABLE `workspaces` ADD `header_text` text;--> statement-breakpoint
ALTER TABLE `workspaces` ADD `header_accent` text;