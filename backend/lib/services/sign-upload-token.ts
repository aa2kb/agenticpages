import { signToken } from "../helpers/hash";
import type { UploadClaims } from "../helpers/token-claims";

/** How long an upload link works. */
const LIFETIME_MS = 3_600_000;

/** The one file that a token lets someone upload. */
export type UploadTarget = {
  readonly path: string;
  readonly siteId: string;
  readonly version: number;
};

/** A token for the upload of exactly this file. */
export async function signUploadToken(secret: string, target: UploadTarget): Promise<string> {
  const claims: UploadClaims = {
    s: target.siteId,
    v: target.version,
    p: target.path,
    exp: Date.now() + LIFETIME_MS,
  };
  return signToken(secret, claims);
}
