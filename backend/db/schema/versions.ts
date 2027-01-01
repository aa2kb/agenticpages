import { bigint, index, integer, pgTable, text, uniqueIndex } from "drizzle-orm/pg-core";

import { now, epoch } from "./columns.ts";
import { createdAt } from "./created-at.ts";
import { sites } from "./sites.ts";

export const versions = pgTable(
  "versions",
  {
    id: text("id").primaryKey(),
    siteId: text("site_id")
      .notNull()
      .references(() => sites.id, { onDelete: "cascade" }),
    version: integer("version").notNull(),
    defaultPage: text("default_page"),
    draftBase: integer("draft_base"),
    fileCount: integer("file_count").notNull().default(0),
    totalSize: bigint("total_size", { mode: "number" }).notNull().default(0),
    createdBy: text("created_by").notNull(),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("versions_site_version_idx").on(t.siteId, t.version)],
);

/** One row per file per version. Bytes live in R2 at `s/{siteId}/{sha256}` and are shared between versions. */
export const files = pgTable(
  "files",
  {
    id: text("id").primaryKey(),
    versionId: text("version_id")
      .notNull()
      .references(() => versions.id, { onDelete: "cascade" }),
    path: text("path").notNull(),
    hash: text("hash").notNull(),
    size: bigint("size", { mode: "number" }).notNull(),
    contentType: text("content_type").notNull(),
    modifiedAt: epoch("modified_at"),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("files_version_path_idx").on(t.versionId, t.path)],
);

export const siteShares = pgTable(
  "site_shares",
  {
    id: text("id").primaryKey(),
    siteId: text("site_id")
      .notNull()
      .references(() => sites.id, { onDelete: "cascade" }),
    email: text("email").notNull(),
    role: text("role", { enum: ["view", "comment"] })
      .notNull()
      .default("comment"),
    invitedBy: text("invited_by"),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("site_shares_site_email_idx").on(t.siteId, t.email),
    index("site_shares_email_idx").on(t.email),
  ],
);

/** One current invitation per share. Email links and browser sessions use different random secrets. */
export const pageInvites = pgTable(
  "page_invites",
  {
    shareId: text("share_id")
      .primaryKey()
      .references(() => siteShares.id, { onDelete: "cascade" }),
    tokenHash: text("token_hash").notNull(),
    createdAt: createdAt(),
    expiresAt: epoch("expires_at").notNull(),
    usedAt: epoch("used_at"),
    sessionHash: text("session_hash"),
    sessionExpiresAt: epoch("session_expires_at"),
    readerEpoch: integer("reader_epoch"),
  },
  (t) => [
    uniqueIndex("page_invites_token_idx").on(t.tokenHash),
    uniqueIndex("page_invites_session_idx").on(t.sessionHash),
  ],
);

export const viewerActivity = pgTable(
  "viewer_activity",
  {
    id: text("id").primaryKey(),
    email: text("email").notNull(),
    siteId: text("site_id")
      .notNull()
      .references(() => sites.id, { onDelete: "cascade" }),
    verifiedAt: epoch("verified_at").notNull().$defaultFn(now),
  },
  (t) => [
    index("viewer_activity_site_idx").on(t.siteId),
    index("viewer_activity_email_idx").on(t.email),
  ],
);

/** Email codes for the viewer gate: single use, 10 minutes, 5 attempts. */
export const gateCodes = pgTable(
  "gate_codes",
  {
    id: text("id").primaryKey(),
    siteId: text("site_id")
      .notNull()
      .references(() => sites.id, { onDelete: "cascade" }),
    email: text("email").notNull(),
    codeHash: text("code_hash").notNull(),
    attempts: integer("attempts").notNull().default(0),
    expiresAt: epoch("expires_at").notNull(),
    createdAt: createdAt(),
  },
  (t) => [index("gate_codes_site_email_idx").on(t.siteId, t.email)],
);
