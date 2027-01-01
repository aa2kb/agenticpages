import { describe, expect, it } from "vitest";

import { createConsoleFixture } from "../support/console-fixture";

describe("other hosts are unaffected", () => {
  it("leaves apex pages to Void", async () => {
    const { get, seen } = createConsoleFixture();
    expect(await get("https://agenticpages.test/pricing")).toBeNull();
    expect(seen.some((p) => p.startsWith("/_console"))).toBe(false);
  });

  it("sends removed docs pages to their section with a 301", async () => {
    const { get } = createConsoleFixture();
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
    const { get } = createConsoleFixture();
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
});
describe("user site isolation", () => {
  it("leaves /app on user sites alone", async () => {
    const { get } = createConsoleFixture();
    const res = await get("https://nosuchsite.agenticpages.test/app");
    expect(res!.headers.get("x-robots-tag") ?? "").not.toContain("nofollow");
    expect(await res!.text()).not.toBe("Not found");
  });

  it("serves user sites from the site server, not the console", async () => {
    const { get } = createConsoleFixture();
    const res = await get("https://nosuchsite.agenticpages.test/sites/abc");
    expect(res).not.toBeNull();
    expect(await res!.text()).not.toContain('id="root"');
  });
});
