import { sql } from "drizzle-orm";
import { index, pgTable, text, uniqueIndex } from "drizzle-orm/pg-core";

import { flag, epoch } from "./columns.ts";
import { createdAt } from "./created-at.ts";
import { users } from "./identity.ts";
import { updatedAt } from "./updated-at.ts";
// ---------------------------------------------------------------- team workspaces (docs/features/team-workspaces.md)

/** A team (or one person's own space). Every page lives in one workspace. */
export const workspaces = pgTable(
  "workspaces",
  {
    id: text("id").primaryKey(),
    name: text("name").notNull(),
    ownerId: text("owner_id")
      .notNull()
      .references(() => users.id),
    /** Address namespace, independent of email domain ownership. */
    workspaceSubdomain: text("workspace_subdomain"),
    subdomainChangeAllowedAt: epoch("subdomain_change_allowed_at"),
    personal: flag("personal")
      .notNull()
      .default(sql`0`),
    /** Work domain (`example.com`); verified by a DNS TXT record. */
    domain: text("domain"),
    domainToken: text("domain_token"),
    domainVerifiedAt: epoch("domain_verified_at"),
    /** People with a verified @domain email may join without an invitation. */
    allowJoin: flag("allow_join")
      .notNull()
      .default(sql`0`),
    /** Pages may be shared with anyone who has an @domain email. */
    domainSharing: flag("domain_sharing")
      .notNull()
      .default(sql`1`),
    /** People outside the workspace (clients) may be invited, and pages may be public or email-gated. */
    clientAccess: flag("client_access")
      .notNull()
      .default(sql`1`),
    detailedAnalytics: flag("detailed_analytics")
      .notNull()
      .default(sql`0`),
    analyticsEnabled: flag("analytics_enabled")
      .notNull()
      .default(sql`1`),
    commentsEnabled: flag("comments_enabled")
      .notNull()
      .default(sql`1`),
    commentVisibility: text("comment_visibility", { enum: ["all", "own"] })
      .notNull()
      .default("all"),
    headerShowName: flag("header_show_name")
      .notNull()
      .default(sql`1`),
    headerLabel: text("header_label"),
    headerNotice: text("header_notice"),
    headerLogo: text("header_logo"),
    headerBackground: text("header_background"),
    headerText: text("header_text"),
    headerAccent: text("header_accent"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex("workspaces_label_idx").on(t.workspaceSubdomain),
    index("workspaces_owner_idx").on(t.ownerId),
    index("workspaces_domain_idx").on(t.domain),
  ],
);

/** Members and invitations. `userId` is set once the person signs in; until then the row is an invitation. */
export const workspaceMembers = pgTable(
  "workspace_members",
  {
    id: text("id").primaryKey(),
    workspaceId: text("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    userId: text("user_id").references(() => users.id, { onDelete: "cascade" }),
    email: text("email").notNull(),
    role: text("role", { enum: ["owner", "admin", "member"] })
      .notNull()
      .default("member"),
    status: text("status", { enum: ["invited", "active"] })
      .notNull()
      .default("invited"),
    invitedBy: text("invited_by"),
    joinedAt: epoch("joined_at"),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("workspace_members_ws_email_idx").on(t.workspaceId, t.email),
    index("workspace_members_user_idx").on(t.userId),
    index("workspace_members_email_idx").on(t.email),
  ],
);

/** Drives can hold one level of folders. Personal folders inherit the drive owner's control and workspace administrators' read access. */
export const folders = pgTable(
  "folders",
  {
    id: text("id").primaryKey(),
    workspaceId: text("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    parentId: text("parent_id"),
    name: text("name").notNull(),
    kind: text("kind", { enum: ["folder", "drive"] })
      .notNull()
      .default("folder"),
    personal: flag("personal")
      .notNull()
      .default(sql`0`),
    ownerId: text("owner_id")
      .notNull()
      .references(() => users.id),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index("folders_workspace_idx").on(t.workspaceId),
    index("folders_parent_idx").on(t.parentId),
    uniqueIndex("folders_personal_idx")
      .on(t.workspaceId, t.ownerId)
      .where(sql`${t.personal} = 1 AND ${t.kind} = 'drive'`),
  ],
);
