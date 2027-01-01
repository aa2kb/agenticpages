import { eq } from "drizzle-orm";
import { expect, it } from "vitest";

import { frameTickets, sites, workspaceMembers, workspaces } from "../../db/schema";
import { viewerProofIn } from "../support/helpers";
import { addDomain, fetchHost, makeServeHarness, seedSite } from "../support/testkit";

const app = "https://app.agenticpages.test";
const host = "sprinklr.agenticpages.test";
const source = "table.source.agenticpages.test";
const root = `https://${host}/table`;
const frame = { "sec-fetch-dest": "iframe", "sec-fetch-mode": "navigate", referer: `${app}/` };
const top = { "sec-fetch-dest": "document", "sec-fetch-mode": "navigate" };

async function setup(access: "public" | "gated" | "private" = "public") {
  const h = makeServeHarness({ WORKSPACE_VIEWER: "1" });
  const { site, owner } = await seedSite(h, {
    subdomain: "table",
    access,
    files: {
      "index.html": "<p>File contents</p>",
      "img/photo.png": "bytes",
      "nested/index.html": "inner",
    },
  });
  const { key } = await h.user(owner.email);
  const ws = (
    await h.patch("/api/workspaces/current", {
      key,
      json: { workspaceSubdomain: "sprinklr", confirmSubdomain: "sprinklr" },
    })
  ).field("workspace");
  await h.db
    .update(sites)
    .set({ workspaceId: ws.id, siteSubdomain: "table" })
    .where(eq(sites.id, site.id));
  await h.db
    .insert(workspaces)
    .values({ id: "other", ownerId: owner.id, name: "Other", workspaceSubdomain: "another" });
  const shell = await fetchHost(h, host, "/table/nested/?slide=2", { headers: top });
  expect(shell.status).toBe(200);
  expect(shell.text).toContain("/viewer/table");
  expect(shell.text).toContain('const prefix="/table"');
  expect(shell.text).not.toContain("File contents");

  const view = (token?: string) =>
    h.get("/api/view/table?track=false&path=/nested/%3Fslide%3D2%23chart", {
      key: token,
      headers: { "X-AP-Viewer-Proof": viewerProofIn(shell.text) },
    });
  return { h, site, key, ws, view };
}

it("keeps previously issued workspace and site names routable when the allocation policy expands", async () => {
  const { h, site, ws } = await setup();
  const workspace = eq(workspaces.id, ws.id);
  await h.db.update(workspaces).set({ workspaceSubdomain: "roadmap" }).where(workspace);
  await h.db.update(sites).set({ subdomain: "invites" }).where(eq(sites.id, site.id));
  const viewer = await fetchHost(h, "roadmap.agenticpages.test", "/invites", { headers: top });
  expect(viewer.status).toBe(200);
  expect(viewer.text).toContain("/viewer/invites");
  const read = await h.get("/api/view/invites?track=false");
  expect(read.body("viewer").page.viewerUrl).toBe("https://roadmap.agenticpages.test/invites");
});

it.each(["public", "private", "gated"] as const)(
  "confines %s pages to the correct workspace and source",
  async (access) => {
    const { h, site, key, view, ws } = await setup(access);
    await addDomain(h, site.id, "pages.example.org");
    for (const legacy of ["table.agenticpages.test", "table.sprinklr.agenticpages.test"]) {
      for (const path of ["/", "/nested/?a=b", "/img/photo.png", "/?ap_raw=1", "/__ap/enter"]) {
        const old = await fetchHost(h, legacy, path, { headers: top });
        expect(old.status).toBe(404);
        expect(old.headers.has("location")).toBe(false);
      }
      expect((await fetchHost(h, legacy, "/", { method: "HEAD" })).status).toBe(404);
    }
    expect((await fetchHost(h, "app.agenticpages.test", "/p/table")).status).toBe(404);
    const alias = await fetchHost(h, "pages.example.org", "/nested/?a=b", { headers: top });
    expect(alias.status).toBe(302);
    expect(alias.headers.get("location")).toBe(`${root}/nested/?a=b`);
    const parent = await fetchHost(h, host, "/table", { method: "HEAD" });
    expect(parent.status).toBe(200);
    expect(parent.headers.get("x-ap-viewer")).toBe("table");
    expect(
      (await fetchHost(h, "another.agenticpages.test", "/table", { method: "HEAD" })).status,
    ).toBe(404);
    for (const path of [
      "/",
      "/other",
      "/table/__ap/enter",
      "/table//example.org",
      "/table%2fother",
    ]) {
      expect((await fetchHost(h, host, path)).status).toBe(404);
    }
    expect((await fetchHost(h, "another.agenticpages.test", "/table")).status).toBe(404);
    expect((await fetchHost(h, host, "/table", { method: "POST" })).status).toBe(405);
    const anon = await view();
    if (access !== "public") {
      expect(anon.data).toMatchObject({ access: "sign_in", frameUrl: null, page: null });
    }
    if (access === "private") {
      expect((await view((await h.user()).key)).field("access")).toBe("forbidden");
    }
    expect((await h.get("/api/view/table", { key })).data).toMatchObject({
      frameUrl: null,
    });
    const allowed = access === "public" ? anon : await view(key);
    expect(allowed.data).toMatchObject({
      domainViewer: true,
      access: "allow",
      page: { viewerUrl: root, url: root },
    });
    const ticket = new URL(allowed.field("frameUrl"));
    expect(ticket.hostname).toBe(source);
    const start = () => fetchHost(h, source, ticket.pathname + ticket.search, { headers: frame });
    expect(
      (await fetchHost(h, source, ticket.pathname + ticket.search, { headers: top })).status,
    ).toBe(404);
    const redeemed = await start();
    expect(redeemed.headers.get("location")).toBe("/nested/?slide=2#chart");
    expect((await start()).status).toBe(404);
    const cookie = redeemed.headers.get("set-cookie")!.split(";")[0]!;
    const read = () => fetchHost(h, source, "/", { headers: { ...frame, cookie } });
    const file = await read();
    expect(file.text).toContain("File contents");
    expect(file.headers.get("content-security-policy")).toContain(`https://${host}`);
    expect((await fetchHost(h, source, "/", { headers: { ...top, cookie } })).status).toBe(404);
    expect(
      (
        await fetchHost(h, source, "/img/photo.png", {
          headers: {
            "sec-fetch-dest": "image",
            "sec-fetch-mode": "no-cors",
            referer: `https://${source}/`,
            cookie,
          },
        })
      ).text,
    ).toBe("bytes");
    const workspace = eq(workspaces.id, ws.id);
    await h.db.update(workspaces).set({ workspaceSubdomain: "renamed" }).where(workspace);
    expect((await read()).status).toBe(404);
    expect((await view(key)).status).toBe(404);
    expect((await fetchHost(h, host, "/table")).status).toBe(404);
    expect((await fetchHost(h, "renamed.agenticpages.test", "/table")).status).toBe(200);
    await h.db.update(sites).set({ archivedAt: new Date() });
    expect((await fetchHost(h, "renamed.agenticpages.test", "/table")).status).toBe(404);
  },
);

it.each(["domain", "workspace"] as const)(
  "rechecks %s access on the viewer, source and nested assets after revocation",
  async (accessLevel) => {
    const { h, site, view, ws } = await setup("private");
    const visitor = await h.user("viewer@accepted.example");
    await h.db.update(sites).set({ accessLevel }).where(eq(sites.id, site.id));
    expect((await view()).field("access")).toBe("sign_in");
    expect((await view(visitor.key)).field("access")).toBe("forbidden");
    if (accessLevel === "workspace") {
      await h.db.insert(workspaceMembers).values({
        id: "test-member",
        workspaceId: ws.id,
        userId: visitor.user.id,
        email: visitor.user.email,
        status: "active",
        role: "member",
      });
    } else {
      await h.db
        .update(workspaces)
        .set({ domain: "accepted.example", domainVerifiedAt: new Date(), domainSharing: true })
        .where(eq(workspaces.id, ws.id));
    }
    const allowed = await view(visitor.key);
    expect(allowed.field("access")).toBe("allow");
    const url = new URL(allowed.field("frameUrl"));
    const grant = await fetchHost(h, source, url.pathname + url.search, { headers: frame });
    expect(grant.status).toBe(303);
    const cookie = grant.headers.get("set-cookie")!.split(";")[0]!;
    const read = () => fetchHost(h, source, "/nested/", { headers: { ...frame, cookie } });
    const image = () =>
      fetchHost(h, source, "/img/photo.png", {
        headers: {
          "sec-fetch-dest": "image",
          "sec-fetch-mode": "no-cors",
          referer: `https://${source}/nested/`,
          cookie,
        },
      });
    expect((await read()).text).toContain("inner");
    expect((await image()).text).toBe("bytes");
    expect((await fetchHost(h, source, "/nested/", { headers: { ...top, cookie } })).status).toBe(
      404,
    );
    if (accessLevel === "workspace") {
      await h.db.delete(workspaceMembers).where(eq(workspaceMembers.id, "test-member"));
    } else {
      await h.db.update(workspaces).set({ domainSharing: false }).where(eq(workspaces.id, ws.id));
    }
    expect((await view(visitor.key)).field("access")).toBe("forbidden");
    expect((await read()).status).toBe(404);
    expect((await image()).status).toBe(404);
  },
);

it("uses the same address for site details, listings, new pages and directory rows", async () => {
  const { h, site, key } = await setup();
  const get = (path: string) => h.get(`/api/${path}`, { key });
  expect((await get(`sites/${site.id}`)).field("site")).toMatchObject({
    host,
    activeDomainUrl: root,
    workspaceSiteUrl: root,
    workspaceSiteReady: true,
    viewerUrl: root,
    url: root,
  });
  for (const path of [
    "sites",
    "workspaces/current/pages/rows?view=sites",
    "workspaces/current/pages?view=sites",
  ]) {
    const res = await get(path);
    expect((path === "sites" ? res.field("sites") : res.field("pages"))[0]).toMatchObject({
      url: root,
      viewerUrl: root,
    });
  }
  expect((await get("sites/links")).field("links")[0]).toMatchObject({ host, url: root });
  expect((await get("sites/available-domains")).data).toMatchObject({ domains: [] });
  expect(
    (await h.post(`/api/sites/${site.id}/domains`, { key, json: { name: "alias" } })).status,
  ).toBe(400);
  const create = (subdomain: string) => h.post("/api/sites", { key, json: { subdomain } });
  expect((await create("sprinklr")).status).toBe(409);
  const second = await create("second");
  expect(second.field("site").viewerUrl).toBe(`https://${host}/second`);
  expect((await fetchHost(h, host, "/second")).status).toBe(200);
  const other = await h.user();
  const conflict = await h.patch("/api/workspaces/current", {
    key: other.key,
    json: { workspaceSubdomain: "table", confirmSubdomain: "table" },
  });
  expect(conflict.status).toBe(409);
});

it.each(["public", "private", "gated"] as const)(
  "reads %s during maintenance without persisting grants or analytics",
  async (access) => {
    const { h, view, key } = await setup(access);
    h.env.AP_READ_ONLY = "1";
    const ticket = new URL((await view(access === "public" ? undefined : key)).field("frameUrl"));
    expect(ticket.search).toMatch(/^\?t=[A-Za-z0-9_-]+$/);
    const path = ticket.pathname + ticket.search;
    expect(
      (await fetchHost(h, source, path, { headers: { ...frame, "user-agent": "different" } }))
        .status,
    ).toBe(404);
    const result = await fetchHost(h, source, path, { headers: frame });
    expect(result.status).toBe(303);
    const cookie = result.headers.get("set-cookie")!.split(";")[0]!;
    expect((await fetchHost(h, source, "/", { headers: { ...frame, cookie } })).text).toContain(
      "File contents",
    );
    expect((await fetchHost(h, source, "/__ap/measure", { method: "POST" })).status).toBe(503);
    expect(h.hits).toHaveLength(0);
    expect(await h.db.select().from(frameTickets)).toHaveLength(0);
    h.env.AP_READ_ONLY = "0";
    expect((await fetchHost(h, source, path, { headers: frame })).status).toBe(404);
  },
);
