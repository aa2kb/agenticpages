/**
 * Who may see a site. `public` is open. `gated` needs a verified email. Every other level needs a verified email
 * that has a role on the page (see lib/services/permissions.ts). The proof is a signed cookie that belongs to exactly one host.
 */

import type { Site } from "../../db/schema";
import { signToken } from "../helpers/hash";
import type { ViewerClaims } from "../helpers/token-claims";
import type { Bindings } from "../types";
import { isHttps } from "./is-https";
import { viewerCookieName } from "./viewer-cookie-name";

const SECONDS_PER_DAY = 86_400;
const DAY_MS = 86_400_000;
const VIEWER_DAYS = 30;

/** Sign a site-specific viewer cookie for this address. */
export async function viewerCookie(
  env: Pick<Bindings, "TOKEN_ENCRYPTION_KEY">,
  request: Request,

  {
    site,
    email,
    challenge,
    inviteSession,
  }: {
    site: Site;
    email: string;
    challenge?: string | undefined;
    inviteSession?: string | undefined;
  },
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
    exp: Date.now() + VIEWER_DAYS * DAY_MS,
  } satisfies ViewerClaims);
  return `${viewerCookieName(https)}=${token}; Path=/; Max-Age=${VIEWER_DAYS * SECONDS_PER_DAY}; HttpOnly; SameSite=Lax${https ? "; Secure" : ""}`;
}
