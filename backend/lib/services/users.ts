import { eq } from "drizzle-orm";

import { users } from "../../db/schema";
import type { User } from "../../db/schema";
import type { Db } from "../helpers/db";
import { newId } from "../helpers/ids";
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

export const adminEmails = (env: Pick<Bindings, "ADMIN_EMAILS">): string[] =>
  (env.ADMIN_EMAILS ?? "")
    .split(",")
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);

/** Called in a transaction by sign-in, verified events and the daily catch-up.
 * Lock the same row for profile changes, credential issuance and revocation. */
export async function syncUser(tx: Db, env: Pick<Bindings, "ADMIN_EMAILS">, who: Identity) {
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
  const lock = async () =>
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
  const [user] = await tx.update(users).set(fields).where(eq(users.id, existing.id)).returning();
  if (user!.banned) await revokeCredentials(tx, existing.id);
  return { user: user!, changed: true };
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

const reload = async (db: Db, id: string) =>
  (await db.select().from(users).where(eq(users.id, id)).limit(1))[0];

/** Public shape of a user. */
export const userView = (u: User) => ({
  id: u.id,
  email: u.email,
  firstName: u.firstName,
  lastName: u.lastName,
  profileImageUrl: u.profileImageUrl,
  isAdmin: u.isAdmin,
  currentWorkspaceId: u.currentWorkspaceId,
  createdAt: u.createdAt.toISOString(),
});
