import {
  bigint,
  index,
  integer,
  pgTable,
  primaryKey,
  text,
  uniqueIndex,
} from "drizzle-orm/pg-core";

import { sites } from "./sites.ts";
import { siteShares } from "./versions.ts";
import { workspaces } from "./workspaces.ts";
/** First-party observations. A fresh email challenge is one row, updated only on successful verification. */
export const observations = pgTable(
  "observations",
  {
    id: text("id").primaryKey(),
    workspaceId: text("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    siteId: text("site_id")
      .notNull()
      .references(() => sites.id, { onDelete: "cascade" }),
    version: integer("version"),
    kind: text("kind", { enum: ["view", "click", "auth"] }).notNull(),
    at: bigint("at", { mode: "number" }).notNull(),
    verified: bigint("verified", { mode: "number" }),
    challenge: text("challenge"),
    viewId: text("view_id"),
    session: text("session"),
    browserId: text("browser_id"),
    fileId: text("file_id"),
    reader: text("reader"),
    known: integer("known").notNull().default(0),
    target: text("target"),
    device: text("device"),
    browser: text("browser"),
    platform: text("platform"),
    country: text("country"),
    region: text("region"),
    city: text("city"),
    language: text("language"),
    viewport: text("viewport"),
    source: text("source"),
  },
  (t) => [
    index("obs_time").on(t.at),
    index("obs_ws").on(t.workspaceId, t.at),
    index("obs_site").on(t.siteId, t.at),
    index("obs_reader").on(t.workspaceId, t.reader, t.at),
    index("obs_parent").on(t.viewId, t.kind, t.at),
    index("obs_challenge").on(t.challenge),
  ],
);

/** Coarse daily totals. No reader or browser identifier. */
export const viewerDeviceDays = pgTable(
  "viewer_device_days",
  {
    siteId: text("site_id")
      .notNull()
      .references(() => sites.id, { onDelete: "cascade" }),
    day: text("day").notNull(),
    device: text("device").notNull(),
    views: integer("views").notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.siteId, t.day, t.device] }),
    index("viewer_devices_day").on(t.day),
  ],
);

/** Separate from measured HTML views. Only known readers, short retention. */
export const readerOpens = pgTable(
  "reader_opens",
  {
    id: text("id").primaryKey(),
    siteId: text("site_id")
      .notNull()
      .references(() => sites.id, { onDelete: "cascade" }),
    reader: text("reader").notNull(),
    at: bigint("at", { mode: "number" }).notNull(),
    version: integer("version"),
    device: text("device").notNull(),
    browser: text("browser"),
    platform: text("platform"),
  },
  (t) => [
    index("reader_opens_history").on(t.siteId, t.reader, t.at),
    index("reader_opens_age").on(t.at),
  ],
);

/** One record per message. Neither the image secret nor the login secret is stored. */
export const inviteMessages = pgTable(
  "invite_messages",
  {
    id: text("id").primaryKey(),
    shareId: text("share_id")
      .notNull()
      .references(() => siteShares.id, { onDelete: "cascade" }),
    created: bigint("created", { mode: "number" }).notNull(),
    sentAt: bigint("sent_at", { mode: "number" }),
    pixelHash: text("pixel_hash"),
    openedAt: bigint("opened_at", { mode: "number" }),
    linkedAt: bigint("linked_at", { mode: "number" }),
    device: text("device"),
  },
  (t) => [
    uniqueIndex("invite_messages_pixel").on(t.pixelHash),
    index("invite_messages_share").on(t.shareId, t.created),
    index("invite_messages_age").on(t.created),
  ],
);
