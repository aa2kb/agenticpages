ALTER TABLE "users" ADD COLUMN "deleted_at" bigint;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "clerk_updated_at" bigint;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "banned" smallint DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "locked" smallint DEFAULT 0 NOT NULL;--> statement-breakpoint
-- A rolling deployment can still run a Worker that uses the earlier flag.
UPDATE users SET deleted_at = updated_at WHERE deleted = 1;
--> statement-breakpoint
CREATE FUNCTION sync_user_deletion() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND OLD.deleted_at IS NOT NULL THEN
    NEW.deleted_at := OLD.deleted_at;
  ELSIF NEW.deleted_at IS NULL AND NEW.deleted = 1 THEN
    NEW.deleted_at := floor(extract(epoch FROM clock_timestamp()) * 1000)::bigint;
  END IF;
  NEW.deleted := CASE WHEN NEW.deleted_at IS NOT NULL THEN 1 ELSE 0 END;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER sync_user_deletion BEFORE INSERT OR UPDATE OF deleted, deleted_at ON users
FOR EACH ROW EXECUTE FUNCTION sync_user_deletion();
--> statement-breakpoint
CREATE UNIQUE INDEX "users_active_email_idx" ON "users" USING btree (lower("email")) WHERE "users"."deleted_at" IS NULL;
