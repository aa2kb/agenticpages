import { verifyToken } from "../helpers/hash";
import { uploadClaims } from "../helpers/token-claims";
import type { UploadTarget } from "./sign-upload-token";

/** True when the token was issued for exactly this site, version and path and has not expired. */
export async function uploadTokenAllows(
  secret: string | undefined,
  token: string | undefined,
  target: UploadTarget,
): Promise<boolean> {
  if (secret === undefined || secret === "" || token === undefined) return false;
  const claims = await verifyToken(secret, token, uploadClaims);
  return claims?.s === target.siteId && claims.v === target.version && claims.p === target.path;
}
