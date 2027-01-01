import type { Site } from "../../db/schema";
import { verifyToken } from "../helpers/hash";
import { viewerClaims } from "../helpers/token-claims";
import type { ViewerClaims } from "../helpers/token-claims";
import type { Bindings } from "../types";
import { isHttps } from "./is-https";
import { readCookie } from "./read-cookie";
import { viewerCookieName } from "./viewer-cookie-name";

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
