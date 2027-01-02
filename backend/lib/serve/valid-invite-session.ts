/**
 * Who may see a site. `public` is open. `gated` needs a verified email. Every other level needs a verified email
 * that has a role on the page (see lib/services/permissions.ts). The proof is a signed cookie that belongs to exactly one host.
 */
import { and, eq, gt } from "drizzle-orm";

import type { Site } from "../../db/schema";
import { pageInvites, readers, siteShares } from "../../db/schema";
import type { Db } from "../helpers/db";
import { isProvenSession } from "../services/is-proven-session";
import { atLeast, pageRole } from "../services/permissions";

/** A hand-off to either viewer host must not outlive the page invitation session. */
export async function validInviteSession(
  db: Db,
  site: Site,

  { email, digest }: { email: string; digest: string },
): Promise<boolean | undefined> {
  if (!isProvenSession(digest)) return false;
  const [row] = await db
    .select({ role: siteShares.role })
    .from(pageInvites)
    .innerJoin(siteShares, eq(siteShares.id, pageInvites.shareId))
    .innerJoin(
      readers,
      and(eq(readers.email, siteShares.email), eq(readers.epoch, pageInvites.readerEpoch)),
    )
    .where(
      and(
        eq(pageInvites.sessionHash, digest),
        eq(siteShares.siteId, site.id),
        eq(siteShares.email, email),
        gt(pageInvites.sessionExpiresAt, new Date()),
      ),
    );
  return row && atLeast(await pageRole(db, site, { email, inviteRole: row.role }), "view");
}
