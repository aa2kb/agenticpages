import { eq } from "drizzle-orm";
import { describe, expect, it, vi } from "vitest";

import { domains, siteShares, sites, viewerActivity } from "../../db/schema";
import { makeHarness } from "../support/helpers";
import { addDomain, seedSite } from "../support/testkit";

async function setup() {
  const h = makeHarness();
  const owner = await h.user("owner@example.com");
  const other = await h.user("other@example.com");
  const admin = await h.user("admin@example.com");
  const create = async (key: string, json: object = {}) =>
    (await h.call("POST", "/api/sites", { key, json })).data.site as Record<string, any>;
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
      const res = await h.call("POST", "/api/sites", {
        key: owner.key,
        json: { name: "Review", description: "Draft" },
      });
      expect(res.status).toBe(201);
      expect(request).not.toHaveBeenCalled();
      expect((await h.r2.list()).objects).toEqual([]);
      expect(
        (await h.call("GET", `/api/sites/${res.data.site.id}/cover`, { key: owner.key })).status,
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
    expect((await h.call("GET", path, { key: owner.key })).data).toBe("existing");
    expect([403, 404]).toContain((await h.call("GET", path, { key: other.key })).status);
  });

  it("makes a site with version 0 live and a name-based address", async () => {
    const { h, owner } = await setup();
    const res = await h.call("POST", "/api/sites", {
      key: owner.key,
      json: { name: "My Portfolio!" },
    });
    expect(res.status).toBe(201);
    expect(res.data.site).toMatchObject({
      name: "My Portfolio!",
      subdomain: "my-portfolio",
      host: "my-portfolio.agenticpages.test",
      accessLevel: "private",
      activeVersion: 0,
      ownerId: owner.user.id,
    });
    expect(res.data.site.currentVersion).toMatchObject({ version: 0, fileCount: 0, active: true });
  });

  it("picks a random address when no name is given", async () => {
    const { h, owner } = await setup();
    const res = await h.call("POST", "/api/sites", { key: owner.key, json: {} });
    expect(res.status).toBe(201);
    expect(res.data.site.subdomain).toMatch(/^site-[a-z0-9]{8}$/);
  });

  it("takes an explicit subdomain over the name", async () => {
    const { h, owner } = await setup();
    const res = await h.call("POST", "/api/sites", {
      key: owner.key,
      json: { name: "Docs", subdomain: "Team-Docs" },
    });
    expect(res.data.site.subdomain).toBe("team-docs");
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
      const res = await h.call("POST", "/api/sites", { key: owner.key, json: { subdomain } });
      expect(res.status, subdomain).toBe(400);
      expect(res.data.error.code).toBe("invalid_subdomain");
    }
  });

  it("rejects a taken name, also after the site was deleted", async () => {
    const { h, owner, other, create } = await setup();
    const site = await create(owner.key, { subdomain: "taken-name" });
    expect(
      (await h.call("POST", "/api/sites", { key: other.key, json: { subdomain: "taken-name" } }))
        .data.error.code,
    ).toBe("name_taken");
    await h.call("DELETE", `/api/sites/${site.id}`, { key: owner.key });
    const again = await h.call("POST", "/api/sites", {
      key: other.key,
      json: { subdomain: "taken-name" },
    });
    expect(again.status).toBe(409);
  });

  it("needs a sign-in", async () => {
    const { h } = await setup();
    expect((await h.call("POST", "/api/sites", { json: {} })).status).toBe(401);
  });
});

describe("active site address", () => {
  it("keeps the platform address until the approved custom domain has active DNS and HTTPS without errors", async () => {
    const { h, owner } = await setup();
    const { site } = await seedSite(h, { ownerEmail: owner.user.email });
    const read = async () =>
      (await h.call("GET", `/api/sites/${site.id}`, { key: owner.key })).data.site;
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
      (await h.call("GET", `/api/sites/${id}`, { key: owner.key })).data.site;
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
    expect((await h.call("GET", `/api/sites/${site.id}`, { key: owner.key })).data.site.id).toBe(
      site.id,
    );
    expect((await h.call("GET", `/api/sites/${site.id}`, { key: admin.key })).status).toBe(200);
    const foreign = await h.call("GET", `/api/sites/${site.id}`, { key: other.key });
    const missing = await h.call("GET", "/api/sites/st_doesnotexist0000", { key: other.key });
    expect(foreign.status).toBe(404);
    expect(foreign.data.error.requestId).toMatch(/^req_/);
    expect({ ...foreign.data.error, requestId: undefined }).toEqual({
      ...missing.data.error,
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
    const res = await h.call("PATCH", `/api/sites/${site.id}`, {
      key: owner.key,
      json: { name: "New", description: "Hello", analyticsEnabled: false },
    });
    expect(res.data.site).toMatchObject({
      name: "New",
      description: "Hello",
      analyticsEnabled: false,
      subdomain: "keep-me",
    });
    const cleared = await h.call("PATCH", `/api/sites/${site.id}`, {
      key: owner.key,
      json: { description: null },
    });
    expect(cleared.data.site.description).toBeNull();
    expect(
      (await h.call("PATCH", `/api/sites/${site.id}`, { key: owner.key, json: {} })).status,
    ).toBe(400);
  });

  it("soft deletes: the site disappears and the address stays used", async () => {
    const {
      h,
      owner,
      create,
      h: { db },
    } = await setup();
    const site = await create(owner.key);
    expect((await h.call("DELETE", `/api/sites/${site.id}`, { key: owner.key })).data).toEqual({
      ok: true,
    });
    expect((await h.call("GET", `/api/sites/${site.id}`, { key: owner.key })).status).toBe(404);
    expect((await h.call("GET", "/api/sites", { key: owner.key })).data.sites).toHaveLength(0);
    const [row] = await db.select().from(sites).where(eq(sites.id, site.id));
    expect(row?.status).toBe("deleted");
  });

  it("lets other routes answer fixed paths under /api/sites/", async () => {
    const { h, owner } = await setup();
    const res = await h.call("GET", "/api/sites/available-domains", { key: owner.key });
    expect(res.data?.error?.message).not.toBe("No such site");
  });
});

describe("list", () => {
  it("lists only your own sites, newest first, with paging", async () => {
    const { h, owner, other, create } = await setup();
    for (let i = 0; i < 3; i++) await create(owner.key, { subdomain: `site-num-${i}` });
    await create(other.key, { subdomain: "someone-elses" });
    const page1 = await h.call("GET", "/api/sites?limit=2&page=1", { key: owner.key });
    expect(page1.data.sites).toHaveLength(2);
    expect(page1.data.page).toEqual({ total: 3, page: 1, limit: 2, pages: 2 });
    const page2 = await h.call("GET", "/api/sites?limit=2&page=2", { key: owner.key });
    expect(page2.data.sites).toHaveLength(1);
    expect((await h.call("GET", "/api/sites?limit=500", { key: owner.key })).status).toBe(400);
  });

  it("lets only admins pass all=true", async () => {
    const { h, owner, other, admin, create } = await setup();
    await create(owner.key, { subdomain: "owner-site" });
    await create(other.key, { subdomain: "other-site" });
    expect((await h.call("GET", "/api/sites?all=true", { key: owner.key })).status).toBe(403);
    expect((await h.call("GET", "/api/sites?all=true", { key: admin.key })).data.page.total).toBe(
      2,
    );
    expect((await h.call("GET", "/api/sites", { key: admin.key })).data.page.total).toBe(0);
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
    const res = await h.call("GET", "/api/sites/links", { key: owner.key });
    expect(res.data.links).toHaveLength(1);
    expect(res.data.links[0]).toMatchObject({
      id: mine.id,
      ownerEmail: "owner@example.com",
      viewerCount: 2,
      url: "https://linked-one.agenticpages.test",
    });
    expect((await h.call("GET", "/api/sites/links", { key: admin.key })).data.page.total).toBe(2);
  });

  it("lists reserved names without signing in", async () => {
    const { h } = await setup();
    const res = await h.call("GET", "/api/sites/reserved-subdomains");
    expect(res.status).toBe(200);
    expect(res.data.reserved).toContain("www");
    expect(res.data.reserved).toEqual([...res.data.reserved].sort());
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
        await h.call("PATCH", `/api/sites/${site.id}/access`, {
          key: owner.key,
          json: { accessLevel: "private" },
        })
      ).data.site.accessLevel,
    ).toBe("private");
    expect(await epoch()).toBe(before);
    expect(
      (
        await h.call("PATCH", `/api/sites/${site.id}/access`, {
          key: owner.key,
          json: { accessLevel: "public" },
        })
      ).data.site.accessLevel,
    ).toBe("public");
    expect(await epoch()).toBe(before + 1);
    expect(
      (
        await h.call("PATCH", `/api/sites/${site.id}/access`, {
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
    await h.call("PATCH", `/api/sites/${site.id}/access`, {
      key: owner.key,
      json: { accessLevel: "private" },
    });
    const add = await h.call("POST", `/api/sites/${site.id}/shares`, {
      key: owner.key,
      json: { email: "Friend@Example.COM" },
    });
    expect(add.status).toBe(201);
    expect(add.data.share.email).toBe("friend@example.com");
    expect(
      (
        await h.call("POST", `/api/sites/${site.id}/shares`, {
          key: owner.key,
          json: { email: "friend@example.com" },
        })
      ).data.error.code,
    ).toBe("already_shared");
    expect(
      (
        await h.call("POST", `/api/sites/${site.id}/shares`, {
          key: owner.key,
          json: { email: "nope" },
        })
      ).status,
    ).toBe(400);
    expect(
      (await h.call("GET", `/api/sites/${site.id}/shares`, { key: owner.key })).data.shares,
    ).toHaveLength(1);
    expect(
      (
        await h.call("DELETE", `/api/sites/${site.id}/shares/${add.data.share.id}`, {
          key: other.key,
        })
      ).status,
    ).toBe(404);
    const epoch = (await db.select().from(sites).where(eq(sites.id, site.id)))[0]!.viewerEpoch;
    expect(
      (
        await h.call("DELETE", `/api/sites/${site.id}/shares/${add.data.share.id}`, {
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
        await h.call("DELETE", `/api/sites/${site.id}/shares/${add.data.share.id}`, {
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
    const res = await h.call("GET", "/api/viewers", { key: owner.key });
    expect(res.data.page.total).toBe(2);
    expect(res.data.viewers.map((v: any) => v.email)).toEqual(["x@x.com", "y@x.com"]);
    expect(res.data.viewers[0]).toMatchObject({
      siteCount: 2,
      lastSite: { id: b.id, host: "viewed-b.agenticpages.test" },
      lastVerifiedAt: new Date(5000).toISOString(),
    });
    expect((await h.call("GET", "/api/viewers", { key: admin.key })).data.page.total).toBe(3);
    expect(
      (await h.call("GET", "/api/viewers?limit=1&page=2", { key: owner.key })).data.viewers,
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
        await h.call("POST", `/api/sites/${site.id}/versions/0/upload`, {
          key: owner.key,
          body: form,
        })
      ).status,
    ).toBe(200);
    const v1 = await h.call("POST", `/api/sites/${site.id}/versions`, { key: owner.key });
    expect(v1.status).toBe(201);
    expect(v1.data.version).toMatchObject({
      version: 1,
      fileCount: 2,
      defaultPage: "index.html",
      active: false,
    });
    const v2 = await h.call("POST", `/api/sites/${site.id}/versions?empty=true`, {
      key: owner.key,
    });
    expect(v2.data.version).toMatchObject({
      version: 2,
      fileCount: 0,
      defaultPage: null,
      totalSize: 0,
    });
    const list = await h.call("GET", `/api/sites/${site.id}/versions`, { key: owner.key });
    expect(list.data.versions.map((v: any) => v.version)).toEqual([2, 1, 0]);
    expect(list.data.versions.find((v: any) => v.active).version).toBe(0);
    expect(list.data.activeVersion).toBe(0);
  });

  it("activates a version and rolls back by activating an older one", async () => {
    const { h, owner, create } = await setup();
    const site = await create(owner.key);
    await h.call("POST", `/api/sites/${site.id}/versions`, { key: owner.key });
    const up = await h.call("PUT", `/api/sites/${site.id}/active-version`, {
      key: owner.key,
      json: { version: 1 },
    });
    expect(up.data).toMatchObject({ activeVersion: 1, version: { version: 1, active: true } });
    expect(
      (await h.call("GET", `/api/sites/${site.id}`, { key: owner.key })).data.site.currentVersion
        .version,
    ).toBe(1);
    expect(
      (
        await h.call("PUT", `/api/sites/${site.id}/active-version`, {
          key: owner.key,
          json: { version: 0 },
        })
      ).data.activeVersion,
    ).toBe(0);
    expect(
      (
        await h.call("PUT", `/api/sites/${site.id}/active-version`, {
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
    await h.call("POST", `/api/sites/${site.id}/versions/0/upload`, { key: owner.key, body: form });
    const ok = await h.call("PUT", `/api/sites/${site.id}/versions/0/default-page`, {
      key: owner.key,
      json: { defaultPage: "about.html" },
    });
    expect(ok.data.version.defaultPage).toBe("about.html");
    expect(
      (
        await h.call("PUT", `/api/sites/${site.id}/versions/0/default-page`, {
          key: owner.key,
          json: { defaultPage: "nope.html" },
        })
      ).status,
    ).toBe(404);
    expect(
      (
        await h.call("PUT", `/api/sites/${site.id}/versions/7/default-page`, {
          key: owner.key,
          json: { defaultPage: "index.html" },
        })
      ).status,
    ).toBe(404);
  });
});
