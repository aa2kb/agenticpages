import type { FileRow } from "../../db/schema";
import { logFailure } from "../helpers/log-failure";
import { paused } from "../helpers/read-only";
import type { Delivery } from "./delivery";
import { openEdgeCache } from "./open-edge-cache";

const MAX_CACHE_BYTES = 5 * 1024 * 1024;

/** Bytes of a blob. The Cache API keeps small ones near the edge: blobs are named by their hash, so they never go stale. */

export async function blobBody(
  { env, ctx, site }: Delivery,
  file: FileRow,
): Promise<ReadableStream | null> {
  const key = `s/${site.id}/${file.hash}`;
  const cache = openEdgeCache();
  const cacheKey = `https://blobs.internal/${site.id}/${file.hash}`;
  if (cache) {
    const hit = await cache.match(cacheKey);
    if (hit?.body) return hit.body;
  }
  const storedObject = await env.SITES.get(key);
  if (!storedObject) return null;
  if (!paused(env) && cache && file.size <= MAX_CACHE_BYTES) {
    const [clientStream, cacheStream] = storedObject.body.tee();
    ctx.waitUntil(
      (async () => {
        try {
          await cache.put(
            cacheKey,
            new Response(cacheStream, {
              headers: {
                "cache-control": "public, max-age=31536000, immutable",
                "content-length": String(file.size),
              },
            }),
          );
        } catch (error) {
          logFailure("site.cache_file")(error);
        }
      })(),
    );
    return clientStream;
  }
  return storedObject.body;
}
