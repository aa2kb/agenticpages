import type { Db } from "../helpers/db";
import type { Bindings } from "../types";
import { knownBlobs } from "./known-blobs";
import { blobKey } from "./sites";

/** Deletes the bytes from R2 when no version of the site uses them any more. */
export async function collectBlob(
  env: Pick<Bindings, "SITES">,
  db: Db,

  { siteId, hash }: { siteId: string; hash: string },
): Promise<void> {
  const still = await knownBlobs(db, siteId, [hash]);
  if (!still.has(hash)) await env.SITES.delete(blobKey(siteId, hash));
}
