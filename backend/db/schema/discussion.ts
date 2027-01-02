import { sql } from "drizzle-orm";
import { index, integer, pgTable, primaryKey, text, uniqueIndex } from "drizzle-orm/pg-core";

import { now, flag, epoch } from "./columns.ts";
import { createdAt } from "./created-at.ts";
import { users } from "./identity.ts";
import { sites } from "./sites.ts";
import { workspaces, folders } from "./workspaces.ts";
// The PostgreSQL migration provisions personal drives on membership and protects them against edits.
/** People a folder or drive is shared with. The folder's owner is not listed here. */
export const folderMembers = pgTable(
  "folder_members",
  {
    id: text("id").primaryKey(),
    folderId: text("folder_id")
      .notNull()
      .references(() => folders.id, { onDelete: "cascade" }),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    role: text("role", { enum: ["editor", "viewer"] })
      .notNull()
      .default("viewer"),
    addedBy: text("added_by"),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("folder_members_folder_user_idx").on(t.folderId, t.userId),
    index("folder_members_user_idx").on(t.userId),
  ],
);

export const stars = pgTable(
  "stars",
  {
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    itemType: text("item_type", { enum: ["page", "folder"] }).notNull(),
    itemId: text("item_id").notNull(),
    createdAt: createdAt(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.itemType, t.itemId] })],
);

/** Comments and replies (a reply has `parentId`). Pins are optional: page path plus x (% of width) and y (px). */
export const comments = pgTable(
  "comments",
  {
    id: text("id").primaryKey(),
    siteId: text("site_id")
      .notNull()
      .references(() => sites.id, { onDelete: "cascade" }),
    parentId: text("parent_id"),
    authorUserId: text("author_user_id"),
    authorEmail: text("author_email").notNull(),
    authorName: text("author_name"),
    body: text("body").notNull(),
    path: text("path"),
    pinX: integer("pin_x"),
    pinY: integer("pin_y"),
    /** The live page version when it was written. Null for comments from before this was kept. */
    version: integer("version"),
    /** Only people who can edit the page see it. */
    internal: flag("internal")
      .notNull()
      .default(sql`0`),
    resolvedAt: epoch("resolved_at"),
    resolvedBy: text("resolved_by"),
    deletedAt: epoch("deleted_at"),
    /** Set when the author edits the text. */
    updatedAt: epoch("updated_at"),
    createdAt: createdAt(),
  },
  (t) => [
    index("comments_site_idx").on(t.siteId),
    index("comments_parent_idx").on(t.parentId),
    index("comments_author_idx").on(t.authorEmail),
    index("comments_reader_history").on(t.siteId, sql`lower(${t.authorEmail})`, t.createdAt),
  ],
);

/** People outside a workspace who verified an email to read or comment (one row per email, platform wide). */
export const readers = pgTable("readers", {
  email: text("email").primaryKey(),
  name: text("name"),
  verifiedAt: epoch("verified_at").notNull().$defaultFn(now),
  /** Bumped to sign the reader out everywhere. */
  epoch: integer("epoch").notNull().default(1),
});

/** Email codes for reader sign-in on the app host: single use, 10 minutes, 5 attempts. */
export const readerCodes = pgTable(
  "reader_codes",
  {
    id: text("id").primaryKey(),
    email: text("email").notNull(),
    codeHash: text("code_hash").notNull(),
    attempts: integer("attempts").notNull().default(0),
    expiresAt: epoch("expires_at").notNull(),
    createdAt: createdAt(),
  },
  (t) => [index("reader_codes_email_idx").on(t.email)],
);

/** Views by known people (members and verified readers): one row per page and email. */
export const pageVisits = pgTable(
  "page_visits",
  {
    siteId: text("site_id")
      .notNull()
      .references(() => sites.id, { onDelete: "cascade" }),
    email: text("email").notNull(),
    views: integer("views").notNull().default(0),
    firstAt: epoch("first_at").notNull().$defaultFn(now),
    lastAt: epoch("last_at").notNull().$defaultFn(now),
  },
  (t) => [primaryKey({ columns: [t.siteId, t.email] }), index("page_visits_email_idx").on(t.email)],
);

/** Daily page views in the viewer. `visitor` is an email or a daily hash for anonymous readers. */
export const pageViewDays = pgTable(
  "page_view_days",
  {
    siteId: text("site_id")
      .notNull()
      .references(() => sites.id, { onDelete: "cascade" }),
    day: text("day").notNull(),
    visitor: text("visitor").notNull(),
    known: flag("known")
      .notNull()
      .default(sql`0`),
    views: integer("views").notNull().default(0),
  },
  (t) => [
    primaryKey({ columns: [t.siteId, t.day, t.visitor] }),
    index("page_view_days_day_idx").on(t.day),
  ],
);

/** Workspace activity feed: publishing, sharing and team changes. */
export const activity = pgTable(
  "activity",
  {
    id: text("id").primaryKey(),
    workspaceId: text("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    actorEmail: text("actor_email").notNull(),
    action: text("action").notNull(),
    targetType: text("target_type"),
    targetId: text("target_id"),
    targetName: text("target_name"),
    createdAt: createdAt(),
  },
  (t) => [index("activity_ws_created_idx").on(t.workspaceId, t.createdAt)],
);
