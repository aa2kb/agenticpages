import { eq } from "drizzle-orm";
import { describe, expect, it, vi } from "vitest";

import { versions } from "../../db/schema";
import { makeHarness } from "../support/harness";
import { required } from "../support/required";
import { addDomain, fetchHost } from "../support/testkit";

async function setup() {
  const h = makeHarness();
  const { key } = await h.user();
  const ws = (await h.get("/api/workspaces/current", { key })).field("workspace");
  const create = async (subdomain: string, token = key) =>
    (await h.post("/api/sites", { key: token, json: { subdomain } })).field("site");
  const site = await create("original");
  const renameWs = (workspaceSubdomain: string, token = key) =>
    h.patch("/api/workspaces/current", {
      key: token,
      json: { workspaceSubdomain, confirmSubdomain: workspaceSubdomain },
    });
  const renameSite = (siteSubdomain: string, id = site.id, token = key) =>
    h.patch(`/api/sites/${id}`, { key: token, json: { siteSubdomain } });
  const read = async () => (await h.get(`/api/sites/${site.id}`, { key })).field("site");
  return { h, key, ws, site, create, renameWs, renameSite, read };
}

describe("workspace site names", () => {
  it("starts with a private random workspace label and applies a workspace rename to every site", async () => {
    const { h, key, ws, site, create, renameWs, renameSite, read } = await setup();
    const second = await create("second");
    expect(ws.workspaceSubdomain).toMatch(/^ws-[a-z0-9]{16}$/);
    expect(site.workspaceSiteUrl).toBe(
      `https://original.${ws.workspaceSubdomain}.agenticpages.test`,
    );
    const updated = await renameWs(" Google ");
    expect(updated.field("workspace")).toMatchObject({
      workspaceSubdomain: "google",
      domain: null,
    });
    expect((await renameSite("Nfotnabcurj")).field("site").workspaceSiteUrl).toBe(
      "https://nfotnabcurj.google.agenticpages.test",
    );
    expect(await read()).toMatchObject({
      subdomain: "original",
      workspaceSubdomain: "google",
      workspaceSiteReady: false,
    });
    expect((await h.get(`/api/sites/${second.id}`, { key })).field("site").workspaceSiteUrl).toBe(
      "https://second.google.agenticpages.test",
    );
    expect((await renameSite("another", second.id)).status).toBe(200);
  });

  it("rejects competing writes, preserves deadlines on retries and accepts the exact workspace and local label deadlines", async () => {
    const { h, site, key, renameWs, renameSite, read } = await setup();
    const clock = vi.spyOn(Date, "now").mockReturnValue(Date.now());
    const start = Date.now();
    try {
      for (const [rename, seconds] of [
        [renameWs, 86_400],
        [renameSite, 300],
      ] as const) {
        const results = await Promise.all([rename("alpha"), rename("bravo")]);
        expect(results.map((r) => r.status).sort()).toEqual([200, 429]);
        expect(results.find((r) => r.status === 429)?.headers.get("Retry-After")).toBe(
          String(seconds),
        );
      }
      const before = await read();
      expect(before.subdomainChangeAllowedAt).toBe(new Date(start + 300_000).toISOString());
      clock.mockReturnValue(start + 299_999);
      expect((await renameSite(required(before.siteSubdomain))).status).toBe(200);
      expect((await renameWs(required(before.workspaceSubdomain))).status).toBe(200);
      expect((await renameWs("charlie")).headers.get("Retry-After")).toBe("86101");
      const early = await h.patch(`/api/sites/${site.id}`, {
        key,
        json: { siteSubdomain: "charlie", name: "Blocked" },
      });
      expect(early.status).toBe(429);
      expect((await read()).name).toBe(before.name);
      clock.mockReturnValue(start + 300_000);
      expect((await renameSite("charlie")).status).toBe(200);
      expect((await renameWs("charlie")).status).toBe(429);
      clock.mockReturnValue(start + 86_399_999);
      expect((await renameWs("charlie")).headers.get("Retry-After")).toBe("1");
      clock.mockReturnValue(start + 86_400_000);
      expect((await renameWs("charlie")).status).toBe(200);
    } finally {
      clock.mockRestore();
    }
  });

  it("requires confirmation before applying any part of a rename and keeps the original deadline on retries", async () => {
    const { h, key, ws } = await setup();
    const update = (json: object) => h.patch("/api/workspaces/current", { key, json });
    for (const confirmSubdomain of [undefined, "different"]) {
      const denied = await update({
        workspaceSubdomain: "brand-new",
        confirmSubdomain,
        headerText: "#DEDDEF",
      });
      expect(denied.status).toBe(400);
      expect(denied.field("error").code).toBe("confirmation_required");
    }
    expect((await h.get("/api/workspaces/current", { key })).field("workspace")).toMatchObject({
      workspaceSubdomain: ws.workspaceSubdomain,
      subdomainChangeAllowedAt: null,
      settings: { headerText: null },
    });
    const start = Date.now();
    const saved = await update({
      workspaceSubdomain: " Brand-New ",
      confirmSubdomain: "brand-new",
    });
    expect(saved.status).toBe(200);
    const until = required(saved.field("workspace").subdomainChangeAllowedAt);
    expect(Date.parse(until)).toBeGreaterThanOrEqual(start + 86_400_000);
    expect(Date.parse(until)).toBeLessThanOrEqual(Date.now() + 86_400_000);
    const retry = await update({ workspaceSubdomain: "brand-new", headerText: "#FFFFFF" });
    expect(retry.field("workspace")).toMatchObject({
      subdomainChangeAllowedAt: until,
      settings: { headerText: "#FFFFFF" },
    });
    const early = await update({
      workspaceSubdomain: "brand-next",
      confirmSubdomain: "brand-next",
      headerText: null,
    });
    expect(early.status).toBe(429);
    expect(early.field("error").code).toBe("subdomain_cooldown");
    expect(
      (await h.get("/api/workspaces/current", { key })).field("workspace").settings.headerText,
    ).toBe("#FFFFFF");
  });

  it("shares the expanded allocation rules and keeps display titles independent", async () => {
    const { h, key, renameWs, renameSite } = await setup();
    h.env.RESERVED_EXTRA = "tenant-dns,APP,tenant-dns";
    const { reserved } = (await h.get("/api/sites/reserved-subdomains")).body("reserved");
    expect(reserved.length).toBeGreaterThan(500);
    expect(reserved).toEqual([...new Set(reserved)].sort());
    const reservedServices = ["sso", "cdn7", "api-v2", "abuse", "account", "oauth2", "webhook"];
    const blocked = [...reservedServices, "invoice", "tenant-dns"];
    for (const subdomain of blocked) {
      expect(reserved).toContain(subdomain);
      expect((await renameWs(subdomain.toUpperCase())).field("error").code).toBe(
        "invalid_subdomain",
      );
      expect((await renameSite(subdomain)).status).toBe(400);
      expect((await h.post("/api/sites", { key, json: { subdomain } })).field("error").code).toBe(
        "invalid_subdomain",
      );
    }
    const created = await h.post("/api/sites", { key, json: { name: "Roadmap" } });
    expect(created.field("site")).toMatchObject({ name: "Roadmap", subdomain: "page-roadmap" });
    const dns = await h.post("/api/sites", { key, json: { name: "Tenant DNS" } });
    expect(dns.field("site").subdomain).toBe("page-tenant-dns");
    expect((await renameWs("my-accounting-team")).status).toBe(200);
  });

  it("enforces uniqueness at the right level and keeps failed changes free", async () => {
    const { h, create, renameWs, renameSite } = await setup();
    const other = await h.user();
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
    const { h, key, ws, site, renameSite } = await setup();
    await h.post(`/api/workspaces/${ws.id}/members`, {
      key,
      json: { emails: ["member@example.com"] },
    });
    const member = await h.user("member@example.com");
    expect(
      (
        await h.patch(`/api/workspaces/${ws.id}`, {
          key: member.key,
          json: { workspaceSubdomain: "acme" },
        })
      ).status,
    ).toBe(403);
    expect((await renameSite("acme", site.id, member.key)).status).toBe(404);
    expect(
      (
        await h.post(`/api/sites/${site.id}/shares`, {
          key,
          json: { email: "member@example.com", notify: false },
        })
      ).status,
    ).toBe(201);
    expect((await renameSite("acme", site.id, member.key)).status).toBe(403);
  });

  it("only promotes verified suffixes, preserves custom priority and isolates viewer routes", async () => {
    const { h, key, ws, site, create, renameWs, renameSite, read } = await setup();
    await renameWs("acme");
    await renameSite("guides");
    await h.db.update(versions).set({ fileCount: 1 }).where(eq(versions.siteId, site.id));
    const host = "guides.acme.agenticpages.test";
    expect((await read()).activeDomainUrl).toBe(site.url);
    expect((await fetchHost(h, host)).status).toBe(404);
    const other = await h.user();
    await create("unrelated", other.key);
    h.env.WORKSPACE_HTTPS = `${ws.id}:acme.agenticpages.test`;
    expect(await read()).toMatchObject({
      workspaceSiteReady: true,
      activeDomainUrl: `https://${host}`,
    });
    expect((await fetchHost(h, host, "/path?a=1")).headers.get("location")).toBe(
      "https://original.agenticpages.test/path?a=1",
    );
    expect((await fetchHost(h, "unrelated.acme.agenticpages.test")).status).toBe(404);
    expect((await fetchHost(h, host, "/__ap/gate")).status).toBe(404);
    expect((await fetchHost(h, host, "/", { method: "POST" })).status).toBe(405);
    await addDomain(h, site.id, "guides.example.org", { sslStatus: "active" });
    expect((await read()).activeDomainUrl).toBe("https://guides.example.org");
    await h.delete(`/api/sites/${site.id}`, { key });
    expect((await fetchHost(h, host)).status).toBe(404);
  });
});
