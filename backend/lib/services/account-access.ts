import { and, eq, gt, isNull } from "drizzle-orm";
import { apiKeys, connectCodes, deviceSessions, sessions, users, type User } from "../../db/schema";
import type { Db } from "../helpers/db";
import { paused } from "../helpers/read-only";
import type { Bindings } from "../types";

type Account = Pick<User, "id" | "clerkId" | "deleted">;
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
      redirect: "error",
      signal: AbortSignal.timeout(2500),
    });
    if (response.status !== 200 && response.status !== 404) return "unknown";
    const body = await response.json() as {
      id?: string; banned?: boolean; errors?: { code: string }[];
    };
    if (response.status === 404) {
      return body.errors?.some(e => e.code === "resource_not_found") ? "deleted" : "unknown";
    }
    if (body.id === id && typeof body.banned === "boolean") return body.banned ? "banned" : "active";
  } catch {
    // No Clerk response is not evidence against a locally verified credential.
  }
  return "unknown";
}

// Keep the user and their memberships. Invalidate issued and pending credentials together,
// so a subsequent sign-in after an unban never reactivates the old credentials.
async function revoke(db: Db, user: Account, status: Disabled) {
  activeUntil.delete(user.id);
  const id = user.id;
  const now = new Date();
  await db.transaction(async tx => {
    await tx.update(apiKeys).set({ revokedAt: now }).where(and(eq(apiKeys.userId, id), isNull(apiKeys.revokedAt)));
    await tx.update(sessions).set({ expiresAt: now }).where(and(eq(sessions.userId, id), gt(sessions.expiresAt, now)));
    await tx.update(connectCodes).set({ usedAt: now }).where(and(eq(connectCodes.userId, id), isNull(connectCodes.usedAt)));
    await tx.update(deviceSessions).set({ status: "denied", keyCipher: null }).where(and(eq(deviceSessions.userId, id), eq(deviceSessions.status, "approved")));
    if (status === "deleted") await tx.update(users).set({ deleted: true }).where(eq(users.id, id));
  });
}

export async function disableAccount(db: Db, clerkId: string, status: Disabled) {
  const [user] = await db.select().from(users).where(eq(users.clerkId, clerkId)).limit(1);
  if (user) await revoke(db, user, status);
}

/** Call only after validating the local key, cookie or one-time grant. */
export async function hasAccountAccess(db: Db, env: Bindings, user: Account): Promise<boolean> {
  if (user.deleted) return false;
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
  if (!paused(env)) await revoke(db, user, status);
  return false;
}
