import { and, eq, gt, isNull } from "drizzle-orm";
import { apiKeys, connectCodes, deviceSessions, sessions, users, type User } from "../../db/schema";
import type { Db } from "../helpers/db";
import { unauthorized } from "../helpers/errors";
import { paused } from "../helpers/read-only";
import type { Bindings } from "../types";

type Account = Pick<User, "id" | "clerkId" | "deletedAt" | "banned">;
type Status = "active" | "deleted" | "banned" | "unknown";
type Disabled = "deleted" | "banned";

// A cold isolate checks immediately. Never cache a credential, a profile or an outage.
// An absolute deadline, measured before the request, cannot slide under continuous traffic.
const activeUntil = new Map<string, number>();
const ttl = 90_000;

async function statusOf(secret: string, id: string): Promise<Status> {
  try {
    const response = await fetch(`https://api.clerk.com/v1/users/${encodeURIComponent(id)}`, {
      headers: { authorization: `Bearer ${secret}` },
      redirect: "manual",
      signal: AbortSignal.timeout(2500),
    });
    if (response.status !== 200 && response.status !== 404) return "unknown";
    const body = await response.json() as {
      id?: string; banned?: boolean; errors?: { code: string }[];
    };
    if (response.status === 404) {
      return Array.isArray(body.errors) && body.errors.length === 1 && body.errors[0]?.code === "resource_not_found" ? "deleted" : "unknown";
    }
    if (body.id === id && typeof body.banned === "boolean") return body.banned ? "banned" : "active";
  } catch {
    // No Clerk response is not evidence against a locally verified credential.
  }
  return "unknown";
}

// Fence issuance with the same row lock as revocation. A request that passed
// middleware just before a ban must not leave a fresh credential behind.
export async function whileActive<T>(db: Db, id: string, issue: (tx: Db) => Promise<T>) {
  return db.transaction(async tx => {
    const [account] = await tx.select({ banned: users.banned, deletedAt: users.deletedAt })
      .from(users).where(eq(users.id, id)).for("update");
    if (!account || account.banned || account.deletedAt) throw unauthorized();
    return issue(tx);
  });
}

// Keep the user and their memberships. Invalidate issued and pending credentials together,
// so a subsequent sign-in after an unban never reactivates the old credentials.
export async function revokeCredentials(tx: Db, id: string) {
  activeUntil.delete(id);
  const now = new Date();
  await tx.update(apiKeys).set({ revokedAt: now }).where(and(eq(apiKeys.userId, id), isNull(apiKeys.revokedAt)));
  await tx.update(sessions).set({ expiresAt: now }).where(and(eq(sessions.userId, id), gt(sessions.expiresAt, now)));
  await tx.update(connectCodes).set({ usedAt: now }).where(and(eq(connectCodes.userId, id), isNull(connectCodes.usedAt)));
  await tx.update(deviceSessions).set({ status: "denied", keyCipher: null }).where(and(eq(deviceSessions.userId, id), eq(deviceSessions.status, "approved")));
}

// A deleted identity is terminal, even if a delayed update has a newer timestamp.
export async function disableAccount(db: Db, clerkId: string, status: Disabled, at = new Date()) {
  return db.transaction(async tx => {
    const [user] = await tx.select().from(users).where(eq(users.clerkId, clerkId)).for("update");
    if (!user || user.deletedAt || (user.clerkUpdatedAt && user.clerkUpdatedAt > at)) return false;
    await tx.update(users).set(status === "deleted" ? { deletedAt: at } : { banned: true }).where(eq(users.id, user.id));
    await revokeCredentials(tx, user.id);
    return true;
  });
}

/** Call only after validating the local key, cookie or one-time grant. */
export async function hasAccountAccess(db: Db, env: Bindings, user: Account): Promise<boolean> {
  if (user.deletedAt || user.banned) return false;
  if (!env.CLERK_SECRET_KEY) return true;
  const now = Date.now();
  if ((activeUntil.get(user.id) ?? 0) > now) return true;
  const status = await statusOf(env.CLERK_SECRET_KEY, user.clerkId);
  if (status === "unknown") return true;
  if (status === "active") {
    if (activeUntil.size >= 1024) activeUntil.delete(activeUntil.keys().next().value!);
    activeUntil.set(user.id, now + ttl);
    return true;
  }
  if (!paused(env)) await disableAccount(db, user.clerkId, status);
  return false;
}
