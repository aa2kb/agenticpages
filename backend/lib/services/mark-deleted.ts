import { eq } from "drizzle-orm";

import { users } from "../../db/schema";
import type { Db } from "../helpers/db";
import { revokeCredentials } from "./revoke-credentials";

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
