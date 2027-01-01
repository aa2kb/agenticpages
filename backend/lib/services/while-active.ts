import { eq } from "drizzle-orm";

import { users } from "../../db/schema";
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
