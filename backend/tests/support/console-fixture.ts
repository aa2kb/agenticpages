import { handleRequest } from "../../lib/handle";
import type { Bindings } from "../../lib/types";
import { makeEnv } from "./env";

const INDEX =
  '<!doctype html><html><head><meta name="robots" content="noindex"></head><body><div id="root"></div></body></html>';

/** A fake static-assets binding holding a built console. */
function fakeAssets(files: Record<string, { body: string; type: string }>): {
  fetcher: Fetcher;
  seen: string[];
} {
  const seen: string[] = [];
  const fetcher = {
    fetch: async (req: Request) => {
      const requestPath = new URL(req.url).pathname;
      seen.push(requestPath);
      const file = files[requestPath];
      return file
        ? new Response(file.body, { headers: { "content-type": file.type } })
        : new Response("missing", { status: 404 });
    },
  };
  return { fetcher: fetcher as unknown as Fetcher, seen };
}

export const BUILT = {
  "/_console/": { body: INDEX, type: "text/html; charset=utf-8" },
  "/_console/index.html": { body: INDEX, type: "text/html; charset=utf-8" },
  "/_console/assets/app-abc123.js": { body: "console.log(1)", type: "text/javascript" },
};

const ctx = { waitUntil: () => {}, passThroughOnException: () => {}, props: {} };

/** Build an isolated console Worker with a static asset response log. */
export function createConsoleFixture(
  extra: Partial<Bindings> = {},
  files: Record<string, { body: string; type: string }> = BUILT,
): {
  env: Bindings;
  get: (url: string, init?: RequestInit) => Promise<Response | null>;
  seen: string[];
} {
  const assets = fakeAssets(files);
  const { env } = makeEnv({ ASSETS: assets.fetcher, ...extra });
  const getResource = (url: string, init?: RequestInit): Promise<Response | null> =>
    handleRequest(new Request(url, init), env, ctx);
  return { env, get: getResource, seen: assets.seen };
}
