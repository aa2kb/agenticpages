function isCache(value: unknown): value is Cache {
  return typeof value === "object" && value !== null && "match" in value && "put" in value;
}

/** The cache near the reader. There is none outside Cloudflare, such as in tests. */
export function openEdgeCache(): Cache | undefined {
  if (typeof caches === "undefined" || !("default" in caches)) return undefined;
  return isCache(caches.default) ? caches.default : undefined;
}
