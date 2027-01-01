import { z } from "@hono/zod-openapi";
import { isNull } from "drizzle-orm";

import { users } from "../../db/schema";
import type { Db } from "../helpers/db";
import { paused } from "../helpers/read-only";
import { writeLog } from "../helpers/write-log";
import type { Bindings } from "../types";
import { markDeleted } from "./account-access";
import { identityFrom } from "./identity-from";
import { unavailable } from "./identity-unavailable";
import { lockSubject } from "./lock-subject";
import { readClerk } from "./read-clerk";
import { readClerkUser } from "./read-clerk-user";
import type { Identity } from "./users";
import { syncUser } from "./users";

const instanceShape = z.object({ id: z.string() });
const countShape = z.object({ total_count: z.number().int().nonnegative() });

async function accountCount(secret: string): Promise<number> {
  const countResult = countShape.safeParse(await readClerk(secret, "users/count"));
  if (!countResult.success) throw unavailable();
  return countResult.data.total_count;
}
async function readSnapshot(secret: string, total: number): Promise<Map<string, Identity>> {
  const remote = new Map<string, Identity>();
  const limit = 100;
  for (let offset = 0; offset < total; offset += limit) {
    const page = await readClerk(
      secret,
      `users?limit=${limit}&offset=${offset}&order_by=created_at`,
    );
    if (!Array.isArray(page) || page.length !== Math.min(limit, total - offset)) {
      throw unavailable();
    }
    for (const data of page) {
      const who = identityFrom(data);
      if (remote.has(who.clerkId)) throw unavailable();
      remote.set(who.clerkId, who);
    }
  }

  return remote;
}
type Local = { id: string; updated: Date | null };
async function confirmedRemovals(
  secret: string,
  local: Local[],
  remote: Map<string, Identity>,
): Promise<string[] | null> {
  const ceiling = Math.max(1, Math.min(10, Math.floor(local.length / 10)));
  const removed: string[] = [];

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
      return null;
    }
  }

  return removed;
}
// Build a complete snapshot before starting any writes. A missed create is
// imported too. A concurrent sign-up, truncated page or failed lookup retries tomorrow.
/** Reconcile local accounts with a complete snapshot of Clerk users. */
export async function catchUp(db: Db, env: Bindings): Promise<"skipped" | "stopped" | "complete"> {
  const secret = env.CLERK_SECRET_KEY;
  if (!secret || !env.CLERK_INSTANCE_ID || paused(env)) return "skipped";
  const instance = instanceShape.safeParse(await readClerk(secret, "instance"));
  if (instance.data?.id !== env.CLERK_INSTANCE_ID) throw unavailable();

  const total = await accountCount(secret);
  const remote = await readSnapshot(secret, total);
  const local = await db
    .select({ id: users.clerkId, updated: users.clerkUpdatedAt })
    .from(users)
    .where(isNull(users.deletedAt));

  const at = new Date();

  const removed = await confirmedRemovals(secret, local, remote);
  if (!removed) return "stopped";
  if ((await accountCount(secret)) !== total) throw unavailable();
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
