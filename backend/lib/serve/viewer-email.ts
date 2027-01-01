/**
 * Who may see a site. `public` is open. `gated` needs a verified email. Every other level needs a verified email
 * that has a role on the page (see lib/services/permissions.ts). The proof is a signed cookie that belongs to exactly one host.
 */

import type { Site } from "../../db/schema";
import type { Bindings } from "../types";
import { viewerProof } from "./viewer-proof";

/** Read the verified address for this site from its viewer cookie. */
export async function viewerEmail(
  env: Pick<Bindings, "TOKEN_ENCRYPTION_KEY">,
  request: Request,
  site: Site,
): Promise<string | null> {
  const proof = await viewerProof(env, request, site);
  return proof?.em ?? null;
}
