import { and, eq, gt, isNull } from "drizzle-orm";

import { apiKeys, connectCodes, deviceSessions, sessions, users } from "../../db/schema";
import type { User } from "../../db/schema";
import type { Db } from "../helpers/db";
import { unauthorized } from "../helpers/errors";

// Fence issuance with the same row lock as revocation. A request that passed
// middleware just before a ban must not leave a fresh credential behind.
/** Lock the account and issue credentials only while access remains active. */
export async function whileActive<T>(
  db: Db,
  id: string,
  issue: (tx: Db) => Promise<T>,
): Promise<T> {
  return db.transaction(async (tx) => {
    const [account] = await tx
      .select({ banned: users.banned, deletedAt: users.deletedAt })
      .from(users)
      .where(eq(users.id, id))
      .for("update");
    if (!account || account.banned || account.deletedAt) throw unauthorized();
    return issue(tx);
  });
}

// Keep the user and their memberships. Invalidate issued and pending credentials together,
// so a subsequent sign-in after an unban never reactivates the old credentials.
/** Invalidate credentials belonging to the account. */
export async function revokeCredentials(tx: Db, id: string): Promise<void> {
  const now = new Date();
  await tx
    .update(apiKeys)
    .set({ revokedAt: now })
    .where(and(eq(apiKeys.userId, id), isNull(apiKeys.revokedAt)));
  await tx
    .update(sessions)
    .set({ expiresAt: now })
    .where(and(eq(sessions.userId, id), gt(sessions.expiresAt, now)));
  await tx
    .update(connectCodes)
    .set({ usedAt: now })
    .where(and(eq(connectCodes.userId, id), isNull(connectCodes.usedAt)));
  await tx
    .update(deviceSessions)
    .set({ status: "denied", keyCipher: null })
    .where(and(eq(deviceSessions.userId, id), eq(deviceSessions.status, "approved")));
}

// A deleted identity is terminal, even if a delayed update has a newer timestamp.
/** Mark the account deleted and revoke access in the same transaction. */
export async function markDeleted(db: Db, clerkId: string, at: Date): Promise<boolean> {
  return db.transaction(async (tx) => {
    const [user] = await tx.select().from(users).where(eq(users.clerkId, clerkId)).for("update");
    if (!user || user.deletedAt || (user.clerkUpdatedAt && user.clerkUpdatedAt > at)) return false;
    await tx.update(users).set({ deletedAt: at }).where(eq(users.id, user.id));
    await revokeCredentials(tx, user.id);
    return true;
  });
}

/** Call with the owner loaded with the credential on this request. */
export function hasAccountAccess(user: Pick<User, "deletedAt" | "banned">): boolean {
  return !user.deletedAt && !user.banned;
}
