import { expect, it } from "vitest";

import { addDomain, fetchHost, makeServeHarness, seedSite } from "../../support/testkit";

const HOST = "acme.agenticpages.test";
const page = (inner = "hi"): string =>
  `<!doctype html><html><head><title>t</title></head><body>${inner}</body></html>`;

it("answers reserved labels and unknown sites with the branded 404", async () => {
  const harness = makeServeHarness();
  await seedSite(harness);
  for (const host of [
    "admin.agenticpages.test",
    "api.agenticpages.test",
    "nobody.agenticpages.test",
  ]) {
    const response = await fetchHost(harness, host, { path: "/" });
    expect(response.status, host).toBe(404);
    expect(response.text).toContain("Page not found");
  }
});

it("answers a reserved label even when a site row has that subdomain", async () => {
  const harness = makeServeHarness();
  await seedSite(harness, { subdomain: "mail" });
  expect((await fetchHost(harness, "mail.agenticpages.test", { path: "/" })).status).toBe(404);
});

it("does not serve a deleted site", async () => {
  const harness = makeServeHarness();
  await seedSite(harness, { status: "deleted" });
  expect((await fetchHost(harness, HOST, { path: "/" })).status).toBe(404);
});

it("serves a custom host only when it is approved, active and not removed", async () => {
  const harness = makeServeHarness();
  const { site } = await seedSite(harness);
  await addDomain(harness, site.id, { hostname: "www.customer.example" });
  await addDomain(harness, site.id, {
    hostname: "pending.customer.example",
    approvalStatus: "pending_approval",
  });
  await addDomain(harness, site.id, { hostname: "dns.customer.example", dnsStatus: "pending" });
  await addDomain(harness, site.id, { hostname: "ssl.customer.example", sslStatus: "pending" });
  await addDomain(harness, site.id, { hostname: "gone.customer.example", deletedByUser: true });
  expect((await fetchHost(harness, "www.customer.example", { path: "/" })).text).toContain("hello");
  for (const host of [
    "pending.customer.example",
    "dns.customer.example",
    "ssl.customer.example",
    "gone.customer.example",
    "unknown.customer.example",
  ]) {
    expect((await fetchHost(harness, host, { path: "/" })).status, host).toBe(404);
  }
});

it("serves a platform alias from the domains table", async () => {
  const harness = makeServeHarness();
  const { site } = await seedSite(harness);
  await addDomain(harness, site.id, { hostname: "alias.agenticpages.test" });
  expect((await fetchHost(harness, "alias.agenticpages.test", { path: "/" })).text).toContain(
    "hello",
  );
});

it("is case-insensitive on the host", async () => {
  const harness = makeServeHarness();
  await seedSite(harness);
  expect((await fetchHost(harness, "ACME.AgenticPages.test", { path: "/" })).status).toBe(200);
});
const nav = { "sec-fetch-dest": "document", "sec-fetch-mode": "navigate" };
const framed = { "sec-fetch-dest": "iframe", "sec-fetch-mode": "navigate" };

it("serves standalone files without redirecting to the app", async () => {
  const harness = makeServeHarness();
  await seedSite(harness, { files: { "index.html": page(), "deck.pdf": "x" } });
  const response = await fetchHost(harness, HOST, { path: "/slides/2?x=1", headers: nav });
  expect(response.status).toBe(404);
  expect(response.headers.has("location")).toBe(false);
  // Files, scripts and the raw escape hatch are served as they are.
  expect((await fetchHost(harness, HOST, { path: "/deck.pdf", headers: nav })).status).toBe(200);
  expect((await fetchHost(harness, HOST, { path: "/?ap_raw=1", headers: nav })).status).toBe(200);
  expect((await fetchHost(harness, HOST, { path: "/" })).status).toBe(200);
});

it("checks access for direct and frame requests on standalone custom domains", async () => {
  const harness = makeServeHarness();
  const { site } = await seedSite(harness, { access: "private" });
  const custom = "docs.example.org";
  await addDomain(harness, site.id, { hostname: custom });
  await addDomain(harness, site.id, { hostname: "pending.example.org", dnsStatus: "pending" });
  const opened = await fetchHost(harness, custom, { path: "/", headers: nav });
  expect(opened.status).toBe(401);
  expect(opened.headers.has("location")).toBe(false);
  expect((await fetchHost(harness, custom, { path: "/", headers: framed })).status).toBe(401);
  expect(
    (await fetchHost(harness, "pending.example.org", { path: "/", headers: nav })).status,
  ).toBe(404);
});

it("explains a missing home page without listing data files or replacing a custom 404", async () => {
  const harness = makeServeHarness();
  await seedSite(harness, { files: { "private-name.json": "sample" } });
  const home = await fetchHost(harness, HOST, { path: "/", headers: framed });
  expect(home.status).toBe(404);
  expect(home.text).toContain("No home page published");
  expect(home.text).not.toContain("private-name");
  expect((await fetchHost(harness, HOST, { path: "/missing", headers: framed })).text).toContain(
    "Page not found",
  );
  const own = makeServeHarness();
  await seedSite(own, { files: { "404.html": page("custom missing") } });
  expect((await fetchHost(own, HOST, { path: "/", headers: framed })).text).toContain(
    "custom missing",
  );
});

it("adds the frame script only to HTML loaded in a frame, with its own ETag", async () => {
  const harness = makeServeHarness();
  await seedSite(harness, { files: { "index.html": page("x"), "a.txt": "</body>" } });
  const plain = await fetchHost(harness, HOST, { path: "/" });
  expect(plain.text).not.toContain("/__ap/frame.js");
  const inFrame = await fetchHost(harness, HOST, { path: "/", headers: framed });
  expect(inFrame.status).toBe(200);
  expect(inFrame.text.indexOf("/__ap/frame.js")).toBeLessThan(inFrame.text.indexOf("</body>"));
  expect(inFrame.headers.get("etag")).not.toBe(plain.headers.get("etag"));
  expect(inFrame.headers.get("vary")).toContain("sec-fetch-dest");
  expect((await fetchHost(harness, HOST, { path: "/a.txt", headers: framed })).text).toBe(
    "</body>",
  );
});

it("serves the frame script, which only talks to the app", async () => {
  const harness = makeServeHarness();
  await seedSite(harness);
  const response = await fetchHost(harness, HOST, { path: "/__ap/frame.js" });
  expect(response.status).toBe(200);
  expect(response.headers.get("content-type")).toContain("javascript");
  expect(response.text).toContain('"https://app.agenticpages.test"');
});

it("no longer adds the old head and body snippets", async () => {
  const harness = makeServeHarness();
  await seedSite(harness, { head: "<script>HEAD()</script>", body: "<div>BODY</div>" });
  const response = await fetchHost(harness, HOST, { path: "/" });
  expect(response.text).not.toContain("HEAD()");
  expect(response.text).not.toContain("BODY</div>");
});

it("lets only the app frame a private page", async () => {
  const harness = makeServeHarness();
  await seedSite(harness, { access: "private" });
  const response = await fetchHost(harness, HOST, { path: "/", headers: { accept: "text/html" } });
  expect(response.status).toBe(401);
  expect(response.headers.get("content-security-policy")).toContain(
    "frame-ancestors 'self' https://app.agenticpages.test",
  );
});
