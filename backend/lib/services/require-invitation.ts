import { eq } from "drizzle-orm";
import type { Context } from "hono";

import type { Site } from "../../db/schema";
import { pageInvites, siteShares, sites, workspaces } from "../../db/schema";
import type { Db } from "../helpers/db";
import { conflict, forbidden } from "../helpers/errors";
import { sha256Hex } from "../helpers/hash";
import { clientIp, limits, rateLimit } from "../helpers/ratelimit";
import { assertSameOrigin } from "../middleware/auth";
import type { AppEnv } from "../types";
import { invalidInvitation } from "./invalid-invitation";
import { invitedReader } from "./invited-reader";
import { atLeast, pageRole } from "./permissions";
import { unusedLink } from "./unused-link";

type Invitation = { tokenHash: string; email: string; site: Site; workspace: string | null };

async function findInvitation(db: Db, tokenHash: string): Promise<Invitation> {
  const [row] = await db
    .select({ site: sites, email: siteShares.email, workspace: workspaces.workspaceSubdomain })
    .from(pageInvites)
    .innerJoin(siteShares, eq(pageInvites.shareId, siteShares.id))
    .innerJoin(sites, eq(siteShares.siteId, sites.id))
    .leftJoin(workspaces, eq(workspaces.id, sites.workspaceId))
    .where(unusedLink(tokenHash));
  if (
    row?.site.status !== "active" ||
    row.site.archivedAt ||
    !atLeast(await pageRole(db, row.site, { email: row.email }), "view")
  ) {
    throw invalidInvitation();
  }
  return { tokenHash, ...row };
}

/** Find the page and the invited address behind a link, unless another person uses this browser. */
export async function requireInvitation(
  c: Context<AppEnv>,
  { token, signedIn }: { token: string; signedIn: string | null },
): Promise<Invitation> {
  assertSameOrigin(c);
  if (new URL(c.req.url).origin !== new URL(c.env.APP_URL).origin || c.get("via") === "api_key") {
    throw forbidden();
  }
  const db = c.get("db");
  await rateLimit(db, `invite:open:${clientIp(c)}`, limits.inviteOpen);
  const invitation = await findInvitation(db, await sha256Hex(token));
  const session = signedIn === null ? await invitedReader(c, invitation.site) : null;
  const current = signedIn ?? session?.email;
  if (current && current !== invitation.email) {
    throw conflict("A different email is signed in", "different_reader");
  }
  return invitation;
}
