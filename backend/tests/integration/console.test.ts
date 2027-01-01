import { describe, expect, it } from "vitest";

import { consoleConfig } from "../../lib/console";
import { createConsoleFixture, BUILT } from "../support/console-fixture";
import { makeEnv } from "../support/env";

const anyString: unknown = expect.any(String);
describe("console on the app host", () => {
  it("serves the SPA index for a deep link, not cached and not indexed", async () => {
    const { get } = createConsoleFixture();
    const res = await get("https://app.agenticpages.test/sites/abc");
    expect(res).not.toBeNull();
    expect(res!.status).toBe(200);
    expect(res!.headers.get("content-type")).toContain("text/html");
    expect(res!.headers.get("cache-control")).toBe("no-cache");
    expect(res!.headers.get("x-robots-tag")).toContain("noindex");
    expect(await res!.text()).toContain('id="root"');
  });

  it("serves the index for the root and for HEAD", async () => {
    const { get } = createConsoleFixture();
    expect((await get("https://app.agenticpages.test/"))!.status).toBe(200);
    expect((await get("https://app.agenticpages.test/keys", { method: "HEAD" }))!.status).toBe(200);
  });

  it("caches hashed assets for a year", async () => {
    const { get } = createConsoleFixture();
    const res = await get("https://app.agenticpages.test/_console/assets/app-abc123.js");
    expect(res!.status).toBe(200);
    expect(res!.headers.get("cache-control")).toBe("public, max-age=31536000, immutable");
  });

  it("answers 404 for a missing asset instead of the index", async () => {
    const { get } = createConsoleFixture();
    const res = await get("https://app.agenticpages.test/_console/assets/gone-000.js");
    expect(res!.status).toBe(404);
  });

  it("falls through to Void when the console was not built", async () => {
    const { get } = createConsoleFixture({}, {});
    expect(await get("https://app.agenticpages.test/sites")).toBeNull();
  });
});
describe("console configuration and artwork", () => {
  it("serves /config.json with public values only", async () => {
    const { get } = createConsoleFixture({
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
    const { get } = createConsoleFixture(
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
});
describe("console request boundaries", () => {
  it("keeps crawlers out", async () => {
    const { get } = createConsoleFixture();
    const res = await get("https://app.agenticpages.test/robots.txt");
    expect(await res!.text()).toContain("Disallow: /");
  });

  it("still serves the API on the app host", async () => {
    const { get } = createConsoleFixture();
    const res = await get("https://app.agenticpages.test/api/health");
    expect(res!.status).toBe(200);
    expect(res!.headers.get("content-type")).toContain("application/json");
  });

  it("does not touch POST requests", async () => {
    const { get } = createConsoleFixture();
    expect(await get("https://app.agenticpages.test/sites", { method: "POST" })).toBeNull();
  });
});
