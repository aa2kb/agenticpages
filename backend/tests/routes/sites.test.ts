import { eq } from "drizzle-orm";
import { describe, expect, it, vi } from "vitest";

import { domains, siteShares, sites, viewerActivity } from "../../db/schema";
import { makeHarness } from "../support/harness";
import { addDomain, seedSite } from "../support/testkit";

async function setup() {
  const h = makeHarness();
  const owner = await h.user("owner@example.com");
  const other = await h.user("other@example.com");
  const admin = await h.user("admin@example.com");
  const create = async (key: string, json: object = {}) =>
    (await h.post("/api/sites", { key, json })).field("site");
  return { h, owner, other, admin, create };
}

describe("create site", () => {
  it("creates a site without an outbound request or stored image even with obsolete settings", async () => {
    const { h, owner } = await setup();
    Object.assign(h.env, { COVER_GENERATION: "enabled", COVER_API_KEY: "unused-test-value" });
    const request = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(new Response(null, { status: 503 }));
    try {
      const res = await h.post("/api/sites", {
        key: owner.key,
        json: { name: "Review", description: "Draft" },
      });
      expect(res.status).toBe(201);
      expect(request).not.toHaveBeenCalled();
      expect((await h.r2.list()).objects).toEqual([]);
      expect(
        (await h.get(`/api/sites/${res.field("site").id}/cover`, { key: owner.key })).status,
      ).toBe(404);
    } finally {
      request.mockRestore();
    }
  });

  it("keeps pre-existing site images private and readable by the owner", async () => {
    const { h, owner, other, create } = await setup();
    const site = await create(owner.key, { name: "Archive" });
    const path = `/api/sites/${site.id}/cover`;
    await h.env.SITES.put(`covers/${site.id}.png`, "existing");
    expect((await h.get(path, { key: owner.key })).data).toBe("existing");
    expect([403, 404]).toContain((await h.get(path, { key: other.key })).status);
  });

  it("makes a site with version 0 live and a name-based address", async () => {
    const { h, owner } = await setup();
    const res = await h.post("/api/sites", {
      key: owner.key,
      json: { name: "My Portfolio!" },
    });
    expect(res.status).toBe(201);
    expect(res.field("site")).toMatchObject({
      name: "My Portfolio!",
      subdomain: "my-portfolio",
      host: "my-portfolio.agenticpages.test",
      accessLevel: "private",
      activeVersion: 0,
      ownerId: owner.user.id,
    });
    expect(res.field("site").currentVersion).toMatchObject({
      version: 0,
      fileCount: 0,
      active: true,
    });
  });

  it("picks a random address when no name is given", async () => {
    const { h, owner } = await setup();
    const res = await h.post("/api/sites", { key: owner.key, json: {} });
    expect(res.status).toBe(201);
    expect(res.field("site").subdomain).toMatch(/^site-[a-z0-9]{8}$/);
  });

  it("takes an explicit subdomain over the name", async () => {
    const { h, owner } = await setup();
    const res = await h.post("/api/sites", {
      key: owner.key,
      json: { name: "Docs", subdomain: "Team-Docs" },
    });
    expect(res.field("site").subdomain).toBe("team-docs");
  });

  it("rejects reserved and invalid names", async () => {
    const { h, owner } = await setup();
    for (const subdomain of [
      "www",
      "app",
      "api",
      "ab",
      "-bad-",
      "has_underscore",
      "a--b",
      "clkmail1",
    ]) {
      const res = await h.post("/api/sites", { key: owner.key, json: { subdomain } });
      expect(res.status, subdomain).toBe(400);
      expect(res.field("error").code).toBe("invalid_subdomain");
    }
  });

  it("rejects a taken name, also after the site was deleted", async () => {
    const { h, owner, other, create } = await setup();
    const json = { subdomain: "taken-name" };
    const site = await create(owner.key, json);
    const take = (): ReturnType<typeof h.post> => h.post("/api/sites", { key: other.key, json });
    const denied = await take();
    expect(denied.field("error").code).toBe("name_taken");
    await h.delete(`/api/sites/${site.id}`, { key: owner.key });
    const again = await take();
    expect(again.status).toBe(409);
  });

  it("needs a sign-in", async () => {
    const { h } = await setup();
    expect((await h.post("/api/sites", { json: {} })).status).toBe(401);
  });
});

describe("active site address", () => {
  it("keeps the platform address until the approved custom domain has active DNS and HTTPS without errors", async () => {
    const { h, owner } = await setup();
    const { site } = await seedSite(h, { ownerEmail: owner.user.email });
    const read = async () =>
      (await h.get(`/api/sites/${site.id}`, { key: owner.key })).field("site");
    const base = "https://acme.agenticpages.test";
    expect(await read()).toMatchObject({ activeDomainUrl: base, hasHomePage: true });
    await addDomain(h, site.id, "docs.example.org", { sslStatus: "pending" });
    const update = async (change: Partial<typeof domains.$inferInsert>) =>
      h.db.update(domains).set(change).where(eq(domains.siteId, site.id));
    expect((await read()).activeDomainUrl).toBe(base);
    await update({ sslStatus: "active", verificationErrors: '{"errors":["invalid"]}' });
    expect((await read()).activeDomainUrl).toBe(base);
    await update({ verificationErrors: null, dnsStatus: "pending_dns" });
    expect((await read()).activeDomainUrl).toBe(base);
    await update({ dnsStatus: "active", approvalStatus: "pending_approval" });
    expect((await read()).activeDomainUrl).toBe(base);
    await update({ approvalStatus: "approved" });
    expect(await read()).toMatchObject({
      activeDomainUrl: "https://docs.example.org",
      url: base,
      viewerUrl: base,
    });
    await update({ deletedByUser: true });
    expect((await read()).activeDomainUrl).toBe(base);
    await h.db.update(sites).set({ archivedAt: new Date() }).where(eq(sites.id, site.id));
    expect((await read()).activeDomainUrl).toBeNull();
  });

  it("checks the actual default page or root fallback independently of the domain", async () => {
    const { h, owner, create } = await setup();
    const read = async (id: string) =>
      (await h.get(`/api/sites/${id}`, { key: owner.key })).field("site");
    expect(await read((await create(owner.key)).id)).toMatchObject({
      activeDomainUrl: null,
      hasHomePage: false,
    });
    const { site } = await seedSite(h, {
      ownerEmail: owner.user.email,
      files: { "data.json": "{}" },
      defaultPage: "missing.html",
    });
    expect(await read(site.id)).toMatchObject({
      activeDomainUrl: "https://acme.agenticpages.test",
      hasHomePage: false,
    });
    const fallback = await seedSite(h, {
      ownerEmail: owner.user.email,
      subdomain: "fallback",
      defaultPage: null,
    });
    expect((await read(fallback.site.id)).hasHomePage).toBe(true);
    const nested = await seedSite(h, {
      ownerEmail: owner.user.email,
      subdomain: "nested",
      files: { "a/start.html": "ok" },
      defaultPage: "a/start.html",
    });
    expect((await read(nested.site.id)).hasHomePage).toBe(true);
  });
});

describe("read, update, delete", () => {
  it("gives owners and admins the site, everyone else the same 404 as a missing one", async () => {
    const { h, owner, other, admin, create } = await setup();
    const site = await create(owner.key, { name: "Mine" });
    expect((await h.get(`/api/sites/${site.id}`, { key: owner.key })).field("site").id).toBe(
      site.id,
    );
    expect((await h.get(`/api/sites/${site.id}`, { key: admin.key })).status).toBe(200);
    const foreign = await h.get(`/api/sites/${site.id}`, { key: other.key });
    const missing = await h.get("/api/sites/st_doesnotexist0000", { key: other.key });
    expect(foreign.status).toBe(404);
    expect(foreign.field("error").requestId).toMatch(/^req_/);
    expect({ ...foreign.field("error"), requestId: undefined }).toEqual({
      ...missing.field("error"),
      requestId: undefined,
    });
    for (const [method, path, json] of [
      ["PATCH", `/api/sites/${site.id}`, { name: "x" }],
      ["DELETE", `/api/sites/${site.id}`, undefined],
      ["PATCH", `/api/sites/${site.id}/access`, { accessLevel: "private" }],
      ["GET", `/api/sites/${site.id}/shares`, undefined],
      ["POST", `/api/sites/${site.id}/versions`, undefined],
      ["GET", `/api/sites/${site.id}/versions`, undefined],
    ] as const) {
      expect(
        (await h.call(method, path, { key: other.key, json })).status,
        `${method} ${path}`,
      ).toBe(404);
    }
  });

  it("updates name, description and analytics, and keeps the address", async () => {
    const { h, owner, create } = await setup();
    const site = await create(owner.key, { name: "Old", subdomain: "keep-me" });
    const res = await h.patch(`/api/sites/${site.id}`, {
      key: owner.key,
      json: { name: "New", description: "Hello", analyticsEnabled: false },
    });
    expect(res.field("site")).toMatchObject({
      name: "New",
      description: "Hello",
      analyticsEnabled: false,
      subdomain: "keep-me",
    });
    const cleared = await h.patch(`/api/sites/${site.id}`, {
      key: owner.key,
      json: { description: null },
    });
    expect(cleared.field("site").description).toBeNull();
    expect((await h.patch(`/api/sites/${site.id}`, { key: owner.key, json: {} })).status).toBe(400);
  });

  it("soft deletes: the site disappears and the address stays used", async () => {
    const {
      h,
      owner,
      create,
      h: { db },
    } = await setup();
    const site = await create(owner.key);
    expect((await h.delete(`/api/sites/${site.id}`, { key: owner.key })).data).toEqual({
      ok: true,
    });
    expect((await h.get(`/api/sites/${site.id}`, { key: owner.key })).status).toBe(404);
    expect((await h.get("/api/sites", { key: owner.key })).field("sites")).toHaveLength(0);
    const [row] = await db.select().from(sites).where(eq(sites.id, site.id));
    expect(row?.status).toBe("deleted");
  });

  it("lets other routes answer fixed paths under /api/sites/", async () => {
    const { h, owner } = await setup();
    const res = await h.get("/api/sites/available-domains", { key: owner.key });
    expect(res.status).toBe(200);
  });
});

describe("list", () => {
  it("lists only your own sites, newest first, with paging", async () => {
    const { h, owner, other, create } = await setup();
    for (let i = 0; i < 3; i++) await create(owner.key, { subdomain: `site-num-${i}` });
    await create(other.key, { subdomain: "someone-elses" });
    const page1 = await h.get("/api/sites?limit=2&page=1", { key: owner.key });
    expect(page1.field("sites")).toHaveLength(2);
    expect(page1.field("page")).toEqual({ total: 3, page: 1, limit: 2, pages: 2 });
    const page2 = await h.get("/api/sites?limit=2&page=2", { key: owner.key });
    expect(page2.field("sites")).toHaveLength(1);
    expect((await h.get("/api/sites?limit=500", { key: owner.key })).status).toBe(400);
  });

  it("lets only admins pass all=true", async () => {
    const { h, owner, other, admin, create } = await setup();
    await create(owner.key, { subdomain: "owner-site" });
    await create(other.key, { subdomain: "other-site" });
    expect((await h.get("/api/sites?all=true", { key: owner.key })).status).toBe(403);
    expect((await h.get("/api/sites?all=true", { key: admin.key })).field("page").total).toBe(2);
    expect((await h.get("/api/sites", { key: admin.key })).field("page").total).toBe(0);
  });
});

describe("links and reserved names", () => {
  it("shows links with owner and viewer counts; admins see every site", async () => {
    const {
      h,
      owner,
      other,
      admin,
      create,
      h: { db },
    } = await setup();
    const mine = await create(owner.key, { subdomain: "linked-one" });
    await create(other.key, { subdomain: "linked-two" });
    await db.insert(viewerActivity).values([
      { id: "va_1", email: "a@x.com", siteId: mine.id },
      { id: "va_2", email: "a@x.com", siteId: mine.id },
      { id: "va_3", email: "b@x.com", siteId: mine.id },
    ]);
    const res = await h.get("/api/sites/links", { key: owner.key });
    expect(res.field("links")).toHaveLength(1);
    expect(res.field("links")[0]).toMatchObject({
      id: mine.id,
      ownerEmail: "owner@example.com",
      viewerCount: 2,
      url: "https://linked-one.agenticpages.test",
    });
    expect((await h.get("/api/sites/links", { key: admin.key })).field("page").total).toBe(2);
  });

  it("lists reserved names without signing in", async () => {
    const { h } = await setup();
    const res = await h.get("/api/sites/reserved-subdomains");
    expect(res.status).toBe(200);
    expect(res.field("reserved")).toContain("www");
    expect(res.field("reserved")).toEqual([...res.field("reserved")].sort());
  });
});

describe("access level", () => {
  it("changes the level and signs viewers out only when it changed", async () => {
    const {
      h,
      owner,
      create,
      h: { db },
    } = await setup();
    const site = await create(owner.key);
    const epoch = async () =>
      (await db.select().from(sites).where(eq(sites.id, site.id)))[0]!.viewerEpoch;
    const before = await epoch();
    // New pages start private.
    expect(
      (
        await h.patch(`/api/sites/${site.id}/access`, {
          key: owner.key,
          json: { accessLevel: "private" },
        })
      ).field("site").accessLevel,
    ).toBe("private");
    expect(await epoch()).toBe(before);
    expect(
      (
        await h.patch(`/api/sites/${site.id}/access`, {
          key: owner.key,
          json: { accessLevel: "public" },
        })
      ).field("site").accessLevel,
    ).toBe("public");
    expect(await epoch()).toBe(before + 1);
    expect(
      (
        await h.patch(`/api/sites/${site.id}/access`, {
          key: owner.key,
          json: { accessLevel: "secret" },
        })
      ).status,
    ).toBe(400);
  });
});

describe("shares", () => {
  it("adds, lists and removes emails; duplicates conflict; removal signs viewers out", async () => {
    const {
      h,
      owner,
      other,
      create,
      h: { db },
    } = await setup();
    const site = await create(owner.key, { subdomain: "shared-site" });
    await h.patch(`/api/sites/${site.id}/access`, {
      key: owner.key,
      json: { accessLevel: "private" },
    });
    const add = await h.post(`/api/sites/${site.id}/shares`, {
      key: owner.key,
      json: { email: "Friend@Example.COM" },
    });
    expect(add.status).toBe(201);
    expect(add.field("share").email).toBe("friend@example.com");
    expect(
      (
        await h.post(`/api/sites/${site.id}/shares`, {
          key: owner.key,
          json: { email: "friend@example.com" },
        })
      ).field("error").code,
    ).toBe("already_shared");
    expect(
      (
        await h.post(`/api/sites/${site.id}/shares`, {
          key: owner.key,
          json: { email: "nope" },
        })
      ).status,
    ).toBe(400);
    expect(
      (await h.get(`/api/sites/${site.id}/shares`, { key: owner.key })).field("shares"),
    ).toHaveLength(1);
    expect(
      (
        await h.delete(`/api/sites/${site.id}/shares/${add.field("share").id}`, {
          key: other.key,
        })
      ).status,
    ).toBe(404);
    const epoch = (await db.select().from(sites).where(eq(sites.id, site.id)))[0]!.viewerEpoch;
    expect(
      (
        await h.delete(`/api/sites/${site.id}/shares/${add.field("share").id}`, {
          key: owner.key,
        })
      ).data,
    ).toEqual({ ok: true });
    expect((await db.select().from(sites).where(eq(sites.id, site.id)))[0]!.viewerEpoch).toBe(
      epoch + 1,
    );
    expect(await db.select().from(siteShares)).toHaveLength(0);
    expect(
      (
        await h.delete(`/api/sites/${site.id}/shares/${add.field("share").id}`, {
          key: owner.key,
        })
      ).status,
    ).toBe(404);
  });
});

describe("viewers", () => {
  it("lists one row per email with the latest site; scoped to own sites", async () => {
    const {
      h,
      owner,
      other,
      admin,
      create,
      h: { db },
    } = await setup();
    const a = await create(owner.key, { subdomain: "viewed-a" });
    const b = await create(owner.key, { subdomain: "viewed-b" });
    const c = await create(other.key, { subdomain: "viewed-c" });
    await db.insert(viewerActivity).values([
      { id: "va_1", email: "x@x.com", siteId: a.id, verifiedAt: new Date(1000) },
      { id: "va_2", email: "x@x.com", siteId: b.id, verifiedAt: new Date(5000) },
      { id: "va_3", email: "y@x.com", siteId: a.id, verifiedAt: new Date(3000) },
      { id: "va_4", email: "z@x.com", siteId: c.id, verifiedAt: new Date(9000) },
    ]);
    const res = await h.get("/api/viewers", { key: owner.key });
    expect(res.field("page").total).toBe(2);
    expect(res.field("viewers").map((v) => v.email)).toEqual(["x@x.com", "y@x.com"]);
    expect(res.field("viewers")[0]).toMatchObject({
      siteCount: 2,
      lastSite: { id: b.id, host: "viewed-b.agenticpages.test" },
      lastVerifiedAt: new Date(5000).toISOString(),
    });
    expect((await h.get("/api/viewers", { key: admin.key })).field("page").total).toBe(3);
    expect(
      (await h.get("/api/viewers?limit=1&page=2", { key: owner.key })).field("viewers"),
    ).toHaveLength(1);
  });
});

describe("versions", () => {
  it("creates numbered versions that copy the previous files, or start empty", async () => {
    const { h, owner, create } = await setup();
    const site = await create(owner.key);
    const form = new FormData();
    form.append("files", new File(["<h1>hi</h1>"], "index.html", { type: "text/html" }));
    form.append("files", new File(["body{}"], "css/a.css"));
    expect(
      (
        await h.post(`/api/sites/${site.id}/versions/0/upload`, {
          key: owner.key,
          body: form,
        })
      ).status,
    ).toBe(200);
    const v1 = await h.post(`/api/sites/${site.id}/versions`, { key: owner.key });
    expect(v1.status).toBe(201);
    expect(v1.field("version")).toMatchObject({
      version: 1,
      fileCount: 2,
      defaultPage: "index.html",
      active: false,
    });
    const v2 = await h.post(`/api/sites/${site.id}/versions?empty=true`, {
      key: owner.key,
    });
    expect(v2.field("version")).toMatchObject({
      version: 2,
      fileCount: 0,
      defaultPage: null,
      totalSize: 0,
    });
    const list = await h.get(`/api/sites/${site.id}/versions`, { key: owner.key });
    expect(list.field("versions").map((v) => v.version)).toEqual([2, 1, 0]);
    expect(list.field("versions").find((v) => v.active)?.version).toBe(0);
    expect(list.field("activeVersion")).toBe(0);
  });

  it("activates a version and rolls back by activating an older one", async () => {
    const { h, owner, create } = await setup();
    const site = await create(owner.key);
    await h.post(`/api/sites/${site.id}/versions`, { key: owner.key });
    const up = await h.put(`/api/sites/${site.id}/active-version`, {
      key: owner.key,
      json: { version: 1 },
    });
    expect(up.data).toMatchObject({ activeVersion: 1, version: { version: 1, active: true } });
    expect(
      (await h.get(`/api/sites/${site.id}`, { key: owner.key })).field("site").currentVersion
        ?.version,
    ).toBe(1);
    expect(
      (
        await h.put(`/api/sites/${site.id}/active-version`, {
          key: owner.key,
          json: { version: 0 },
        })
      ).field("activeVersion"),
    ).toBe(0);
    expect(
      (
        await h.put(`/api/sites/${site.id}/active-version`, {
          key: owner.key,
          json: { version: 9 },
        })
      ).status,
    ).toBe(404);
  });

  it("sets the default page to an existing file only", async () => {
    const { h, owner, create } = await setup();
    const site = await create(owner.key);
    const form = new FormData();
    form.append("files", new File(["a"], "index.html"));
    form.append("files", new File(["b"], "about.html"));
    await h.post(`/api/sites/${site.id}/versions/0/upload`, { key: owner.key, body: form });
    const ok = await h.put(`/api/sites/${site.id}/versions/0/default-page`, {
      key: owner.key,
      json: { defaultPage: "about.html" },
    });
    expect(ok.field("version").defaultPage).toBe("about.html");
    expect(
      (
        await h.put(`/api/sites/${site.id}/versions/0/default-page`, {
          key: owner.key,
          json: { defaultPage: "nope.html" },
        })
      ).status,
    ).toBe(404);
    expect(
      (
        await h.put(`/api/sites/${site.id}/versions/7/default-page`, {
          key: owner.key,
          json: { defaultPage: "index.html" },
        })
      ).status,
    ).toBe(404);
  });
});
