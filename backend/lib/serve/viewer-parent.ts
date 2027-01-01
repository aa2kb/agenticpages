import type { Site } from "../../db/schema";
import { verifyToken } from "../helpers/hash";
import { viewerShellClaims } from "../helpers/token-claims";
import type { Bindings } from "../types";

/** Verify the viewer proof and resolve its trusted parent origin. */
export async function viewerParent(
  env: Bindings,
  site: Site,
  proof: string,
): Promise<string | null> {
  if (!env.TOKEN_ENCRYPTION_KEY) return null;
  const shell = await verifyToken(env.TOKEN_ENCRYPTION_KEY, proof, viewerShellClaims);
  return shell?.t === "viewer-shell" && shell.sid === site.id && shell.ep === site.viewerEpoch
    ? shell.host
    : null;
}
