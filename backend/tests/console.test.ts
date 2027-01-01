import { describe, expect, it } from "vitest";

import { consoleConfig } from "../lib/console";
import { handleRequest } from "../lib/handle";
import type { Bindings } from "../lib/types";
import { makeEnv } from "./support/env";

const anyString: unknown = expect.any(String);

const INDEX =
  '<!doctype html><html><head><meta name="robots" content="noindex"></head><body><div id="root"></div></body></html>';

/** A fake static-assets binding holding a built console. */
function fakeAssets(files: Record<string, { body: string; type: string }>) {
  const seen: string[] = [];
  const fetcher = {
    fetch: async (req: Request) => {
      const p = new URL(req.url).pathname;
      seen.push(p);
      const f = files[p];
      return f
        ? new Response(f.body, { headers: { "content-type": f.type } })
        : new Response("missing", { status: 404 });
    },
  };
  return { fetcher: fetcher as unknown as Fetcher, seen };
}

const BUILT = {
  "/_console/": { body: INDEX, type: "text/html; charset=utf-8" },
  "/_console/index.html": { body: INDEX, type: "text/html; charset=utf-8" },
  "/_console/assets/app-abc123.js": { body: "console.log(1)", type: "text/javascript" },
};

const ctx = { waitUntil: () => {}, passThroughOnException: () => {}, props: {} };

function setup(
  extra: Partial<Bindings> = {},
  files: Record<string, { body: string; type: string }> = BUILT,
) {
  const assets = fakeAssets(files);
  const { env } = makeEnv({ ASSETS: assets.fetcher, ...extra });
  const get = (url: string, init?: RequestInit) => handleRequest(new Request(url, init), env, ctx);
  return { env, get, seen: assets.seen };
}

describe("console on the app host", () => {
  it("serves the SPA index for a deep link, not cached and not indexed", async () => {
    const { get } = setup();
    const res = await get("https://app.agenticpages.test/sites/abc");
    expect(res).not.toBeNull();
    expect(res!.status).toBe(200);
    expect(res!.headers.get("content-type")).toContain("text/html");
    expect(res!.headers.get("cache-control")).toBe("no-cache");
    expect(res!.headers.get("x-robots-tag")).toContain("noindex");
    expect(await res!.text()).toContain('id="root"');
  });

  it("serves the index for the root and for HEAD", async () => {
    const { get } = setup();
    expect((await get("https://app.agenticpages.test/"))!.status).toBe(200);
    expect((await get("https://app.agenticpages.test/keys", { method: "HEAD" }))!.status).toBe(200);
  });

  it("caches hashed assets for a year", async () => {
    const { get } = setup();
    const res = await get("https://app.agenticpages.test/_console/assets/app-abc123.js");
    expect(res!.status).toBe(200);
    expect(res!.headers.get("cache-control")).toBe("public, max-age=31536000, immutable");
  });

  it("answers 404 for a missing asset instead of the index", async () => {
    const { get } = setup();
    const res = await get("https://app.agenticpages.test/_console/assets/gone-000.js");
    expect(res!.status).toBe(404);
  });

  it("falls through to Void when the console was not built", async () => {
    const { get } = setup({}, {});
    expect(await get("https://app.agenticpages.test/sites")).toBeNull();
  });

  it("serves /config.json with public values only", async () => {
    const { get } = setup({
      CLERK_PUBLISHABLE_KEY: "pk_test_abc",
      CLERK_SECRET_KEY: "sk_test_secret",
    });
    const res = await get("https://app.agenticpages.test/config.json");
    expect(res!.status).toBe(200);
    expect(res!.headers.get("cache-control")).toBe("no-store");
    const body = await res!.text();
    expect(JSON.parse(body)).toEqual({
      clerkPublishableKey: "pk_test_abc",
      apiUrl: anyString,
      appUrl: anyString,
      publicUrl: anyString,
    });
    expect(body).not.toContain("sk_");
  });

  it("never serves a secret pasted as the publishable key", () => {
    const { env } = makeEnv({ CLERK_PUBLISHABLE_KEY: "sk_live_oops" });
    expect(consoleConfig(env).clerkPublishableKey).toBe("");
  });

  it("serves the logo files instead of the SPA index", async () => {
    const { get } = setup(
      {},
      {
        ...BUILT,
        "/favicon.svg": { body: "<svg/>", type: "image/svg+xml" },
        "/brand/mark.svg": { body: "<svg/>", type: "image/svg+xml" },
      },
    );
    const fav = await get("https://app.agenticpages.test/favicon.svg");
    expect(fav!.status).toBe(200);
    expect(fav!.headers.get("content-type")).toBe("image/svg+xml");
    expect(fav!.headers.get("cache-control")).toBe("public, max-age=86400");
    expect((await get("https://app.agenticpages.test/brand/mark.svg"))!.status).toBe(200);
    expect((await get("https://app.agenticpages.test/apple-touch-icon.png"))!.status).toBe(404);
  });

  it("keeps crawlers out", async () => {
    const { get } = setup();
    const res = await get("https://app.agenticpages.test/robots.txt");
    expect(await res!.text()).toContain("Disallow: /");
  });

  it("still serves the API on the app host", async () => {
    const { get } = setup();
    const res = await get("https://app.agenticpages.test/api/health");
    expect(res!.status).toBe(200);
    expect(res!.headers.get("content-type")).toContain("application/json");
  });

  it("does not touch POST requests", async () => {
    const { get } = setup();
    expect(await get("https://app.agenticpages.test/sites", { method: "POST" })).toBeNull();
  });
});

describe("other hosts are unaffected", () => {
  it("leaves apex pages to Void", async () => {
    const { get, seen } = setup();
    expect(await get("https://agenticpages.test/pricing")).toBeNull();
    expect(seen.some((p) => p.startsWith("/_console"))).toBe(false);
  });

  it("sends removed docs pages to their section with a 301", async () => {
    const { get } = setup();
    for (const [from, to] of [
      ["/docs/injection", "/docs"],
      ["/docs/injection/", "/docs"],
      ["/docs/cli/injection", "/docs/cli"],
    ]) {
      const res = await get(`https://agenticpages.test${from}`);
      expect(res!.status, from).toBe(301);
      expect(res!.headers.get("location"), from).toBe(`https://agenticpages.test${to}`);
    }
    expect(await get("https://agenticpages.test/docs/domains")).toBeNull();
  });

  it("answers a real 404 for /app and everything under it on the apex and the app host, with no redirect", async () => {
    const { get } = setup();
    for (const base of ["https://agenticpages.test", "https://app.agenticpages.test"]) {
      for (const path of [
        "/app",
        "/app/",
        "/app/sites",
        "/app/dashboard",
        "/app/pages/abc/files?tab=1",
        "/app/sign-in",
        "/APP/",
      ]) {
        const res = await get(`${base}${path}`);
        expect(res!.status, base + path).toBe(404);
        expect(res!.headers.get("location"), base + path).toBeNull();
        expect(res!.headers.get("x-robots-tag"), base + path).toContain("noindex");
        expect(await res!.text(), base + path).not.toContain('id="root"');
      }
      expect((await get(`${base}/app/`, { method: "HEAD" }))!.status).toBe(404);
    }
    // Paths that only start with the letters stay where they are.
    expect(await get("https://agenticpages.test/apps")).toBeNull();
    expect((await get("https://app.agenticpages.test/application"))!.status).toBe(200);
  });

  it("leaves /app on user sites alone", async () => {
    const { get } = setup();
    const res = await get("https://nosuchsite.agenticpages.test/app");
    expect(res!.headers.get("x-robots-tag") ?? "").not.toContain("nofollow");
    expect(await res!.text()).not.toBe("Not found");
  });

  it("serves user sites from the site server, not the console", async () => {
    const { get } = setup();
    const res = await get("https://nosuchsite.agenticpages.test/sites/abc");
    expect(res).not.toBeNull();
    expect(await res!.text()).not.toContain('id="root"');
  });
});
