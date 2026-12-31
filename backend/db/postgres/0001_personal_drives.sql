-- A rejoin has a new membership ID but the same workspace and user.
CREATE FUNCTION ensure_personal_drive() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO folders (id, workspace_id, owner_id, name, kind, personal, created_at, updated_at)
  VALUES ('pd_' || replace(gen_random_uuid()::text, '-', ''), NEW.workspace_id, NEW.user_id,
    'Personal Drive', 'drive', 1, NEW.created_at, NEW.created_at)
  ON CONFLICT (workspace_id, owner_id) WHERE personal = 1 AND kind = 'drive' DO NOTHING;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER personal_drive AFTER INSERT OR UPDATE ON workspace_members
  FOR EACH ROW WHEN (NEW.status = 'active' AND NEW.user_id IS NOT NULL)
  EXECUTE FUNCTION ensure_personal_drive();
--> statement-breakpoint
CREATE FUNCTION guard_drive() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' AND NOT EXISTS (SELECT 1 FROM workspaces WHERE id = OLD.workspace_id) THEN
    RETURN OLD;
  END IF;
  RAISE EXCEPTION 'Personal Drive is fixed';
END $$;
--> statement-breakpoint
CREATE TRIGGER protect_personal_drive BEFORE UPDATE OR DELETE ON folders
  FOR EACH ROW WHEN (OLD.personal = 1 AND OLD.kind = 'drive') EXECUTE FUNCTION guard_drive();
--> statement-breakpoint
CREATE FUNCTION guard_personal_share() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM folders WHERE id = NEW.folder_id AND personal = 1) THEN
    RAISE EXCEPTION 'Personal Drive cannot be shared';
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER block_personal_share BEFORE INSERT OR UPDATE OF folder_id ON folder_members
  FOR EACH ROW EXECUTE FUNCTION guard_personal_share();
