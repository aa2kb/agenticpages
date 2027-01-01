import { eq } from "drizzle-orm";
import { expect, it } from "vitest";

import { versions } from "../../../db/schema";
import { sortedCopy } from "../../support/sorted-copy";
import { createSubdomainsFixture } from "../../support/subdomains-fixture";
import { addDomain, fetchHost } from "../../support/testkit";

it("shares the expanded allocation rules and keeps display titles independent", async () => {
  const { h: harness, key, renameWs, renameSite } = await createSubdomainsFixture();
  harness.env.RESERVED_EXTRA = "tenant-dns,APP,tenant-dns";
  const { reserved } = (await harness.get("/api/sites/reserved-subdomains")).body("reserved");
  expect(reserved.length).toBeGreaterThan(500);
  expect(reserved).toEqual(sortedCopy([...new Set(reserved)]));
  const reservedServices = ["sso", "cdn7", "api-v2", "abuse", "account", "oauth2", "webhook"];
  const blocked = [...reservedServices, "invoice", "tenant-dns"];
  for (const subdomain of blocked) {
    expect(reserved).toContain(subdomain);
    expect((await renameWs(subdomain.toUpperCase())).field("error").code).toBe("invalid_subdomain");
    expect((await renameSite(subdomain)).status).toBe(400);
    expect(
      (await harness.post("/api/sites", { key, json: { subdomain } })).field("error").code,
    ).toBe("invalid_subdomain");
  }
  const created = await harness.post("/api/sites", { key, json: { name: "Roadmap" } });
  expect(created.field("site")).toMatchObject({ name: "Roadmap", subdomain: "page-roadmap" });
  const dns = await harness.post("/api/sites", { key, json: { name: "Tenant DNS" } });
  expect(dns.field("site").subdomain).toBe("page-tenant-dns");
  expect((await renameWs("my-accounting-team")).status).toBe(200);
});

it("enforces uniqueness at the right level and keeps failed changes free", async () => {
  const { h: harness, create, renameWs, renameSite } = await createSubdomainsFixture();
  const other = await harness.user();
  const second = await create("second");
  const third = await create("third", other.key);
  for (const label of ["bad.name", "app", "source", "a--b", "-name", "ab", ""]) {
    expect((await renameWs(label)).status).toBe(400);
    expect((await renameSite(label)).status).toBe(400);
  }
  expect((await renameWs("acme")).status).toBe(200);
  expect((await renameWs("Acme", other.key)).status).toBe(409);
  expect((await renameWs("cisco", other.key)).status).toBe(200);
  expect((await renameSite("original", second.id)).status).toBe(409);
  expect((await renameSite("shared", second.id)).status).toBe(200);
  expect((await renameSite("shared", third.id, other.key)).status).toBe(200);
});

it("forbids a member from changing the workspace or another owner's site", async () => {
  const { h: harness, key, ws, site, renameSite } = await createSubdomainsFixture();
  await harness.post(`/api/workspaces/${ws.id}/members`, {
    key,
    json: { emails: ["member@example.com"] },
  });
  const member = await harness.user("member@example.com");
  expect(
    (
      await harness.patch(`/api/workspaces/${ws.id}`, {
        key: member.key,
        json: { workspaceSubdomain: "acme" },
      })
    ).status,
  ).toBe(403);
  expect((await renameSite("acme", site.id, member.key)).status).toBe(404);
  expect(
    (
      await harness.post(`/api/sites/${site.id}/shares`, {
        key,
        json: { email: "member@example.com", notify: false },
      })
    ).status,
  ).toBe(201);
  expect((await renameSite("acme", site.id, member.key)).status).toBe(403);
});

it("only promotes verified suffixes, preserves custom priority and isolates viewer routes", async () => {
  const {
    h: harness,
    key,
    ws,
    site,
    create,
    renameWs,
    renameSite,
    read,
  } = await createSubdomainsFixture();
  await renameWs("acme");
  await renameSite("guides");
  await harness.db.update(versions).set({ fileCount: 1 }).where(eq(versions.siteId, site.id));
  const host = "guides.acme.agenticpages.test";
  expect((await read()).activeDomainUrl).toBe(site.url);
  expect((await fetchHost(harness, host)).status).toBe(404);
  const other = await harness.user();
  await create("unrelated", other.key);
  harness.env.WORKSPACE_HTTPS = `${ws.id}:acme.agenticpages.test`;
  expect(await read()).toMatchObject({
    workspaceSiteReady: true,
    activeDomainUrl: `https://${host}`,
  });
  expect((await fetchHost(harness, host, { path: "/path?a=1" })).headers.get("location")).toBe(
    "https://original.agenticpages.test/path?a=1",
  );
  expect((await fetchHost(harness, "unrelated.acme.agenticpages.test")).status).toBe(404);
  expect((await fetchHost(harness, host, { path: "/__ap/gate" })).status).toBe(404);
  expect((await fetchHost(harness, host, { path: "/", method: "POST" })).status).toBe(405);
  await addDomain(harness, site.id, { hostname: "guides.example.org", sslStatus: "active" });
  expect((await read()).activeDomainUrl).toBe("https://guides.example.org");
  await harness.delete(`/api/sites/${site.id}`, { key });
  expect((await fetchHost(harness, host)).status).toBe(404);
});
