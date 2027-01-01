import type { Fetched, ServeHarness } from "./testkit";
import { fetchHost } from "./testkit";

const HOST = "acme.agenticpages.test";

/** Send a gate action using the same origin as the gated site. */
export const postAction = (
  harness: ServeHarness,
  { action, extra = {} }: { action: string; extra?: Record<string, string> },
  json: unknown,
): Promise<Fetched> =>
  fetchHost(harness, HOST, {
    path: `/__ap/gate/${action}`,
    method: "POST",
    body: JSON.stringify(json),
    headers: {
      "content-type": "application/json",
      origin: `https://${HOST}`,
      "cf-connecting-ip": "198.51.100.1",
      ...extra,
    },
  });
