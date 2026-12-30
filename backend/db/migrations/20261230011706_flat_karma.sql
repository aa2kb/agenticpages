ALTER TABLE `folders` ADD `personal` integer DEFAULT false NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX `folders_personal_idx` ON `folders` (`workspace_id`,`owner_id`) WHERE "folders"."personal" = 1 AND "folders"."kind" = 'drive';
--> statement-breakpoint
-- Only repurpose a solo user's original default. Never take a team drive or revoke a grant.
UPDATE folders AS d SET name = 'Personal Drive', personal = 1
WHERE d.id = 'dr_' || d.workspace_id AND d.kind = 'drive' AND d.parent_id IS NULL
  AND EXISTS (SELECT 1 FROM workspaces w WHERE w.id = d.workspace_id AND w.personal = 1 AND w.owner_id = d.owner_id)
  AND NOT EXISTS (SELECT 1 FROM workspace_members m WHERE m.workspace_id = d.workspace_id AND m.user_id IS NOT d.owner_id)
  AND NOT EXISTS (SELECT 1 FROM folders c WHERE c.parent_id = d.id AND c.owner_id <> d.owner_id)
  AND NOT EXISTS (SELECT 1 FROM folder_members fm WHERE fm.folder_id = d.id OR fm.folder_id IN (SELECT id FROM folders WHERE parent_id = d.id))
  AND NOT EXISTS (SELECT 1 FROM sites s WHERE s.workspace_id = d.workspace_id AND s.owner_id <> d.owner_id
    AND (s.folder_id = d.id OR s.folder_id IN (SELECT id FROM folders WHERE parent_id = d.id)));
--> statement-breakpoint
UPDATE folders SET personal = 1 WHERE parent_id IN (SELECT id FROM folders WHERE personal = 1 AND kind = 'drive');
--> statement-breakpoint
INSERT INTO folders (id, workspace_id, owner_id, name, kind, personal, created_at, updated_at)
SELECT 'pd_' || lower(hex(randomblob(12))), workspace_id, user_id, 'Personal Drive', 'drive', 1, created_at, created_at
FROM workspace_members WHERE status = 'active' AND user_id IS NOT NULL
ON CONFLICT (workspace_id, owner_id) WHERE personal = 1 AND kind = 'drive' DO NOTHING;
--> statement-breakpoint
CREATE TRIGGER `block_personal_share` -- void:managed
BEFORE INSERT ON `folder_members`
FOR EACH ROW WHEN EXISTS (SELECT 1 FROM folders WHERE id = NEW.`folder_id` AND personal = 1)
BEGIN
  SELECT RAISE(ABORT, 'Personal Drive cannot be shared');
END;
--> statement-breakpoint
CREATE TRIGGER `keep_personal_drive` -- void:managed
BEFORE DELETE ON `folders`
FOR EACH ROW WHEN OLD.`personal` = 1 AND OLD.`kind` = 'drive'
    AND EXISTS (SELECT 1 FROM workspaces WHERE id = OLD.`workspace_id`)
BEGIN
  SELECT RAISE(ABORT, 'Personal Drive is fixed');
END;
--> statement-breakpoint
CREATE TRIGGER `personal_drive_insert` -- void:managed
AFTER INSERT ON `workspace_members`
FOR EACH ROW WHEN NEW.`status` = 'active' AND NEW.`user_id` IS NOT NULL
BEGIN
  INSERT INTO folders (id, workspace_id, owner_id, name, kind, personal, created_at, updated_at)
      VALUES ('pd_' || lower(hex(randomblob(12))), NEW.`workspace_id`, NEW.`user_id`, 'Personal Drive', 'drive', 1,
        NEW.`created_at`, NEW.`created_at`)
      ON CONFLICT (workspace_id, owner_id) WHERE personal = 1 AND kind = 'drive' DO NOTHING;
END;
--> statement-breakpoint
CREATE TRIGGER `personal_drive_update` -- void:managed
AFTER UPDATE ON `workspace_members`
FOR EACH ROW WHEN NEW.`status` = 'active' AND NEW.`user_id` IS NOT NULL
BEGIN
  INSERT INTO folders (id, workspace_id, owner_id, name, kind, personal, created_at, updated_at)
      VALUES ('pd_' || lower(hex(randomblob(12))), NEW.`workspace_id`, NEW.`user_id`, 'Personal Drive', 'drive', 1,
        NEW.`created_at`, NEW.`created_at`)
      ON CONFLICT (workspace_id, owner_id) WHERE personal = 1 AND kind = 'drive' DO NOTHING;
END;
--> statement-breakpoint
CREATE TRIGGER `protect_personal_drive` -- void:managed
BEFORE UPDATE ON `folders`
FOR EACH ROW WHEN OLD.`personal` = 1 AND OLD.`kind` = 'drive'
BEGIN
  SELECT RAISE(ABORT, 'Personal Drive is fixed');
END;
