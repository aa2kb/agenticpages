/**
 * Who may see a site. `public` is open. `gated` needs a verified email. Every other level needs a verified email
 * that has a role on the page (see lib/services/permissions.ts). The proof is a signed cookie that belongs to exactly one host.
 */
import { and, eq, gt } from "drizzle-orm";

import { pageInvites, readers, siteShares } from "../../db/schema";
import type { Site } from "../../db/schema";
import type { Db } from "../helpers/db";
import { signToken } from "../helpers/hash";
import type { ViewerClaims } from "../helpers/token-claims";
import { atLeast, pageRole } from "../services/permissions";
import type { Bindings } from "../types";
import { isHttps } from "./is-https";
import { mayViewPrivate } from "./may-view-private";
import { viewerCookieName } from "./viewer-cookie-name";
import { viewerProof } from "./viewer-proof";

const VIEWER_DAYS = 30;

/** Sign a site-specific viewer cookie for this address. */
export async function viewerCookie(
  env: Pick<Bindings, "TOKEN_ENCRYPTION_KEY">,
  request: Request,
  site: Site,
  email: string,
  challenge?: string,
  inviteSession?: string,
): Promise<string> {
  const https = isHttps(request);
  if (!env.TOKEN_ENCRYPTION_KEY) throw new Error("Viewer signing is unavailable");
  const token = await signToken(env.TOKEN_ENCRYPTION_KEY, {
    t: "viewer",
    challenge,
    inviteSession,
    sid: site.id,
    em: email,
    ep: site.viewerEpoch,
    exp: Date.now() + VIEWER_DAYS * 86_400_000,
  } satisfies ViewerClaims);
  return `${viewerCookieName(https)}=${token}; Path=/; Max-Age=${VIEWER_DAYS * 86_400}; HttpOnly; SameSite=Lax${https ? "; Secure" : ""}`;
}

/** Read the verified address for this site from its viewer cookie. */
export async function viewerEmail(
  env: Pick<Bindings, "TOKEN_ENCRYPTION_KEY">,
  request: Request,
  site: Site,
): Promise<string | null> {
  return (await viewerProof(env, request, site))?.em ?? null;
}

/** A hand-off to either viewer host must not outlive the page invitation session. */
export async function validInviteSession(
  db: Db,
  site: Site,
  email: string,
  digest: string,
): Promise<boolean | undefined> {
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

export type Decision = "allow" | "sign_in" | "forbidden" | "unavailable";

/** Decide whether this request can open the site or needs to sign in. */
export async function decide(
  env: Pick<Bindings, "TOKEN_ENCRYPTION_KEY">,
  db: Db,
  request: Request,
  site: Site,
): Promise<Decision> {
  if (site.accessLevel === "public") return "allow";
  if (!env.TOKEN_ENCRYPTION_KEY) return "unavailable";
  const proof = await viewerProof(env, request, site);
  if (proof?.inviteSession) {
    return (await validInviteSession(db, site, proof.em, proof.inviteSession))
      ? "allow"
      : "sign_in";
  }
  const email = proof?.em;
  if (!email) return "sign_in";
  if (site.accessLevel === "gated") return "allow";
  return (await mayViewPrivate(db, site, email)) ? "allow" : "forbidden";
}

export { isHttps } from "./is-https";
export { viewerCookieName } from "./viewer-cookie-name";
export { readCookie } from "./read-cookie";
export { clearViewerCookie } from "./clear-viewer-cookie";
export { viewerProof } from "./viewer-proof";
export { mayViewPrivate } from "./may-view-private";
