/**
 * Who may see a site. `public` is open. `gated` needs a verified email. `private` needs a verified email that
 * the owner listed (or the owner's own email). The proof is a signed cookie that belongs to exactly one host.
 */
import { and, eq, sql } from "drizzle-orm";
import { siteShares, users, type Site } from "../../db/schema";
import type { Db } from "../helpers/db";
import { signToken, verifyToken } from "../helpers/hash";
import type { Bindings } from "../types";

const VIEWER_DAYS = 30;

export const isHttps = (request: Request) => new URL(request.url).protocol === "https:";

/** `__Host-` names can't be set or overwritten from a sibling host (docs/decisions/user-content-domain.md). */
export const viewerCookieName = (https: boolean) => (https ? "__Host-ap_viewer" : "ap_viewer");

type ViewerClaims = { t: "viewer"; sid: string; em: string; ep: number; exp: number };

export function readCookie(request: Request, name: string): string | null {
  const header = request.headers.get("cookie");
  if (!header) return null;
  for (const part of header.split(";")) {
    const i = part.indexOf("=");
    if (i > 0 && part.slice(0, i).trim() === name) return part.slice(i + 1).trim();
  }
  return null;
}

export async function viewerCookie(env: Pick<Bindings, "TOKEN_ENCRYPTION_KEY">, request: Request, site: Site, email: string): Promise<string> {
  const https = isHttps(request);
  const token = await signToken(env.TOKEN_ENCRYPTION_KEY!, { t: "viewer", sid: site.id, em: email, ep: site.viewerEpoch, exp: Date.now() + VIEWER_DAYS * 86_400_000 } satisfies ViewerClaims);
  return `${viewerCookieName(https)}=${token}; Path=/; Max-Age=${VIEWER_DAYS * 86_400}; HttpOnly; SameSite=Lax${https ? "; Secure" : ""}`;
}

export const clearViewerCookie = (request: Request) => {
  const https = isHttps(request);
  return `${viewerCookieName(https)}=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax${https ? "; Secure" : ""}`;
};

/** The email proven by the cookie for this site, or null (missing, forged, expired, other site, or signed out by epoch). */
export async function viewerEmail(env: Pick<Bindings, "TOKEN_ENCRYPTION_KEY">, request: Request, site: Site): Promise<string | null> {
  if (!env.TOKEN_ENCRYPTION_KEY) return null;
  const value = readCookie(request, viewerCookieName(isHttps(request)));
  if (!value) return null;
  const claims = await verifyToken<ViewerClaims>(env.TOKEN_ENCRYPTION_KEY, value);
  if (!claims || claims.t !== "viewer" || claims.sid !== site.id || claims.ep !== site.viewerEpoch) return null;
  return claims.em;
}

/** Whether `email` may see a private site: listed by the owner, or the owner. */
export async function mayViewPrivate(db: Db, site: Site, email: string): Promise<boolean> {
  const e = email.toLowerCase();
  const [shared] = await db
    .select({ id: siteShares.id })
    .from(siteShares)
    .where(and(eq(siteShares.siteId, site.id), eq(sql`lower(${siteShares.email})`, e)))
    .limit(1);
  if (shared) return true;
  const [owner] = await db.select({ email: users.email }).from(users).where(eq(users.id, site.ownerId)).limit(1);
  return owner?.email.toLowerCase() === e;
}

export type Decision = "allow" | "sign_in" | "forbidden" | "unavailable";

export async function decide(env: Pick<Bindings, "TOKEN_ENCRYPTION_KEY">, db: Db, request: Request, site: Site): Promise<Decision> {
  if (site.accessLevel === "public") return "allow";
  if (!env.TOKEN_ENCRYPTION_KEY) return "unavailable";
  const email = await viewerEmail(env, request, site);
  if (!email) return "sign_in";
  if (site.accessLevel === "gated") return "allow";
  return (await mayViewPrivate(db, site, email)) ? "allow" : "forbidden";
}
