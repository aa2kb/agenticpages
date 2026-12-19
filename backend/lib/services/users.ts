import { eq } from "drizzle-orm";
import { users, type User } from "../../db/schema";
import type { Db } from "../helpers/db";
import { newId } from "../helpers/ids";
import type { Bindings } from "../types";

export type Identity = { clerkId: string; email: string; firstName?: string | null; lastName?: string | null; imageUrl?: string | null };

export const adminEmails = (env: Pick<Bindings, "ADMIN_EMAILS">) =>
  (env.ADMIN_EMAILS ?? "").split(",").map((s) => s.trim().toLowerCase()).filter(Boolean);

/** Creates or updates the user for a Clerk identity. Listed ADMIN_EMAILS become admins (never demoted here). */
export async function upsertUser(db: Db, env: Pick<Bindings, "ADMIN_EMAILS">, who: Identity): Promise<User> {
  const email = who.email.toLowerCase();
  const makeAdmin = adminEmails(env).includes(email);
  const [existing] = await db.select().from(users).where(eq(users.clerkId, who.clerkId)).limit(1);
  if (existing) {
    const [updated] = await db
      .update(users)
      .set({ email, firstName: who.firstName ?? null, lastName: who.lastName ?? null, profileImageUrl: who.imageUrl ?? null, deleted: false, ...(makeAdmin ? { isAdmin: true } : {}) })
      .where(eq(users.id, existing.id))
      .returning();
    return updated!;
  }
  const [created] = await db
    .insert(users)
    .values({ id: newId("us"), clerkId: who.clerkId, email, firstName: who.firstName ?? null, lastName: who.lastName ?? null, profileImageUrl: who.imageUrl ?? null, isAdmin: makeAdmin })
    .returning();
  return created!;
}

/** Public shape of a user. */
export const userView = (u: User) => ({
  id: u.id,
  email: u.email,
  firstName: u.firstName,
  lastName: u.lastName,
  profileImageUrl: u.profileImageUrl,
  isAdmin: u.isAdmin,
  createdAt: u.createdAt.toISOString(),
});
