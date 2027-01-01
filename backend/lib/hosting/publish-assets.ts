import type { files, Site } from "../../db/schema";
import { badRequest, conflict } from "../helpers/errors";
import { sha256Hex } from "../helpers/hash";
import { contentTypeFor } from "../helpers/mime";
import { blobKey } from "../services/sites";
import type { Bindings } from "../types";
import { validPath } from "./router";

type Asset = typeof files.$inferSelect;
const MAX_ASSETS = 5000;
function validateAsset(asset: Asset, entry: Asset, prefix: string): void {
  if (
    !validPath(prefix, asset.path) ||
    asset.size > 50 * 1024 * 1024 ||
    !/^[a-f0-9]{64}$/.test(asset.hash) ||
    /(?:^|\/)(?:node_modules|__MACOSX|credentials|secrets?|id_rsa|package(?:-lock)?\.json)(?:[./]|$)|\.(?:pem|key|p12|env|zip|gz|tar|7z|map|sql|bak)$/i.test(
      asset.path,
    )
  ) {
    throw badRequest("Invalid build file");
  }
  if (
    asset !== entry &&
    (!/^assets\/.+[.-][a-zA-Z0-9_-]{6,}\.[a-z0-9]+$/i.test(asset.path) ||
      /\.html?$/i.test(asset.path))
  ) {
    throw badRequest("Use content-hashed dependencies in assets/");
  }
}

async function readSource(env: Bindings, site: Site, asset: Asset): Promise<ArrayBuffer> {
  const src = await env.SITES.get(blobKey(site.id, asset.hash));
  if (!src || src.size !== asset.size) throw badRequest("Incomplete upload");
  const body = await src.arrayBuffer();
  if ((await sha256Hex(body)) !== asset.hash) throw badRequest("File checksum mismatch");
  if (
    /^(text\/|application\/(?:javascript|json))/.test(contentTypeFor(asset.path)) &&
    /-----BEGIN (?:RSA |EC )?PRIVATE KEY-----|(?:api_key|secret_key|password)\s*[:=]\s*["'][^"']{8,}/i.test(
      new TextDecoder().decode(body),
    )
  ) {
    throw badRequest("Remove credentials before publishing");
  }
  return body;
}

async function existingAsset(bucket: R2Bucket, dest: string, asset: Asset): Promise<boolean> {
  const existing = await bucket.head(dest);
  if (existing) {
    if (existing.customMetadata?.digest !== asset.hash) {
      throw conflict("Use a new asset filename for changed bytes");
    }
    return true;
  }

  return false;
}
function checkedEntry(inventory: Asset[], prefix: string): Asset {
  const entry = inventory.find((f) => f.path === "index.html");
  if (
    !entry ||
    inventory.length > MAX_ASSETS ||
    inventory.reduce((n, f) => n + f.size, 0) > 256 * 1024 * 1024
  ) {
    throw badRequest("Use a root index.html and a build under 256 MB");
  }

  // Validate the complete input before changing any public object. Re-read by digest
  // during publishing so a large build never needs to fit in memory as a whole.
  for (const asset of inventory) validateAsset(asset, entry, prefix);
  return entry;
}
/** Validate a complete build before writing dependencies, then conditionally replace its entry point. */

export async function publishAssets(
  env: Bindings,
  site: Site,
  { bucket, prefix, inventory }: { bucket: R2Bucket; prefix: string; inventory: Asset[] },
): Promise<void> {
  const key = `${prefix}index.html`;

  const entry = checkedEntry(inventory, prefix);
  for (const asset of inventory) await readSource(env, site, asset);
  const before = await bucket.head(key);
  for (const asset of [...inventory.filter((candidate) => candidate !== entry), entry]) {
    const dest = prefix + asset.path;

    if (asset !== entry && (await existingAsset(bucket, dest, asset))) continue;
    const body = await readSource(env, site, asset);
    const saved = await bucket.put(dest, body, {
      onlyIf: asset === entry && before ? { etagMatches: before.etag } : { etagDoesNotMatch: "*" },
      sha256: asset.hash,
      customMetadata:
        asset === entry ? { digest: asset.hash } : { digest: asset.hash, immutable: "1" },
      httpMetadata: { contentType: contentTypeFor(asset.path) },
    });
    if (!saved) throw conflict("Conflicting publish");
  }
}
