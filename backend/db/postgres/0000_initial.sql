CREATE TABLE "activity" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"actor_email" text NOT NULL,
	"action" text NOT NULL,
	"target_type" text,
	"target_id" text,
	"target_name" text,
	"created_at" bigint NOT NULL
);
--> statement-breakpoint
CREATE TABLE "analytics_weekly" (
	"id" serial PRIMARY KEY NOT NULL,
	"site_id" text NOT NULL,
	"week_start" text NOT NULL,
	"visitors" integer DEFAULT 0 NOT NULL,
	"pageviews" integer DEFAULT 0 NOT NULL,
	"sessions" integer DEFAULT 0 NOT NULL,
	"avg_session_duration" text DEFAULT '0' NOT NULL,
	"bounce_rate" text DEFAULT '0' NOT NULL,
	"synced_at" bigint NOT NULL
);
--> statement-breakpoint
CREATE TABLE "api_keys" (
	"id" text PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL,
	"name" text NOT NULL,
	"key_hash" text NOT NULL,
	"key_prefix" text NOT NULL,
	"kind" text DEFAULT 'user' NOT NULL,
	"app_row_id" text,
	"last_used_at" bigint,
	"revoked_at" bigint,
	"created_at" bigint NOT NULL
);
--> statement-breakpoint
CREATE TABLE "apps" (
	"id" text PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"app_id" text NOT NULL,
	"app_secret_hash" text NOT NULL,
	"callback_url" text NOT NULL,
	"created_at" bigint NOT NULL,
	"updated_at" bigint NOT NULL
);
--> statement-breakpoint
CREATE TABLE "comments" (
	"id" text PRIMARY KEY NOT NULL,
	"site_id" text NOT NULL,
	"parent_id" text,
	"author_user_id" text,
	"author_email" text NOT NULL,
	"author_name" text,
	"body" text NOT NULL,
	"path" text,
	"pin_x" integer,
	"pin_y" integer,
	"internal" smallint DEFAULT 0 NOT NULL,
	"resolved_at" bigint,
	"resolved_by" text,
	"deleted_at" bigint,
	"updated_at" bigint,
	"created_at" bigint NOT NULL
);
--> statement-breakpoint
CREATE TABLE "connect_codes" (
	"id" text PRIMARY KEY NOT NULL,
	"code_hash" text NOT NULL,
	"app_row_id" text NOT NULL,
	"user_id" text NOT NULL,
	"expires_at" bigint NOT NULL,
	"used_at" bigint,
	"created_at" bigint NOT NULL
);
--> statement-breakpoint
CREATE TABLE "device_sessions" (
	"id" text PRIMARY KEY NOT NULL,
	"device_code_hash" text NOT NULL,
	"user_code" text NOT NULL,
	"client_name" text NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"user_id" text,
	"key_cipher" text,
	"expires_at" bigint NOT NULL,
	"created_at" bigint NOT NULL
);
--> statement-breakpoint
CREATE TABLE "domains" (
	"id" text PRIMARY KEY NOT NULL,
	"site_id" text NOT NULL,
	"subdomain" text NOT NULL,
	"domain" text NOT NULL,
	"hostname" text NOT NULL,
	"type" text DEFAULT 'organization' NOT NULL,
	"dns_status" text DEFAULT 'active' NOT NULL,
	"approval_status" text DEFAULT 'approved' NOT NULL,
	"requested_by" text,
	"approved_by" text,
	"approved_at" bigint,
	"deleted_by_user" smallint DEFAULT 0 NOT NULL,
	"cf_hostname_id" text,
	"ssl_status" text,
	"verification_errors" text,
	"created_at" bigint NOT NULL,
	"updated_at" bigint NOT NULL
);
--> statement-breakpoint
CREATE TABLE "email_quota" (
	"month" text PRIMARY KEY NOT NULL,
	"sent" integer DEFAULT 0 NOT NULL
);
--> statement-breakpoint
CREATE TABLE "files" (
	"id" text PRIMARY KEY NOT NULL,
	"version_id" text NOT NULL,
	"path" text NOT NULL,
	"hash" text NOT NULL,
	"size" bigint NOT NULL,
	"content_type" text NOT NULL,
	"modified_at" bigint,
	"created_at" bigint NOT NULL
);
--> statement-breakpoint
CREATE TABLE "folder_members" (
	"id" text PRIMARY KEY NOT NULL,
	"folder_id" text NOT NULL,
	"user_id" text NOT NULL,
	"role" text DEFAULT 'viewer' NOT NULL,
	"added_by" text,
	"created_at" bigint NOT NULL
);
--> statement-breakpoint
CREATE TABLE "folders" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"parent_id" text,
	"name" text NOT NULL,
	"kind" text DEFAULT 'folder' NOT NULL,
	"personal" smallint DEFAULT 0 NOT NULL,
	"owner_id" text NOT NULL,
	"created_at" bigint NOT NULL,
	"updated_at" bigint NOT NULL
);
--> statement-breakpoint
CREATE TABLE "frame_tickets" (
	"digest" text PRIMARY KEY NOT NULL,
	"site_id" text NOT NULL,
	"epoch" integer NOT NULL,
	"parent" text NOT NULL,
	"email" text,
	"credential" jsonb,
	"target" text NOT NULL,
	"expires_at" bigint NOT NULL
);
--> statement-breakpoint
CREATE TABLE "gate_codes" (
	"id" text PRIMARY KEY NOT NULL,
	"site_id" text NOT NULL,
	"email" text NOT NULL,
	"code_hash" text NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"expires_at" bigint NOT NULL,
	"created_at" bigint NOT NULL
);
--> statement-breakpoint
CREATE TABLE "idempotency_keys" (
	"user_id" text NOT NULL,
	"key" text NOT NULL,
	"method" text NOT NULL,
	"path" text NOT NULL,
	"request_hash" text NOT NULL,
	"status" integer,
	"content_type" text,
	"response_cipher" text,
	"created_at" bigint NOT NULL,
	CONSTRAINT "idempotency_keys_user_id_key_pk" PRIMARY KEY("user_id","key")
);
--> statement-breakpoint
CREATE TABLE "invite_messages" (
	"id" text PRIMARY KEY NOT NULL,
	"share_id" text NOT NULL,
	"created" bigint NOT NULL,
	"sent_at" bigint,
	"pixel_hash" text,
	"opened_at" bigint,
	"linked_at" bigint,
	"device" text
);
--> statement-breakpoint
CREATE TABLE "observations" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"site_id" text NOT NULL,
	"version" integer,
	"kind" text NOT NULL,
	"at" bigint NOT NULL,
	"verified" bigint,
	"challenge" text,
	"view_id" text,
	"session" text,
	"browser_id" text,
	"file_id" text,
	"reader" text,
	"known" integer DEFAULT 0 NOT NULL,
	"target" text,
	"device" text,
	"browser" text,
	"platform" text,
	"country" text,
	"region" text,
	"city" text,
	"language" text,
	"viewport" text,
	"source" text
);
--> statement-breakpoint
CREATE TABLE "page_invites" (
	"share_id" text PRIMARY KEY NOT NULL,
	"token_hash" text NOT NULL,
	"created_at" bigint NOT NULL,
	"expires_at" bigint NOT NULL,
	"used_at" bigint,
	"session_hash" text,
	"session_expires_at" bigint,
	"reader_epoch" integer
);
--> statement-breakpoint
CREATE TABLE "page_view_days" (
	"site_id" text NOT NULL,
	"day" text NOT NULL,
	"visitor" text NOT NULL,
	"known" smallint DEFAULT 0 NOT NULL,
	"views" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "page_view_days_site_id_day_visitor_pk" PRIMARY KEY("site_id","day","visitor")
);
--> statement-breakpoint
CREATE TABLE "page_visits" (
	"site_id" text NOT NULL,
	"email" text NOT NULL,
	"views" integer DEFAULT 0 NOT NULL,
	"first_at" bigint NOT NULL,
	"last_at" bigint NOT NULL,
	CONSTRAINT "page_visits_site_id_email_pk" PRIMARY KEY("site_id","email")
);
--> statement-breakpoint
CREATE TABLE "rate_limits" (
	"key" text PRIMARY KEY NOT NULL,
	"count" integer DEFAULT 0 NOT NULL,
	"reset_at" bigint NOT NULL
);
--> statement-breakpoint
CREATE TABLE "reader_codes" (
	"id" text PRIMARY KEY NOT NULL,
	"email" text NOT NULL,
	"code_hash" text NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"expires_at" bigint NOT NULL,
	"created_at" bigint NOT NULL
);
--> statement-breakpoint
CREATE TABLE "reader_opens" (
	"id" text PRIMARY KEY NOT NULL,
	"site_id" text NOT NULL,
	"reader" text NOT NULL,
	"at" bigint NOT NULL,
	"version" integer,
	"device" text NOT NULL,
	"browser" text,
	"platform" text
);
--> statement-breakpoint
CREATE TABLE "readers" (
	"email" text PRIMARY KEY NOT NULL,
	"name" text,
	"verified_at" bigint NOT NULL,
	"epoch" integer DEFAULT 1 NOT NULL
);
--> statement-breakpoint
CREATE TABLE "sessions" (
	"id" text PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL,
	"expires_at" bigint NOT NULL,
	"created_at" bigint NOT NULL
);
--> statement-breakpoint
CREATE TABLE "site_shares" (
	"id" text PRIMARY KEY NOT NULL,
	"site_id" text NOT NULL,
	"email" text NOT NULL,
	"role" text DEFAULT 'comment' NOT NULL,
	"invited_by" text,
	"created_at" bigint NOT NULL
);
--> statement-breakpoint
CREATE TABLE "sites" (
	"id" text PRIMARY KEY NOT NULL,
	"owner_id" text NOT NULL,
	"name" text NOT NULL,
	"description" text,
	"subdomain" text NOT NULL,
	"site_subdomain" text,
	"subdomain_change_allowed_at" bigint,
	"status" text DEFAULT 'active' NOT NULL,
	"access_level" text DEFAULT 'public' NOT NULL,
	"workspace_id" text,
	"folder_id" text,
	"kind" text DEFAULT 'website' NOT NULL,
	"source" text,
	"audience_role" text DEFAULT 'comment' NOT NULL,
	"header_enabled" smallint DEFAULT 1 NOT NULL,
	"comments_enabled" smallint DEFAULT 1 NOT NULL,
	"comment_visibility" text,
	"archived_at" bigint,
	"active_version" integer,
	"analytics_enabled" smallint DEFAULT 1 NOT NULL,
	"head_enabled" smallint DEFAULT 0 NOT NULL,
	"body_enabled" smallint DEFAULT 0 NOT NULL,
	"head_content" text DEFAULT '' NOT NULL,
	"body_content" text DEFAULT '' NOT NULL,
	"sandbox" smallint DEFAULT 0 NOT NULL,
	"viewer_epoch" integer DEFAULT 1 NOT NULL,
	"analytics_visitors" integer,
	"analytics_pageviews" integer,
	"analytics_sessions" integer,
	"analytics_avg_session_duration" text,
	"analytics_bounce_rate" text,
	"analytics_synced_at" bigint,
	"created_at" bigint NOT NULL,
	"updated_at" bigint NOT NULL
);
--> statement-breakpoint
CREATE TABLE "stars" (
	"user_id" text NOT NULL,
	"item_type" text NOT NULL,
	"item_id" text NOT NULL,
	"created_at" bigint NOT NULL,
	CONSTRAINT "stars_user_id_item_type_item_id_pk" PRIMARY KEY("user_id","item_type","item_id")
);
--> statement-breakpoint
CREATE TABLE "users" (
	"id" text PRIMARY KEY NOT NULL,
	"clerk_id" text NOT NULL,
	"email" text NOT NULL,
	"first_name" text,
	"last_name" text,
	"profile_image_url" text,
	"is_admin" smallint DEFAULT 0 NOT NULL,
	"current_workspace_id" text,
	"deleted" smallint DEFAULT 0 NOT NULL,
	"created_at" bigint NOT NULL,
	"updated_at" bigint NOT NULL
);
--> statement-breakpoint
CREATE TABLE "versions" (
	"id" text PRIMARY KEY NOT NULL,
	"site_id" text NOT NULL,
	"version" integer NOT NULL,
	"default_page" text,
	"draft_base" integer,
	"file_count" integer DEFAULT 0 NOT NULL,
	"total_size" bigint DEFAULT 0 NOT NULL,
	"created_by" text NOT NULL,
	"created_at" bigint NOT NULL
);
--> statement-breakpoint
CREATE TABLE "viewer_activity" (
	"id" text PRIMARY KEY NOT NULL,
	"email" text NOT NULL,
	"site_id" text NOT NULL,
	"verified_at" bigint NOT NULL
);
--> statement-breakpoint
CREATE TABLE "viewer_device_days" (
	"site_id" text NOT NULL,
	"day" text NOT NULL,
	"device" text NOT NULL,
	"views" integer NOT NULL,
	CONSTRAINT "viewer_device_days_site_id_day_device_pk" PRIMARY KEY("site_id","day","device")
);
--> statement-breakpoint
CREATE TABLE "workspace_members" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"user_id" text,
	"email" text NOT NULL,
	"role" text DEFAULT 'member' NOT NULL,
	"status" text DEFAULT 'invited' NOT NULL,
	"invited_by" text,
	"joined_at" bigint,
	"created_at" bigint NOT NULL
);
--> statement-breakpoint
CREATE TABLE "workspaces" (
	"id" text PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"owner_id" text NOT NULL,
	"workspace_subdomain" text,
	"subdomain_change_allowed_at" bigint,
	"personal" smallint DEFAULT 0 NOT NULL,
	"domain" text,
	"domain_token" text,
	"domain_verified_at" bigint,
	"allow_join" smallint DEFAULT 0 NOT NULL,
	"domain_sharing" smallint DEFAULT 1 NOT NULL,
	"client_access" smallint DEFAULT 1 NOT NULL,
	"detailed_analytics" smallint DEFAULT 0 NOT NULL,
	"analytics_enabled" smallint DEFAULT 1 NOT NULL,
	"comments_enabled" smallint DEFAULT 1 NOT NULL,
	"comment_visibility" text DEFAULT 'all' NOT NULL,
	"header_show_name" smallint DEFAULT 1 NOT NULL,
	"header_label" text,
	"header_notice" text,
	"header_logo" text,
	"header_background" text,
	"header_text" text,
	"header_accent" text,
	"created_at" bigint NOT NULL,
	"updated_at" bigint NOT NULL
);
--> statement-breakpoint
ALTER TABLE "activity" ADD CONSTRAINT "activity_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "analytics_weekly" ADD CONSTRAINT "analytics_weekly_site_id_sites_id_fk" FOREIGN KEY ("site_id") REFERENCES "public"."sites"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "api_keys" ADD CONSTRAINT "api_keys_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "api_keys" ADD CONSTRAINT "api_keys_app_row_id_apps_id_fk" FOREIGN KEY ("app_row_id") REFERENCES "public"."apps"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "comments" ADD CONSTRAINT "comments_site_id_sites_id_fk" FOREIGN KEY ("site_id") REFERENCES "public"."sites"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "connect_codes" ADD CONSTRAINT "connect_codes_app_row_id_apps_id_fk" FOREIGN KEY ("app_row_id") REFERENCES "public"."apps"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "connect_codes" ADD CONSTRAINT "connect_codes_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "device_sessions" ADD CONSTRAINT "device_sessions_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "domains" ADD CONSTRAINT "domains_site_id_sites_id_fk" FOREIGN KEY ("site_id") REFERENCES "public"."sites"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "domains" ADD CONSTRAINT "domains_requested_by_users_id_fk" FOREIGN KEY ("requested_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "domains" ADD CONSTRAINT "domains_approved_by_users_id_fk" FOREIGN KEY ("approved_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "files" ADD CONSTRAINT "files_version_id_versions_id_fk" FOREIGN KEY ("version_id") REFERENCES "public"."versions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "folder_members" ADD CONSTRAINT "folder_members_folder_id_folders_id_fk" FOREIGN KEY ("folder_id") REFERENCES "public"."folders"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "folder_members" ADD CONSTRAINT "folder_members_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "folders" ADD CONSTRAINT "folders_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "folders" ADD CONSTRAINT "folders_owner_id_users_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "frame_tickets" ADD CONSTRAINT "frame_tickets_site_id_sites_id_fk" FOREIGN KEY ("site_id") REFERENCES "public"."sites"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "gate_codes" ADD CONSTRAINT "gate_codes_site_id_sites_id_fk" FOREIGN KEY ("site_id") REFERENCES "public"."sites"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "idempotency_keys" ADD CONSTRAINT "idempotency_keys_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invite_messages" ADD CONSTRAINT "invite_messages_share_id_site_shares_id_fk" FOREIGN KEY ("share_id") REFERENCES "public"."site_shares"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "observations" ADD CONSTRAINT "observations_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "observations" ADD CONSTRAINT "observations_site_id_sites_id_fk" FOREIGN KEY ("site_id") REFERENCES "public"."sites"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "page_invites" ADD CONSTRAINT "page_invites_share_id_site_shares_id_fk" FOREIGN KEY ("share_id") REFERENCES "public"."site_shares"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "page_view_days" ADD CONSTRAINT "page_view_days_site_id_sites_id_fk" FOREIGN KEY ("site_id") REFERENCES "public"."sites"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "page_visits" ADD CONSTRAINT "page_visits_site_id_sites_id_fk" FOREIGN KEY ("site_id") REFERENCES "public"."sites"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reader_opens" ADD CONSTRAINT "reader_opens_site_id_sites_id_fk" FOREIGN KEY ("site_id") REFERENCES "public"."sites"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sessions" ADD CONSTRAINT "sessions_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "site_shares" ADD CONSTRAINT "site_shares_site_id_sites_id_fk" FOREIGN KEY ("site_id") REFERENCES "public"."sites"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sites" ADD CONSTRAINT "sites_owner_id_users_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stars" ADD CONSTRAINT "stars_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "versions" ADD CONSTRAINT "versions_site_id_sites_id_fk" FOREIGN KEY ("site_id") REFERENCES "public"."sites"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "viewer_activity" ADD CONSTRAINT "viewer_activity_site_id_sites_id_fk" FOREIGN KEY ("site_id") REFERENCES "public"."sites"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "viewer_device_days" ADD CONSTRAINT "viewer_device_days_site_id_sites_id_fk" FOREIGN KEY ("site_id") REFERENCES "public"."sites"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_members" ADD CONSTRAINT "workspace_members_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_members" ADD CONSTRAINT "workspace_members_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspaces" ADD CONSTRAINT "workspaces_owner_id_users_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "activity_ws_created_idx" ON "activity" USING btree ("workspace_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "analytics_weekly_site_week_idx" ON "analytics_weekly" USING btree ("site_id","week_start");--> statement-breakpoint
CREATE UNIQUE INDEX "api_keys_hash_idx" ON "api_keys" USING btree ("key_hash");--> statement-breakpoint
CREATE INDEX "api_keys_user_idx" ON "api_keys" USING btree ("user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "apps_app_id_idx" ON "apps" USING btree ("app_id");--> statement-breakpoint
CREATE INDEX "comments_site_idx" ON "comments" USING btree ("site_id");--> statement-breakpoint
CREATE INDEX "comments_parent_idx" ON "comments" USING btree ("parent_id");--> statement-breakpoint
CREATE INDEX "comments_author_idx" ON "comments" USING btree ("author_email");--> statement-breakpoint
CREATE INDEX "comments_reader_history" ON "comments" USING btree ("site_id",lower("author_email"),"created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "connect_codes_hash_idx" ON "connect_codes" USING btree ("code_hash");--> statement-breakpoint
CREATE UNIQUE INDEX "device_code_idx" ON "device_sessions" USING btree ("device_code_hash");--> statement-breakpoint
CREATE UNIQUE INDEX "device_user_code_idx" ON "device_sessions" USING btree ("user_code");--> statement-breakpoint
CREATE UNIQUE INDEX "domains_hostname_idx" ON "domains" USING btree ("hostname");--> statement-breakpoint
CREATE INDEX "domains_site_idx" ON "domains" USING btree ("site_id");--> statement-breakpoint
CREATE UNIQUE INDEX "files_version_path_idx" ON "files" USING btree ("version_id","path");--> statement-breakpoint
CREATE UNIQUE INDEX "folder_members_folder_user_idx" ON "folder_members" USING btree ("folder_id","user_id");--> statement-breakpoint
CREATE INDEX "folder_members_user_idx" ON "folder_members" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "folders_workspace_idx" ON "folders" USING btree ("workspace_id");--> statement-breakpoint
CREATE INDEX "folders_parent_idx" ON "folders" USING btree ("parent_id");--> statement-breakpoint
CREATE UNIQUE INDEX "folders_personal_idx" ON "folders" USING btree ("workspace_id","owner_id") WHERE "folders"."personal" = 1 AND "folders"."kind" = 'drive';--> statement-breakpoint
CREATE INDEX "frame_expiry" ON "frame_tickets" USING btree ("expires_at");--> statement-breakpoint
CREATE INDEX "gate_codes_site_email_idx" ON "gate_codes" USING btree ("site_id","email");--> statement-breakpoint
CREATE INDEX "idempotency_keys_created_idx" ON "idempotency_keys" USING btree ("created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "invite_messages_pixel" ON "invite_messages" USING btree ("pixel_hash");--> statement-breakpoint
CREATE INDEX "invite_messages_share" ON "invite_messages" USING btree ("share_id","created");--> statement-breakpoint
CREATE INDEX "invite_messages_age" ON "invite_messages" USING btree ("created");--> statement-breakpoint
CREATE INDEX "obs_time" ON "observations" USING btree ("at");--> statement-breakpoint
CREATE INDEX "obs_ws" ON "observations" USING btree ("workspace_id","at");--> statement-breakpoint
CREATE INDEX "obs_site" ON "observations" USING btree ("site_id","at");--> statement-breakpoint
CREATE INDEX "obs_reader" ON "observations" USING btree ("workspace_id","reader","at");--> statement-breakpoint
CREATE INDEX "obs_parent" ON "observations" USING btree ("view_id","kind","at");--> statement-breakpoint
CREATE INDEX "obs_challenge" ON "observations" USING btree ("challenge");--> statement-breakpoint
CREATE UNIQUE INDEX "page_invites_token_idx" ON "page_invites" USING btree ("token_hash");--> statement-breakpoint
CREATE UNIQUE INDEX "page_invites_session_idx" ON "page_invites" USING btree ("session_hash");--> statement-breakpoint
CREATE INDEX "page_view_days_day_idx" ON "page_view_days" USING btree ("day");--> statement-breakpoint
CREATE INDEX "page_visits_email_idx" ON "page_visits" USING btree ("email");--> statement-breakpoint
CREATE INDEX "reader_codes_email_idx" ON "reader_codes" USING btree ("email");--> statement-breakpoint
CREATE INDEX "reader_opens_history" ON "reader_opens" USING btree ("site_id","reader","at");--> statement-breakpoint
CREATE INDEX "reader_opens_age" ON "reader_opens" USING btree ("at");--> statement-breakpoint
CREATE INDEX "sessions_user_idx" ON "sessions" USING btree ("user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "site_shares_site_email_idx" ON "site_shares" USING btree ("site_id","email");--> statement-breakpoint
CREATE INDEX "site_shares_email_idx" ON "site_shares" USING btree ("email");--> statement-breakpoint
CREATE UNIQUE INDEX "sites_workspace_label_idx" ON "sites" USING btree ("workspace_id","site_subdomain");--> statement-breakpoint
CREATE UNIQUE INDEX "sites_subdomain_idx" ON "sites" USING btree ("subdomain");--> statement-breakpoint
CREATE INDEX "sites_owner_idx" ON "sites" USING btree ("owner_id");--> statement-breakpoint
CREATE INDEX "sites_workspace_idx" ON "sites" USING btree ("workspace_id");--> statement-breakpoint
CREATE INDEX "sites_folder_idx" ON "sites" USING btree ("folder_id");--> statement-breakpoint
CREATE UNIQUE INDEX "users_clerk_id_idx" ON "users" USING btree ("clerk_id");--> statement-breakpoint
CREATE INDEX "users_email_idx" ON "users" USING btree ("email");--> statement-breakpoint
CREATE UNIQUE INDEX "versions_site_version_idx" ON "versions" USING btree ("site_id","version");--> statement-breakpoint
CREATE INDEX "viewer_activity_site_idx" ON "viewer_activity" USING btree ("site_id");--> statement-breakpoint
CREATE INDEX "viewer_activity_email_idx" ON "viewer_activity" USING btree ("email");--> statement-breakpoint
CREATE INDEX "viewer_devices_day" ON "viewer_device_days" USING btree ("day");--> statement-breakpoint
CREATE UNIQUE INDEX "workspace_members_ws_email_idx" ON "workspace_members" USING btree ("workspace_id","email");--> statement-breakpoint
CREATE INDEX "workspace_members_user_idx" ON "workspace_members" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "workspace_members_email_idx" ON "workspace_members" USING btree ("email");--> statement-breakpoint
CREATE UNIQUE INDEX "workspaces_label_idx" ON "workspaces" USING btree ("workspace_subdomain");--> statement-breakpoint
CREATE INDEX "workspaces_owner_idx" ON "workspaces" USING btree ("owner_id");--> statement-breakpoint
CREATE INDEX "workspaces_domain_idx" ON "workspaces" USING btree ("domain");