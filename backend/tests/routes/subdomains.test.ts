import { describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import { versions } from "../../db/schema";
import { makeHarness } from "../support/helpers";
import { addDomain, fetchHost } from "../support/testkit";

async function setup() {
  const h = makeHarness();
  const { key } = await h.user();
  const ws = (await h.call("GET", "/api/workspaces/current", { key })).data.workspace;
  const create = async (subdomain: string, token = key) =>
    (await h.call("POST", "/api/sites", { key: token, json: { subdomain } })).data.site;
  const site = await create("original");
  const renameWs = (workspaceSubdomain: string, token = key) =>
    h.call("PATCH", "/api/workspaces/current", { key: token, json: { workspaceSubdomain } });
  const renameSite = (siteSubdomain: string, id = site.id, token = key) =>
    h.call("PATCH", "/api/sites/" + id, { key: token, json: { siteSubdomain } });
  const read = async () => (await h.call("GET", "/api/sites/" + site.id, { key })).data.site;
  return { h, key, ws, site, create, renameWs, renameSite, read };
}

describe("workspace site names", () => {
  it("starts with a private random workspace label and applies a workspace rename to every site", async () => {
    const { h, key, ws, site, create, renameWs, renameSite, read } = await setup();
    const second = await create("second");
    expect(ws.workspaceSubdomain).toMatch(/^ws-[a-z0-9]{16}$/);
    expect(site.workspaceSiteUrl).toBe(`https://original.${ws.workspaceSubdomain}.agenticpages.test`);
    const updated = await renameWs(" Google ");
    expect(updated.data.workspace).toMatchObject({ workspaceSubdomain: "google", domain: null });
    expect((await renameSite("Nfotnabcurj")).data.site.workspaceSiteUrl).toBe("https://nfotnabcurj.google.agenticpages.test");
    expect(await read()).toMatchObject({ subdomain: "original", workspaceSubdomain: "google", workspaceSiteReady: false });
    expect((await h.call("GET", "/api/sites/" + second.id, { key })).data.site.workspaceSiteUrl).toBe("https://second.google.agenticpages.test");
    expect((await renameSite("another", second.id)).status).toBe(200);
  });

  it("rejects competing writes, preserves deadlines on retries and accepts the exact five-minute boundary", async () => {
    const { h, site, key, renameWs, renameSite, read } = await setup();
    const clock = vi.spyOn(Date, "now").mockReturnValue(Date.now());
    const start = Date.now();
    try {
      for (const rename of [renameWs, renameSite]) {
        const results = await Promise.all([rename("alpha"), rename("bravo")]);
        expect(results.map(r => r.status).sort()).toEqual([200, 429]);
        expect(results.find(r => r.status === 429)?.headers.get("Retry-After")).toBe("300");
      }
      const before = await read();
      expect(before.subdomainChangeAllowedAt).toBe(new Date(start + 300000).toISOString());
      clock.mockReturnValue(start + 299999);
      expect((await renameSite(before.siteSubdomain)).status).toBe(200);
      expect((await renameWs(before.workspaceSubdomain)).status).toBe(200);
      expect((await renameWs("charlie")).headers.get("Retry-After")).toBe("1");
      const early = await h.call("PATCH", "/api/sites/" + site.id, { key, json: { siteSubdomain: "charlie", name: "Blocked" } });
      expect(early.status).toBe(429);
      expect((await read()).name).toBe(before.name);
      clock.mockReturnValue(start + 300000);
      expect((await renameSite("charlie")).status).toBe(200);
      expect((await renameWs("charlie")).status).toBe(200);
    } finally { clock.mockRestore(); }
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
    await h.call("POST", "/api/workspaces/" + ws.id + "/members", { key, json: { emails: ["member@example.com"] } });
    const member = await h.user("member@example.com");
    expect((await h.call("PATCH", "/api/workspaces/" + ws.id, { key: member.key, json: { workspaceSubdomain: "acme" } })).status).toBe(403);
    expect((await renameSite("acme", site.id, member.key)).status).toBe(404);
    expect((await h.call("POST", "/api/sites/" + site.id + "/shares", { key, json: { email: "member@example.com", notify: false } })).status).toBe(201);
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
    h.env.WORKSPACE_HTTPS = ws.id + ":acme.agenticpages.test";
    expect(await read()).toMatchObject({ workspaceSiteReady: true, activeDomainUrl: "https://" + host });
    expect((await fetchHost(h, host, "/path?a=1")).headers.get("location")).toBe("https://app.agenticpages.test/p/original/path?a=1");
    expect((await fetchHost(h, "unrelated.acme.agenticpages.test")).status).toBe(404);
    expect((await fetchHost(h, host, "/__ap/gate")).status).toBe(404);
    expect((await fetchHost(h, host, "/", { method: "POST" })).status).toBe(405);
    await addDomain(h, site.id, "guides.example.org", { sslStatus: "active" });
    expect((await read()).activeDomainUrl).toBe("https://guides.example.org");
    await h.call("DELETE", "/api/sites/" + site.id, { key });
    expect((await fetchHost(h, host)).status).toBe(404);
  });
});
