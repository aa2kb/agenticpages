import { eq } from "drizzle-orm";

import { users } from "../../db/schema";
import type { User } from "../../db/schema";
import type { Db } from "../helpers/db";
import { newId } from "../helpers/ids";
import { requireRow } from "../helpers/require-row";
import type { Bindings } from "../types";
import { revokeCredentials } from "./account-access";
import { onSignIn } from "./workspaces";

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

/** Read the configured administrator addresses. */
export const adminEmails = (env: Pick<Bindings, "ADMIN_EMAILS">): string[] =>
  (env.ADMIN_EMAILS ?? "")
    .split(",")
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);

/** Called in a transaction by sign-in, verified events and the daily catch-up.
 * Lock the same row for profile changes, credential issuance and revocation. */
export async function syncUser(
  tx: Db,
  env: Pick<Bindings, "ADMIN_EMAILS">,
  who: Identity,
): Promise<{ user: User; changed: boolean }> {
  const email = who.email.toLowerCase();
  const fields = {
    email,
    firstName: who.firstName ?? null,
    lastName: who.lastName ?? null,
    profileImageUrl: who.imageUrl ?? null,
    banned: who.banned ?? false,
    locked: who.locked ?? false,
    clerkUpdatedAt: who.updatedAt ?? null,
    ...(adminEmails(env).includes(email) ? { isAdmin: true } : {}),
  };
  const lock = async (): Promise<User | undefined> =>
    (await tx.select().from(users).where(eq(users.clerkId, who.clerkId)).for("update"))[0];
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
  if (
    existing.deletedAt ||
    (existing.clerkUpdatedAt && (!who.updatedAt || existing.clerkUpdatedAt >= who.updatedAt))
  ) {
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

/** Invitations and personal workspaces are provisioned only during sign-in. */
export async function upsertUser(
  db: Db,
  env: Pick<Bindings, "ADMIN_EMAILS">,
  who: Identity,
): Promise<User> {
  return db.transaction(async (tx) => {
    const { user } = await syncUser(tx, env, who);
    if (user.deletedAt || user.banned || who.banned) return user;
    await onSignIn(tx, user);
    return (await reload(tx, user.id)) ?? user;
  });
}

const reload = async (db: Db, id: string): Promise<User | undefined> =>
  (await db.select().from(users).where(eq(users.id, id)).limit(1))[0];

/** Public shape of a user. */
export const userView = (
  account: User,
): {
  id: string;
  email: string;
  firstName: string | null;
  lastName: string | null;
  profileImageUrl: string | null;
  isAdmin: boolean;
  currentWorkspaceId: string | null;
  createdAt: string;
} => ({
  id: account.id,
  email: account.email,
  firstName: account.firstName,
  lastName: account.lastName,
  profileImageUrl: account.profileImageUrl,
  isAdmin: account.isAdmin,
  currentWorkspaceId: account.currentWorkspaceId,
  createdAt: account.createdAt.toISOString(),
});
