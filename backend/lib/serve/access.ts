/**
 * Who may see a site. `public` is open. `gated` needs a verified email. Every other level needs a verified email
 * that has a role on the page (see lib/services/permissions.ts). The proof is a signed cookie that belongs to exactly one host.
 */
import { and, eq, gt } from "drizzle-orm";

import { pageInvites, readers, siteShares } from "../../db/schema";
import type { Site } from "../../db/schema";
import type { Db } from "../helpers/db";
import { signToken, verifyToken } from "../helpers/hash";
import { viewerClaims } from "../helpers/token-claims";
import type { ViewerClaims } from "../helpers/token-claims";
import { atLeast, pageRole } from "../services/permissions";
import type { Bindings } from "../types";

const VIEWER_DAYS = 30;

/** Check whether the incoming request uses HTTPS. */
export const isHttps = (request: Request): boolean => new URL(request.url).protocol === "https:";

/** `__Host-` names can't be set or overwritten from a sibling host (docs/decisions/user-content-domain.md). */
export const viewerCookieName = (https: boolean): "__Host-ap_viewer" | "ap_viewer" =>
  https ? "__Host-ap_viewer" : "ap_viewer";

/** Read a named cookie from the request. */
export function readCookie(request: Request, name: string): string | null {
  const header = request.headers.get("cookie");
  if (!header) return null;
  for (const part of header.split(";")) {
    const i = part.indexOf("=");
    if (i > 0 && part.slice(0, i).trim() === name) return part.slice(i + 1).trim();
  }
  return null;
}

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

/** Expire the viewer cookie on this origin. */
export const clearViewerCookie = (request: Request): string => {
  const https = isHttps(request);
  return `${viewerCookieName(https)}=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax${https ? "; Secure" : ""}`;
};

/** The email proven by the cookie for this site, or null (missing, forged, expired, other site, or signed out by epoch). */
export async function viewerProof(
  env: Pick<Bindings, "TOKEN_ENCRYPTION_KEY">,
  request: Request,
  site: Site,
): Promise<ViewerClaims | null> {
  if (!env.TOKEN_ENCRYPTION_KEY) return null;
  const value = readCookie(request, viewerCookieName(isHttps(request)));
  if (!value) return null;
  const claims = await verifyToken(env.TOKEN_ENCRYPTION_KEY, value, viewerClaims);
  if (!claims || claims.sid !== site.id || claims.ep !== site.viewerEpoch) {
    return null;
  }
  return claims;
}

/** Read the verified address for this site from its viewer cookie. */
export async function viewerEmail(
  env: Pick<Bindings, "TOKEN_ENCRYPTION_KEY">,
  request: Request,
  site: Site,
): Promise<string | null> {
  return (await viewerProof(env, request, site))?.em ?? null;
}

/** Whether `email` may see a non-public page: the same roles as the app (shares, members, folders, domain). */
export async function mayViewPrivate(db: Db, site: Site, email: string): Promise<boolean> {
  return atLeast(await pageRole(db, site, { email: email.toLowerCase() }), "view");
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
