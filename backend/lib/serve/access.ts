/**
 * Who may see a site. `public` is open. `gated` needs a verified email. Every other level needs a verified email
 * that has a role on the page (see lib/services/permissions.ts). The proof is a signed cookie that belongs to exactly one host.
 */

import type { Site } from "../../db/schema";
import type { Db } from "../helpers/db";
import type { Bindings } from "../types";
import { mayViewPrivate } from "./may-view-private";
import { validInviteSession } from "./valid-invite-session";
import { viewerProof } from "./viewer-proof";

export type Decision = "allow" | "sign_in" | "forbidden" | "unavailable";

/** Decide whether this request can open the site or needs to sign in. */
export async function decide(
  env: Pick<Bindings, "TOKEN_ENCRYPTION_KEY">,
  db: Db,

  { request, site }: { request: Request; site: Site },
): Promise<Decision> {
  if (site.accessLevel === "public") return "allow";
  if (!env.TOKEN_ENCRYPTION_KEY) return "unavailable";
  const proof = await viewerProof(env, request, site);
  if (proof?.inviteSession) {
    return (await validInviteSession(db, site, { email: proof.em, digest: proof.inviteSession }))
      ? "allow"
      : "sign_in";
  }
  const email = proof?.em;
  if (!email) return "sign_in";
  if (site.accessLevel === "gated") return "allow";
  return (await mayViewPrivate(db, site, email)) ? "allow" : "forbidden";
}

export { clearViewerCookie } from "./clear-viewer-cookie";
export { isHttps } from "./is-https";
export { mayViewPrivate } from "./may-view-private";
export { readCookie } from "./read-cookie";
export { viewerCookieName } from "./viewer-cookie-name";
export { viewerProof } from "./viewer-proof";

export { validInviteSession } from "./valid-invite-session";
export { viewerCookie } from "./viewer-cookie";
export { viewerEmail } from "./viewer-email";
