import { eq } from "drizzle-orm";

import type { Site, frameTickets } from "../../db/schema";
import { apiKeys, readers, sessions, users } from "../../db/schema";
import type { Db } from "../helpers/db";
import { hasAccountAccess } from "../services/account-access";
import { atLeast, pageRole } from "../services/permissions";
import { validInviteSession } from "./access";

type Credential = (typeof frameTickets.$inferSelect)["credential"];

async function sessionValid(db: Db, id: string): Promise<boolean> {
  const [session] = await db
    .select({ expires: sessions.expiresAt, user: users })
    .from(sessions)
    .innerJoin(users, eq(users.id, sessions.userId))
    .where(eq(sessions.id, id));
  if (!session || session.expires.getTime() <= Date.now() || !hasAccountAccess(session.user)) {
    return false;
  }

  return true;
}
async function keyValid(db: Db, id: string): Promise<boolean> {
  const [key] = await db
    .select({ revoked: apiKeys.revokedAt, user: users })
    .from(apiKeys)
    .innerJoin(users, eq(users.id, apiKeys.userId))
    .where(eq(apiKeys.id, id));
  if (!key || key.revoked || !hasAccountAccess(key.user)) return false;

  return true;
}
async function accountValid(db: Db, credential: Credential): Promise<boolean> {
  if (credential && "session" in credential) return sessionValid(db, credential.session);
  if (credential && "apiKey" in credential) return keyValid(db, credential.apiKey);
  return true;
}
/** Recheck account, reader and invitation permissions before handing out a page frame. */

export async function mayRead(
  db: Db,
  site: Site,
  { email, credential }: { email: string | null; credential: Credential },
): Promise<boolean | undefined> {
  if (credential && "readerEpoch" in credential) {
    if (!email || credential.expires <= Date.now()) return false;
    if (credential.inviteSession) {
      return validInviteSession(db, site, { email, digest: credential.inviteSession });
    }
    const [reader] = await db
      .select({ epoch: readers.epoch })
      .from(readers)
      .where(eq(readers.email, email));
    if (reader?.epoch !== credential.readerEpoch) return false;
  } else if (!(await accountValid(db, credential))) return false;
  return atLeast(await pageRole(db, site, { email }), "view");
}
