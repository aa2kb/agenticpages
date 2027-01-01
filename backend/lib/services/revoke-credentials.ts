import { and, eq, gt, isNull } from "drizzle-orm";

import { apiKeys, connectCodes, deviceSessions, sessions } from "../../db/schema";
import type { Db } from "../helpers/db";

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
