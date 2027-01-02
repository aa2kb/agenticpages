import { describe, expect, it } from "vitest";

import { fetchHost, makeServeHarness, seedSite } from "../../support/testkit";

const HOST = "acme.agenticpages.test";
const page = (inner = "hi"): string =>
  `<!doctype html><html><head><title>t</title></head><body>${inner}</body></html>`;

describe("security headers", () => {
  it("sets nosniff and a referrer policy, and never a cookie", async () => {
    const harness = makeServeHarness();
    await seedSite(harness, { files: { "index.html": page(), "x.js": "1" } });
    for (const requestPath of ["/", "/x.js", "/missing"]) {
      const response = await fetchHost(harness, HOST, { path: requestPath });
      expect(response.headers.get("x-content-type-options"), requestPath).toBe("nosniff");
      expect(response.headers.get("referrer-policy"), requestPath).toBe(
        "strict-origin-when-cross-origin",
      );
      expect(response.headers.get("set-cookie"), requestPath).toBeNull();
    }
  });

  it("adds a sandbox CSP only when the site is sandboxed", async () => {
    const on = makeServeHarness();
    await seedSite(on, { sandbox: true });
    expect(
      (await fetchHost(on, HOST, { path: "/" })).headers.get("content-security-policy"),
    ).toMatch(/^sandbox allow-scripts/);
    const off = makeServeHarness();
    await seedSite(off);
    expect(
      (await fetchHost(off, HOST, { path: "/" })).headers.get("content-security-policy"),
    ).toBeNull();
  });
});

describe("analytics", () => {
  it("writes one datapoint for an HTML 200 without cookies or raw IPs", async () => {
    const harness = makeServeHarness();
    const { site } = await seedSite(harness, {
      analytics: true,
      files: { "index.html": page(), "a.js": "1" },
    });
    await fetchHost(harness, HOST, {
      path: "/",
      headers: {
        "cf-connecting-ip": "203.0.113.9",
        "user-agent": "UA",
        referer: "https://news.example/story",
      },
    });
    expect(harness.hits).toHaveLength(1);
    const point = harness.hits[0] as { blobs: string[]; doubles: number[] };
    expect(point.blobs.slice(0, 2)).toEqual([site.id, "/"]);
    expect(point.blobs[3]).toBe("news.example");
    expect(point.doubles).toEqual([1]);
    expect(JSON.stringify(point)).not.toContain("203.0.113.9");
    await fetchHost(harness, HOST, { path: "/a.js" });
    await fetchHost(harness, HOST, { path: "/missing" });
    await fetchHost(harness, HOST, { path: "/", method: "HEAD" });
    expect(harness.hits).toHaveLength(1);
  });

  it("writes nothing when analytics are off", async () => {
    const harness = makeServeHarness();
    await seedSite(harness, { analytics: false });
    await fetchHost(harness, HOST, { path: "/" });
    expect(harness.hits).toHaveLength(0);
  });
});

describe("PDF and PowerPoint", () => {
  it("serves a PDF default page inline", async () => {
    const harness = makeServeHarness();
    await seedSite(harness, {
      files: { "deck.pdf": new Uint8Array([37, 80, 68, 70]) },
      defaultPage: "deck.pdf",
    });
    const response = await fetchHost(harness, HOST, { path: "/" });
    expect(response.headers.get("content-type")).toBe("application/pdf");
    expect(response.headers.get("content-disposition")).toBe("inline");
  });

  it("wraps a PPTX default page in the Office viewer with a signed file link", async () => {
    const harness = makeServeHarness();
    await seedSite(harness, { files: { "deck.pptx": "PPTXBYTES" }, defaultPage: "deck.pptx" });
    const response = await fetchHost(harness, HOST, { path: "/" });
    expect(response.status).toBe(200);
    expect(response.text).toContain("view.officeapps.live.com/op/embed.aspx?src=");
    expect(response.headers.get("content-security-policy")).toContain(
      "frame-src https://view.officeapps.live.com",
    );
    const token = /__ap%2Ffile%2Fdeck\.pptx%3Ftoken%3D([^"&]+)/.exec(response.text)?.[1];
    expect(token).toMatch(/.+/);
    const file = await fetchHost(harness, HOST, {
      path: `/__ap/file?token=${decodeURIComponent(token!)}`,
    });
    expect(file.status).toBe(200);
    expect(file.text).toBe("PPTXBYTES");
    const named = await fetchHost(harness, HOST, { path: `/__ap/file/deck.pptx?token=${token}` });
    expect(named.text).toBe("PPTXBYTES");
    expect(named.headers.get("content-disposition")).toBe('inline; filename="deck.pptx"');
    expect((await fetchHost(harness, HOST, { path: "/__ap/file?token=bad" })).status).toBe(403);
    expect((await fetchHost(harness, HOST, { path: "/__ap/file" })).status).toBe(403);
  });

  it("does not accept a file token from another site", async () => {
    const harness = makeServeHarness();
    await seedSite(harness, { files: { "deck.pptx": "A" }, defaultPage: "deck.pptx" });
    await seedSite(harness, {
      subdomain: "other",
      files: { "deck.pptx": "B" },
      defaultPage: "deck.pptx",
    });
    const response = await fetchHost(harness, HOST, { path: "/" });
    const token = decodeURIComponent(/%3Ftoken%3D([^"&]+)/.exec(response.text)![1]!);
    expect(
      (await fetchHost(harness, "other.agenticpages.test", { path: `/__ap/file?token=${token}` }))
        .status,
    ).toBe(403);
  });
});

describe("internal paths", () => {
  it("answers any other /__ap path with 404", async () => {
    const harness = makeServeHarness();
    await seedSite(harness);
    expect((await fetchHost(harness, HOST, { path: "/__ap/secret" })).status).toBe(404);
  });
});
