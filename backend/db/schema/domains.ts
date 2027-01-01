import { sql } from "drizzle-orm";
import {
  index,
  integer,
  pgTable,
  primaryKey,
  serial,
  text,
  uniqueIndex,
} from "drizzle-orm/pg-core";

import { now, flag, epoch } from "./columns.ts";
import { createdAt } from "./created-at.ts";
import { users } from "./identity.ts";
import { sites } from "./sites.ts";
import { updatedAt } from "./updated-at.ts";

export const domains = pgTable(
  "domains",
  {
    id: text("id").primaryKey(),
    siteId: text("site_id")
      .notNull()
      .references(() => sites.id, { onDelete: "cascade" }),
    /** Label part (`myapp`) and parent (`agenticpages.dev` or `example.com`). The full host is `hostname`. */
    subdomain: text("subdomain").notNull(),
    domain: text("domain").notNull(),
    hostname: text("hostname").notNull(),
    type: text("type", { enum: ["organization", "custom"] })
      .notNull()
      .default("organization"),
    dnsStatus: text("dns_status", {
      enum: ["active", "pending", "pending_dns", "pending_cert", "failed"],
    })
      .notNull()
      .default("active"),
    approvalStatus: text("approval_status", { enum: ["pending_approval", "approved", "rejected"] })
      .notNull()
      .default("approved"),
    requestedBy: text("requested_by").references(() => users.id),
    approvedBy: text("approved_by").references(() => users.id),
    approvedAt: epoch("approved_at"),
    deletedByUser: flag("deleted_by_user")
      .notNull()
      .default(sql`0`),
    cfHostnameId: text("cf_hostname_id"),
    sslStatus: text("ssl_status"),
    verificationErrors: text("verification_errors"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex("domains_hostname_idx").on(t.hostname),
    index("domains_site_idx").on(t.siteId),
  ],
);

export const analyticsWeekly = pgTable(
  "analytics_weekly",
  {
    id: serial("id").primaryKey(),
    siteId: text("site_id")
      .notNull()
      .references(() => sites.id, { onDelete: "cascade" }),
    weekStart: text("week_start").notNull(),
    visitors: integer("visitors").notNull().default(0),
    pageviews: integer("pageviews").notNull().default(0),
    sessions: integer("sessions").notNull().default(0),
    avgSessionDuration: text("avg_session_duration").notNull().default("0"),
    bounceRate: text("bounce_rate").notNull().default("0"),
    syncedAt: epoch("synced_at").notNull().$defaultFn(now),
  },
  (t) => [uniqueIndex("analytics_weekly_site_week_idx").on(t.siteId, t.weekStart)],
);

/** Emails sent per month, so the monthly cap keeps us inside the free allowance. */
export const emailQuota = pgTable("email_quota", {
  month: text("month").primaryKey(), // YYYY-MM
  sent: integer("sent").notNull().default(0),
});

/** Fixed-window counters for rate limits (gate codes, sign-in exchange). */
export const rateLimits = pgTable("rate_limits", {
  key: text("key").primaryKey(),
  count: integer("count").notNull().default(0),
  resetAt: epoch("reset_at").notNull(),
});

/**
 * `Idempotency-Key` records (docs/features/api-conventions.md): the first response to a create, replayed for the
 * same key and body within 24 hours. `status` is null while the first request runs. The stored body is encrypted.
 */
export const idempotencyKeys = pgTable(
  "idempotency_keys",
  {
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    key: text("key").notNull(),
    method: text("method").notNull(),
    path: text("path").notNull(),
    /** SHA-256 of method, path and body: a different request with the same key is refused. */
    requestHash: text("request_hash").notNull(),
    status: integer("status"),
    contentType: text("content_type"),
    responseCipher: text("response_cipher"),
    createdAt: createdAt(),
  },
  (t) => [
    primaryKey({ columns: [t.userId, t.key] }),
    index("idempotency_keys_created_idx").on(t.createdAt),
  ],
);
