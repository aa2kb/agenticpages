import { sql } from "drizzle-orm";
import { index, pgTable, text, uniqueIndex } from "drizzle-orm/pg-core";

import { flag, epoch } from "./columns.ts";
import { createdAt } from "./created-at.ts";
import { updatedAt } from "./updated-at.ts";

export const users = pgTable(
  "users",
  {
    id: text("id").primaryKey(),
    clerkId: text("clerk_id").notNull(),
    email: text("email").notNull(),
    firstName: text("first_name"),
    lastName: text("last_name"),
    profileImageUrl: text("profile_image_url"),
    isAdmin: flag("is_admin")
      .notNull()
      .default(sql`0`),
    /** The workspace the console and CLI use when none is named (`current`). */
    currentWorkspaceId: text("current_workspace_id"),
    // Transitional shadow for Workers built before timestamped deletion.
    legacyDeleted: flag("deleted")
      .notNull()
      .default(sql`0`),
    deletedAt: epoch("deleted_at"),
    clerkUpdatedAt: epoch("clerk_updated_at"),
    banned: flag("banned")
      .notNull()
      .default(sql`0`),
    locked: flag("locked")
      .notNull()
      .default(sql`0`),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex("users_clerk_id_idx").on(t.clerkId),
    index("users_email_idx").on(t.email),
    uniqueIndex("users_active_email_idx")
      .on(sql`lower(${t.email})`)
      .where(sql`${t.deletedAt} IS NULL`),
  ],
);

/** Console sessions (cookie `__Host-ap_session`). Only the SHA-256 of the cookie value is stored. */
export const sessions = pgTable(
  "sessions",
  {
    id: text("id").primaryKey(), // sha256 hex of the cookie value
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    expiresAt: epoch("expires_at").notNull(),
    createdAt: createdAt(),
  },
  (t) => [index("sessions_user_idx").on(t.userId)],
);

/** Connected apps that take part in the connect flow (admin managed). */
export const apps = pgTable(
  "apps",
  {
    id: text("id").primaryKey(),
    name: text("name").notNull(),
    appId: text("app_id").notNull(),
    appSecretHash: text("app_secret_hash").notNull(),
    callbackUrl: text("callback_url").notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex("apps_app_id_idx").on(t.appId)],
);

export const apiKeys = pgTable(
  "api_keys",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    keyHash: text("key_hash").notNull(),
    keyPrefix: text("key_prefix").notNull(),
    /** "user" = created in the console or API; "app" = issued by the connect flow; "device" = device flow. */
    kind: text("kind", { enum: ["user", "app", "device"] })
      .notNull()
      .default("user"),
    appRowId: text("app_row_id").references(() => apps.id, { onDelete: "cascade" }),
    lastUsedAt: epoch("last_used_at"),
    revokedAt: epoch("revoked_at"),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("api_keys_hash_idx").on(t.keyHash), index("api_keys_user_idx").on(t.userId)],
);

/** One-time codes of the registered-app connect flow (5 minutes). */
export const connectCodes = pgTable(
  "connect_codes",
  {
    id: text("id").primaryKey(),
    codeHash: text("code_hash").notNull(),
    appRowId: text("app_row_id")
      .notNull()
      .references(() => apps.id, { onDelete: "cascade" }),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    expiresAt: epoch("expires_at").notNull(),
    usedAt: epoch("used_at"),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("connect_codes_hash_idx").on(t.codeHash)],
);

/** Device-style connect flow for agent tools: start, user approves in the console, tool polls once. */
export const deviceSessions = pgTable(
  "device_sessions",
  {
    id: text("id").primaryKey(),
    deviceCodeHash: text("device_code_hash").notNull(),
    userCode: text("user_code").notNull(),
    clientName: text("client_name").notNull(),
    status: text("status", { enum: ["pending", "approved", "denied", "claimed"] })
      .notNull()
      .default("pending"),
    userId: text("user_id").references(() => users.id, { onDelete: "cascade" }),
    keyCipher: text("key_cipher"), // AES-GCM encrypted key, cleared when claimed
    expiresAt: epoch("expires_at").notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("device_code_idx").on(t.deviceCodeHash),
    uniqueIndex("device_user_code_idx").on(t.userCode),
  ],
);
