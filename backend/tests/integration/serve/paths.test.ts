import { describe, expect, it } from "vitest";

import { fetchHost, makeServeHarness, seedSite } from "../../support/testkit";

const HOST = "acme.agenticpages.test";
const page = (inner = "hi"): string =>
  `<!doctype html><html><head><title>t</title></head><body>${inner}</body></html>`;

it("serves the default page, exact files, .html fallback and directory indexes", async () => {
  const harness = makeServeHarness();
  await seedSite(harness, {
    files: {
      "index.html": page("home"),
      "about.html": page("about"),
      "docs/index.html": page("docs"),
      "app.js": "console.log(1)",
      "style.css": "a{}",
    },
  });
  expect((await fetchHost(harness, HOST, { path: "/" })).text).toContain("home");
  expect((await fetchHost(harness, HOST, { path: "/about" })).text).toContain("about");
  expect((await fetchHost(harness, HOST, { path: "/about.html" })).text).toContain("about");
  expect((await fetchHost(harness, HOST, { path: "/docs/" })).text).toContain("docs");
  const js = await fetchHost(harness, HOST, { path: "/app.js" });
  expect(js.headers.get("content-type")).toBe("text/javascript; charset=utf-8");
  expect((await fetchHost(harness, HOST, { path: "/style.css" })).headers.get("content-type")).toBe(
    "text/css; charset=utf-8",
  );
});

it("redirects a folder without its trailing slash and never lists directories", async () => {
  const harness = makeServeHarness();
  await seedSite(harness, {
    files: { "index.html": page(), "docs/index.html": page("docs"), "docs/a.txt": "a" },
  });
  const response = await fetchHost(harness, HOST, { path: "/docs?x=1" });
  expect(response.status).toBe(301);
  expect(response.headers.get("location")).toBe("/docs/?x=1");
  expect((await fetchHost(harness, HOST, { path: "/docs/a.txt/" })).status).toBe(404);
  const noIndex = makeServeHarness();
  await seedSite(noIndex, { files: { "index.html": page(), "assets/a.txt": "a" } });
  expect((await fetchHost(noIndex, HOST, { path: "/assets/" })).status).toBe(404);
});

it("uses the default page from the version, then index.html", async () => {
  const harness = makeServeHarness();
  await seedSite(harness, {
    files: { "start.html": page("start"), "index.html": page("index") },
    defaultPage: "start.html",
  });
  expect((await fetchHost(harness, HOST, { path: "/" })).text).toContain("start");
});

it("answers an unknown path with the site's own 404.html, or the branded 404", async () => {
  const own = makeServeHarness();
  await seedSite(own, { files: { "index.html": page(), "404.html": page("custom missing") } });
  const response = await fetchHost(own, HOST, { path: "/nope" });
  expect(response.status).toBe(404);
  expect(response.text).toContain("custom missing");

  const plain = makeServeHarness();
  await seedSite(plain);
  const second = await fetchHost(plain, HOST, { path: "/nope" });
  expect(second.status).toBe(404);
  expect(second.text).toContain("Page not found");
  expect(second.headers.get("cache-control")).toBe("no-store");
});

it("rejects path tricks with a 404 or 400, never a file", async () => {
  const harness = makeServeHarness();
  await seedSite(harness, { files: { "index.html": page(), ".env": "SECRET" } });
  for (const requestPath of ["/../etc/passwd", "/%2e%2e/x", "/%00", "/.env"]) {
    const response = await fetchHost(harness, HOST, { path: requestPath });
    expect([400, 404], requestPath).toContain(response.status);
    expect(response.text).not.toContain("SECRET");
  }
  expect((await fetchHost(harness, HOST, { path: "/%E0%A4%A" })).status).toBe(400);
});

it("shows the nothing-published page for a site without an active version", async () => {
  const harness = makeServeHarness();
  await seedSite(harness, { noVersion: true });
  const response = await fetchHost(harness, HOST, { path: "/" });
  expect(response.status).toBe(404);
  expect(response.text).toContain("Nothing published yet");
});

it("answers other methods with 405", async () => {
  const harness = makeServeHarness();
  await seedSite(harness);
  const response = await fetchHost(harness, HOST, { path: "/", method: "POST", body: "x" });
  expect(response.status).toBe(405);
  expect(response.headers.get("allow")).toBe("GET, HEAD");
});
describe("caching, conditional and range requests", () => {
  it("sends a strong ETag and answers 304", async () => {
    const harness = makeServeHarness();
    await seedSite(harness);
    const first = await fetchHost(harness, HOST, { path: "/" });
    const etag = first.headers.get("etag")!;
    expect(etag).toMatch(/^"[0-9a-f]{64}"$/);
    expect(first.headers.get("cache-control")).toBe("public, no-cache");
    const again = await fetchHost(harness, HOST, { path: "/", headers: { "if-none-match": etag } });
    expect(again.status).toBe(304);
    expect(again.text).toBe("");
    expect(
      (await fetchHost(harness, HOST, { path: "/", headers: { "if-none-match": '"other"' } }))
        .status,
    ).toBe(200);
  });

  it("HEAD returns the headers without a body", async () => {
    const harness = makeServeHarness();
    await seedSite(harness);
    const response = await fetchHost(harness, HOST, { path: "/", method: "HEAD" });
    expect(response.status).toBe(200);
    expect(Number(response.headers.get("content-length"))).toBeGreaterThan(0);
    expect(response.text).toBe("");
  });

  it("supports byte ranges, open ranges, suffix ranges and rejects bad ones", async () => {
    const harness = makeServeHarness();
    await seedSite(harness, { files: { "index.html": page(), "data.txt": "0123456789" } });
    const first = await fetchHost(harness, HOST, {
      path: "/data.txt",
      headers: { range: "bytes=2-4" },
    });
    expect(first.status).toBe(206);
    expect(first.text).toBe("234");
    expect(first.headers.get("content-range")).toBe("bytes 2-4/10");
    expect(
      (await fetchHost(harness, HOST, { path: "/data.txt", headers: { range: "bytes=7-" } })).text,
    ).toBe("789");
    expect(
      (await fetchHost(harness, HOST, { path: "/data.txt", headers: { range: "bytes=-3" } })).text,
    ).toBe("789");
    const bad = await fetchHost(harness, HOST, {
      path: "/data.txt",
      headers: { range: "bytes=50-60" },
    });
    expect(bad.status).toBe(416);
    expect(bad.headers.get("content-range")).toBe("bytes */10");
  });
});
