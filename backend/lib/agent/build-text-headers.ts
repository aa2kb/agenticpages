import { SHORT_CACHE } from "./short-cache";

/** The headers of a text that any website or agent may read. */
export function buildTextHeaders(type: string): Record<string, string> {
  return {
    "content-type": `${type}; charset=utf-8`,
    "cache-control": SHORT_CACHE,
    "access-control-allow-origin": "*",
    "x-content-type-options": "nosniff",
  };
}
