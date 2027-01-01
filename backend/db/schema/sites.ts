import { sql } from "drizzle-orm";
import { index, integer, jsonb, pgTable, text, uniqueIndex } from "drizzle-orm/pg-core";

import { flag, epoch } from "./columns.ts";
import { createdAt } from "./created-at.ts";
import { users } from "./identity.ts";
import { updatedAt } from "./updated-at.ts";

export const sites = pgTable(
  "sites",
  {
    id: text("id").primaryKey(),
    ownerId: text("owner_id")
      .notNull()
      .references(() => users.id),
    name: text("name").notNull(),
    description: text("description"),
    /** The host label: `<subdomain>.agenticpages.dev`. Unique, also after a soft delete. */
    subdomain: text("subdomain").notNull(),
    /** Editable label in the workspace. The original flat address remains stable. */
    siteSubdomain: text("site_subdomain"),
    subdomainChangeAllowedAt: epoch("subdomain_change_allowed_at"),
    status: text("status", { enum: ["active", "deleted"] })
      .notNull()
      .default("active"),
    /**
     * Who can open the page (docs/features/team-workspaces.md): public (anyone), gated (any verified email),
     * private (invited people and folder members), workspace (every member), domain (any verified @domain email).
     */
    accessLevel: text("access_level", {
      enum: ["public", "gated", "private", "workspace", "domain"],
    })
      .notNull()
      .default("public"),
    workspaceId: text("workspace_id"),
    folderId: text("folder_id"),
    kind: text("kind", { enum: ["page", "presentation", "website", "app"] })
      .notNull()
      .default("website"),
    /** Where it was made: claude, chatgpt, html, cli or other (free text, short). */
    source: text("source"),
    /** What the general audience (scope other than private) may do: view or comment. */
    audienceRole: text("audience_role", { enum: ["view", "comment"] })
      .notNull()
      .default("comment"),
    headerEnabled: flag("header_enabled")
      .notNull()
      .default(sql`1`),
    commentsEnabled: flag("comments_enabled")
      .notNull()
      .default(sql`1`),
    /** Null follows the workspace setting. */
    commentVisibility: text("comment_visibility", { enum: ["all", "own"] }),
    archivedAt: epoch("archived_at"),
    activeVersion: integer("active_version"),
    analyticsEnabled: flag("analytics_enabled")
      .notNull()
      .default(sql`1`),
    headEnabled: flag("head_enabled")
      .notNull()
      .default(sql`0`),
    bodyEnabled: flag("body_enabled")
      .notNull()
      .default(sql`0`),
    headContent: text("head_content").notNull().default(""),
    bodyContent: text("body_content").notNull().default(""),
    /** Sandboxed CSP for risky content (docs/decisions/user-content-domain.md). */
    sandbox: flag("sandbox")
      .notNull()
      .default(sql`0`),
    /** Bumped to sign every viewer out of this site. */
    viewerEpoch: integer("viewer_epoch").notNull().default(1),
    analyticsVisitors: integer("analytics_visitors"),
    analyticsPageviews: integer("analytics_pageviews"),
    analyticsSessions: integer("analytics_sessions"),
    analyticsAvgSessionDuration: text("analytics_avg_session_duration"),
    analyticsBounceRate: text("analytics_bounce_rate"),
    analyticsSyncedAt: epoch("analytics_synced_at"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex("sites_workspace_label_idx").on(t.workspaceId, t.siteSubdomain),
    uniqueIndex("sites_subdomain_idx").on(t.subdomain),
    index("sites_owner_idx").on(t.ownerId),
    index("sites_workspace_idx").on(t.workspaceId),
    index("sites_folder_idx").on(t.folderId),
  ],
);

/** One-use iframe bootstrap. Only the hash is stored. */
export const frameTickets = pgTable(
  "frame_tickets",
  {
    digest: text("digest").primaryKey(),
    siteId: text("site_id")
      .notNull()
      .references(() => sites.id, { onDelete: "cascade" }),
    epoch: integer("epoch").notNull(),
    parent: text("parent").notNull(),
    email: text("email"),
    credential: jsonb("credential").$type<
      | { session: string }
      | {
          readerEpoch: number;
          expires: number;
          challenge?: string | undefined;
          inviteSession?: string | undefined;
        }
      | { apiKey: string }
    >(),
    target: text("target").notNull(),
    expiresAt: epoch("expires_at").notNull(),
  },
  (t) => [index("frame_expiry").on(t.expiresAt)],
);
