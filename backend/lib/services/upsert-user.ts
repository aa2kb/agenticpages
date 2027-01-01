import { eq } from "drizzle-orm";

import type { User } from "../../db/schema";
import { users } from "../../db/schema";
import type { Db } from "../helpers/db";
import type { Bindings } from "../types";
import { syncUser } from "./sync-user";
import type { Identity } from "./sync-user";
import { onSignIn } from "./workspaces";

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

async function reload(db: Db, id: string): Promise<User | undefined> {
  const [row] = await db.select().from(users).where(eq(users.id, id)).limit(1);
  return row;
}
