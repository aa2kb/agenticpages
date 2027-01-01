import type { SQL } from "drizzle-orm";
import { and, eq, gt, isNull } from "drizzle-orm";
import type { Context } from "hono";
import { setCookie } from "hono/cookie";

import type { Site } from "../../db/schema";
import { pageInvites, readers, siteShares, sites, workspaces } from "../../db/schema";
import { badRequest, conflict, forbidden } from "../helpers/errors";
import { sha256Hex } from "../helpers/hash";
import { randomSecret } from "../helpers/ids";
import { logFailure } from "../helpers/log-failure";
import { clientIp, limits, rateLimit } from "../helpers/ratelimit";
import { requireRow } from "../helpers/require-row";
import { assertSameOrigin } from "../middleware/auth";
import type { AppEnv } from "../types";
import { prefix } from "./invitation-cookie";
import { recordLink } from "./invite-activity";
import { invitedReader } from "./invited-reader";
import { atLeast, pageRole } from "./permissions";
import { viewerUrl } from "./siteviews";

const DAY = 86_400_000;

const DAY_SECONDS = 86_400;
const invalid = (): ReturnType<typeof badRequest> =>
  badRequest("This invitation is no longer available", "invalid_invite");

async function inviteTarget(
  c: Context<AppEnv>,
  valid: () => SQL | undefined,
  signedIn: string | null,
): Promise<{ email: string; site: Site; workspace: string | null }> {
  const db = c.get("db");
  const [row] = await db
    .select({ site: sites, email: siteShares.email, workspace: workspaces.workspaceSubdomain })
    .from(pageInvites)
    .innerJoin(siteShares, eq(pageInvites.shareId, siteShares.id))
    .innerJoin(sites, eq(siteShares.siteId, sites.id))
    .leftJoin(workspaces, eq(workspaces.id, sites.workspaceId))
    .where(valid());
  if (
    row?.site.status !== "active" ||
    row.site.archivedAt ||
    !atLeast(await pageRole(db, row.site, { email: row.email }), "view")
  ) {
    throw invalid();
  }
  const { email, site } = row;

  const existing = signedIn === null ? await invitedReader(c, site) : null;
  const current = signedIn ?? existing?.email;
  if (current && current !== email) {
    throw conflict("A different email is signed in", "different_reader");
  }

  return row;
}
/** Exchange a valid invitation for viewer access. */
export async function redeemPageLink(
  c: Context<AppEnv>,
  token: string,
  signedIn: string | null,
): Promise<{ viewerUrl: string }> {
  assertSameOrigin(c);
  if (new URL(c.req.url).origin !== new URL(c.env.APP_URL).origin || c.get("via") === "api_key") {
    throw forbidden();
  }
  const db = c.get("db");
  await rateLimit(db, `invite:open:${clientIp(c)}`, limits.inviteOpen);
  const hash = await sha256Hex(token);
  const valid = (): SQL | undefined =>
    and(
      eq(pageInvites.tokenHash, hash),
      gt(pageInvites.expiresAt, new Date()),
      isNull(pageInvites.usedAt),
    );

  const row = await inviteTarget(c, valid, signedIn);
  const { email, site } = row;
  const session = randomSecret();
  const now = new Date();
  await db.insert(readers).values({ email, verifiedAt: now }).onConflictDoNothing();
  const [reader] = await db.select().from(readers).where(eq(readers.email, email));
  const [claimed] = await db
    .update(pageInvites)
    .set({
      usedAt: now,
      sessionHash: await sha256Hex(session),
      sessionExpiresAt: new Date(now.getTime() + 30 * DAY),
      readerEpoch: requireRow(reader).epoch,
    })
    .where(valid())
    .returning({ id: pageInvites.shareId });
  if (!claimed) throw invalid();
  await recordLink(c, hash, now.getTime()).catch(logFailure("page_invite.record_used"));
  if (!signedIn) {
    setCookie(c, prefix(c) + site.id, session, {
      path: "/",
      secure: c.env.APP_URL.startsWith("https:"),
      httpOnly: true,
      sameSite: "Lax",
      maxAge: 30 * DAY_SECONDS,
    });
  }
  c.header("cache-control", "private, no-store");
  return { viewerUrl: viewerUrl(c.env, site, row.workspace) };
}
