import { eq } from "drizzle-orm";

import type { User } from "../../db/schema";
import { users } from "../../db/schema";
import type { Db } from "../helpers/db";
import { newId } from "../helpers/ids";
import { requireRow } from "../helpers/require-row";
import type { Bindings } from "../types";
import { revokeCredentials } from "./account-access";
import { adminEmails } from "./admin-emails";

export type Identity = {
  clerkId: string;
  email: string;
  firstName?: string | null;
  lastName?: string | null;
  imageUrl?: string | null;
  banned?: boolean;
  locked?: boolean;
  updatedAt?: Date;
};

function outdated(existing: User, who: Identity): boolean {
  return Boolean(
    existing.deletedAt ??
    (existing.clerkUpdatedAt && (!who.updatedAt || existing.clerkUpdatedAt >= who.updatedAt)),
  );
}
function accountFields(
  who: Identity,
  env: Pick<Bindings, "ADMIN_EMAILS">,
): Pick<
  User,
  "email" | "firstName" | "lastName" | "profileImageUrl" | "banned" | "locked" | "clerkUpdatedAt"
> & { isAdmin?: boolean } {
  const email = who.email.toLowerCase();
  return {
    email,
    firstName: who.firstName ?? null,
    lastName: who.lastName ?? null,
    profileImageUrl: who.imageUrl ?? null,
    banned: who.banned ?? false,
    locked: who.locked ?? false,
    clerkUpdatedAt: who.updatedAt ?? null,
    ...(adminEmails(env).includes(email) ? { isAdmin: true } : {}),
  };
}
/** Called in a transaction by sign-in, verified events and the daily catch-up.
 * Lock the same row for profile changes, credential issuance and revocation. */
export async function syncUser(
  tx: Db,
  env: Pick<Bindings, "ADMIN_EMAILS">,
  who: Identity,
): Promise<{ user: User; changed: boolean }> {
  const fields = accountFields(who, env);
  const lock = async (): Promise<User | undefined> => {
    const [row] = await tx.select().from(users).where(eq(users.clerkId, who.clerkId)).for("update");
    return row;
  };
  let existing = await lock();
  if (!existing) {
    const [created] = await tx
      .insert(users)
      .values({ id: newId("us"), clerkId: who.clerkId, ...fields })
      .onConflictDoNothing({ target: users.clerkId })
      .returning();
    if (created) return { user: created, changed: true };
    existing = await lock();
    if (!existing) throw new Error("Concurrent account creation failed");
  }

  if (outdated(existing, who)) {
    return { user: existing, changed: false };
  }
  const [userResult] = await tx
    .update(users)
    .set(fields)
    .where(eq(users.id, existing.id))
    .returning();
  const user = requireRow(userResult);
  if (user.banned) await revokeCredentials(tx, existing.id);
  return { user, changed: true };
}
