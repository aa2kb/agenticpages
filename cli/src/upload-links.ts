import { MAX_FILES_PER_REQUEST } from "./files";
import { publishReplies } from "./replies/publish";
import type { Ctx } from "./types";

/** Ask for signed URLs in batches. Repeating the request does not upload a file. */
export async function uploadLinks(
  ctx: Ctx,
  base: string,
  missing: readonly { path: string }[],
): Promise<ReadonlyMap<string, string>> {
  const links = new Map<string, string>();
  for (let offset = 0; offset < missing.length; offset += MAX_FILES_PER_REQUEST) {
    const chunk = missing.slice(offset, offset + MAX_FILES_PER_REQUEST);
    const signed = await ctx.api.request("POST", `${base}/presign`, {
      check: publishReplies.presign,
      json: { files: chunk.map(({ path }) => ({ path })) },
      idempotent: true,
    });
    for (const { path, url } of signed.urls) links.set(path, url);
  }
  return links;
}
