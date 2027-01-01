import { z } from "@hono/zod-openapi";
import { eq, isNull, sql } from "drizzle-orm";

import { users } from "../../db/schema";
import type { Db } from "../helpers/db";
import { HttpError } from "../helpers/errors";
import { logFailure } from "../helpers/log-failure";
import { paused } from "../helpers/read-only";
import { writeLog } from "../helpers/write-log";
import type { Bindings } from "../types";
import { markDeleted } from "./account-access";
import { syncUser } from "./users";
import type { Identity } from "./users";

const profile = z.object({
  id: z.string().min(1),
  updated_at: z.number().int().positive(),
  primary_email_address_id: z.string().min(1),
  email_addresses: z.array(z.object({ id: z.string(), email_address: z.string().min(1) })),
  first_name: z.string().nullable(),
  last_name: z.string().nullable(),
  image_url: z.string().nullable(),
  banned: z.boolean(),
  locked: z.boolean(),
});
const unavailable = (): HttpError =>
  new HttpError(503, "identity_unavailable", "Account verification unavailable");

/** Validate a Clerk profile and select its primary address. */
export function identityFrom(data: unknown): Identity {
  const parsed = profile.safeParse(data);
  if (!parsed.success) throw unavailable();
  const d = parsed.data;
  const email = d.email_addresses.find((e) => e.id === d.primary_email_address_id)?.email_address;
  if (!email || !Number.isFinite(new Date(d.updated_at).getTime())) throw unavailable();
  return {
    clerkId: d.id,
    email,
    firstName: d.first_name,
    lastName: d.last_name,
    imageUrl: d.image_url,
    banned: d.banned,
    locked: d.locked,
    updatedAt: new Date(d.updated_at),
  };
}

// Only a specific individual lookup can confirm absence. Never pass a provider
// response, a URL containing a subject, or an exception from fetch to the logs.
async function read(
  secret: string,
  path: string,
  individual = false,
): Promise<{ errors?: { code?: string }[] } | null> {
  try {
    const res = await fetch(`https://api.clerk.com/v1/${path}`, {
      headers: { authorization: `Bearer ${secret}` },
      signal: AbortSignal.timeout(5000),
      redirect: "manual",
    });
    // Workers handle manual redirects without following a Location with our secret.
    if (res.status !== 200 && !(individual && res.status === 404)) throw unavailable();
    const data = (await res.json()) as { errors?: { code?: string }[] };
    if (
      individual &&
      res.status === 404 &&
      Array.isArray(data.errors) &&
      data.errors.length === 1 &&
      data.errors[0]?.code === "resource_not_found"
    ) {
      return null;
    }
    if (res.status === 200 && data) return data;
  } catch (error) {
    logFailure("clerk.read")(error);
  }
  throw unavailable();
}

/** Look up one Clerk user and verify the returned identity. */
export async function readClerkUser(secret: string, id: string): Promise<Identity | null> {
  const data = await read(secret, `users/${encodeURIComponent(id)}`, true);
  if (data === null) return null;
  const who = identityFrom(data);
  if (who.clerkId !== id) throw unavailable();
  return who;
}

// Serialise first sign-in, first delivery and deletion even before a local row
// exists. The lock ends with this transaction, never with a pooled session.
/** Serialize identity changes for this Clerk subject. */
export async function lockSubject(tx: Db, id: string): Promise<void> {
  await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${id}, 0))`);
}

/** Apply an identity event without replacing newer account state. */
export async function applyEvent(
  db: Db,
  env: Bindings,
  type: string,
  data: { id?: string },
  timestamp: number,
): Promise<"deleted" | "ignored" | "absent" | "applied"> {
  if (!["user.created", "user.updated", "user.deleted"].includes(type)) return "ignored";
  if (
    typeof data?.id !== "string" ||
    !data.id ||
    !Number.isSafeInteger(timestamp) ||
    timestamp <= 0 ||
    !Number.isFinite(new Date(timestamp).getTime())
  ) {
    throw new HttpError(400, "bad_event", "Invalid account event");
  }
  const id = data.id;
  return db.transaction(async (db) => {
    await lockSubject(db, id);
    const [known] = await db
      .select({ deleted: users.deletedAt })
      .from(users)
      .where(eq(users.clerkId, id));
    if (known?.deleted) return "ignored";
    if (type === "user.deleted") {
      return (await markDeleted(db, id, new Date(timestamp))) ? "deleted" : "ignored";
    }
    if (!env.CLERK_SECRET_KEY) throw unavailable();
    const who = known ? identityFrom(data) : await readClerkUser(env.CLERK_SECRET_KEY, id);
    // This result is possible only when the subject was absent locally and
    // the provider explicitly confirmed absence under the same subject lock.
    if (!who) return "absent";
    const result = await syncUser(db, env, who);
    return result.changed ? "applied" : "ignored";
  });
}

const instanceShape = z.object({ id: z.string() });
const countShape = z.object({ total_count: z.number().int().nonnegative() });

// Build a complete snapshot before starting any writes. A missed create is
// imported too. A concurrent sign-up, truncated page or failed lookup retries tomorrow.
/** Reconcile local accounts with a complete snapshot of Clerk users. */
export async function catchUp(db: Db, env: Bindings): Promise<"skipped" | "stopped" | "complete"> {
  const secret = env.CLERK_SECRET_KEY;
  if (!secret || !env.CLERK_INSTANCE_ID || paused(env)) return "skipped";
  const instance = instanceShape.safeParse(await read(secret, "instance"));
  if (instance.data?.id !== env.CLERK_INSTANCE_ID) throw unavailable();
  const count = async (): Promise<number> => {
    const r = countShape.safeParse(await read(secret, "users/count"));
    if (!r.success) throw unavailable();
    return r.data.total_count;
  };
  const total = await count();
  const remote = new Map<string, Identity>();
  const limit = 100;
  for (let offset = 0; offset < total; offset += limit) {
    const page = await read(secret, `users?limit=${limit}&offset=${offset}&order_by=created_at`);
    if (!Array.isArray(page) || page.length !== Math.min(limit, total - offset)) {
      throw unavailable();
    }
    for (const data of page) {
      const who = identityFrom(data);
      if (remote.has(who.clerkId)) throw unavailable();
      remote.set(who.clerkId, who);
    }
  }
  const local = await db
    .select({ id: users.clerkId, updated: users.clerkUpdatedAt })
    .from(users)
    .where(isNull(users.deletedAt));
  const ceiling = Math.max(1, Math.min(10, Math.floor(local.length / 10)));
  const removed: string[] = [];
  const at = new Date();
  for (const { id, updated } of local) {
    const who = remote.get(id);
    if (who) {
      if (updated && who.updatedAt && updated >= who.updatedAt) remote.delete(id);
      continue;
    }
    if (await readClerkUser(secret, id)) throw unavailable();
    removed.push(id);
    if (removed.length > ceiling) {
      const counts = { ceiling, confirmed: removed.length, total: local.length };
      writeLog({ ...counts, level: "error", operation: "clerk.catch_up_stopped" });
      return "stopped";
    }
  }
  if ((await count()) !== total) throw unavailable();
  await db.transaction(async (tx) => {
    for (const id of removed) await markDeleted(tx, id, at);
    const known = new Set(local.map((item) => item.id));
    for (const who of remote.values()) {
      if (known.has(who.clerkId)) {
        await syncUser(tx, env, who);
      } else {
        await lockSubject(tx, who.clerkId);
        const confirmed = await readClerkUser(secret, who.clerkId);
        if (confirmed) await syncUser(tx, env, confirmed);
      }
    }
  });
  const counts = { profiles: remote.size, removed: removed.length, total };
  writeLog({ ...counts, level: "info", operation: "clerk.catch_up" });
  return "complete";
}
