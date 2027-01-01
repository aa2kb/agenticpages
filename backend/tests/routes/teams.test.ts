/**
 * Team workspaces end to end: workspaces and invitations, folders and drives, the Pages directory,
 * archive, comments, the viewer with reader sign-in, and the admin insights (docs/features/team-workspaces.md).
 */
import { describe, expect, it, vi } from "vitest";

import { pageViewDays, pageVisits, readerCodes } from "../../db/schema";
import { sha256Hex } from "../../lib/helpers/hash";
import { makeHarness } from "../support/helpers";

async function team() {
  const h = makeHarness();
  const owner = await h.user("owner@acme.com");
  const ws = (await h.call("POST", "/api/workspaces", { key: owner.key, json: { name: "Acme" } }))
    .data.workspace as Record<string, any>;
  const inv = await h.call("POST", `/api/workspaces/${ws.id}/members`, {
    key: owner.key,
    json: { emails: ["mia@acme.com", "lee@acme.com"] },
  });
  expect(inv.status).toBe(201);
  const mia = await h.user("mia@acme.com");
  const lee = await h.user("lee@acme.com");
  const outsider = await h.user("sam@other.com");
  const page = async (key: string, json: object = {}) => {
    const res = await h.call("POST", "/api/sites", { key, json: { workspaceId: ws.id, ...json } });
    expect(res.status).toBe(201);
    return res.data.site as Record<string, any>;
  };
  return { h, ws, owner, mia, lee, outsider, page };
}

const APP = { origin: "https://app.agenticpages.test", "x-ap-csrf": "1" };

describe("workspace branding and page settings", () => {
  const png =
    "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";
  it("applies branding across a workspace and toggles only the selected page, keeping its access", async () => {
    const { h, ws, owner, mia, lee, page } = await team();
    const path = `/api/workspaces/${ws.id}`;
    const a = await page(mia.key, { accessLevel: "private" });
    const b = await page(owner.key, { accessLevel: "public" });
    const branding = {
      headerLogo: png,
      headerBackground: "#123456",
      headerText: "#ffffff",
      headerAccent: "#88AAFF",
    };
    const change = (key: string, json: object) => h.call("PATCH", path, { key, json });
    expect((await change(mia.key, branding)).status).toBe(403);
    const member = (await h.call("GET", `${path}/members`, { key: owner.key })).data.members.find(
      (m: any) => m.email === lee.user.email,
    );
    expect(
      (
        await h.call("PATCH", `${path}/members/${member.id}`, {
          key: owner.key,
          json: { role: "admin" },
        })
      ).status,
    ).toBe(200);
    expect((await change(lee.key, branding)).data.workspace.settings).toMatchObject(branding);
    const read = (label: string, key?: string) =>
      h.call("GET", `/api/view/${label}?track=false`, { key });
    expect((await read(b.subdomain)).data.header).toMatchObject({
      enabled: true,
      logo: png,
      background: "#123456",
      text: "#ffffff",
      accent: "#88AAFF",
    });
    const site = `/api/sites/${a.id}`;
    expect((await h.call("GET", site, { key: owner.key })).data.site).toMatchObject({
      role: "view",
      headerEnabled: true,
    });
    expect(
      (await h.call("PATCH", site, { key: owner.key, json: { headerEnabled: false } })).status,
    ).toBe(403);
    expect(
      (await h.call("GET", `${site}/versions/0/files/preview?path=index.html`, { key: owner.key }))
        .status,
    ).toBe(403);
    expect(
      (await h.call("PATCH", site, { key: mia.key, json: { headerEnabled: false } })).data.site,
    ).toMatchObject({ role: "manage", headerEnabled: false });
    expect((await read(a.subdomain, mia.key)).data).toMatchObject({
      access: "allow",
      header: { enabled: false, accent: "#88AAFF" },
    });
    expect((await read(a.subdomain)).data).toMatchObject({
      access: "sign_in",
      page: null,
      frameUrl: null,
    });
    expect((await read(b.subdomain)).data.header.enabled).toBe(true);
    expect(
      (
        await change(owner.key, {
          headerLogo: null,
          headerBackground: null,
          headerText: null,
          headerAccent: null,
        })
      ).status,
    ).toBe(200);
    expect((await read(b.subdomain)).data.header).toMatchObject({
      logo: null,
      background: null,
      text: null,
      accent: null,
    });
  });

  it("rejects executable or remote logos, oversized bytes, mismatched image formats and arbitrary CSS", async () => {
    const { h, ws, owner } = await team();
    const update = (json: object) =>
      h.call("PATCH", `/api/workspaces/${ws.id}`, { key: owner.key, json });
    for (const headerLogo of [
      "https://example.org/a.png",
      "data:image/svg+xml;base64,PHN2Zy8+",
      png.replace("png", "jpeg"),
      "data:image/webp;base64,broken",
      `data:image/png;base64,${btoa("x".repeat(65_537))}`,
      "data:image/png;base64,AAAA==",
    ]) {
      expect((await update({ headerLogo })).status).toBe(400);
    }
    for (const headerText of ["#fff", "blue", "#01234567", "url(//example.org)", "#FFFFFG"]) {
      expect((await update({ headerText })).status).toBe(400);
    }
    expect((await update({ headerLogo: png })).status).toBe(200);
  });
});

describe("workspaces", () => {
  it("gives everyone a personal workspace on sign-in", async () => {
    const h = makeHarness();
    const u = await h.user("solo@example.com");
    const res = await h.call("GET", "/api/workspaces", { key: u.key });
    expect(res.status).toBe(200);
    expect(res.data.workspaces).toHaveLength(1);
    expect(res.data.workspaces[0]).toMatchObject({ personal: true, role: "owner", current: true });
  });

  it("turns invitations into members when they sign in", async () => {
    const { h, ws, owner, mia } = await team();
    const list = await h.call("GET", `/api/workspaces/${ws.id}/members`, { key: owner.key });
    expect(list.status).toBe(200);
    const byEmail = Object.fromEntries(list.data.members.map((m: any) => [m.email, m]));
    expect(byEmail["owner@acme.com"]).toMatchObject({ role: "owner", status: "active" });
    expect(byEmail["mia@acme.com"]).toMatchObject({
      role: "member",
      status: "active",
      userId: mia.user.id,
    });
    const mine = await h.call("GET", "/api/workspaces", { key: mia.key });
    expect(mine.data.workspaces.map((w: any) => w.id)).toContain(ws.id);
  });

  it("keeps settings, members admin and activity for owners and admins", async () => {
    const { h, ws, owner, mia, outsider } = await team();
    expect(
      (await h.call("PATCH", `/api/workspaces/${ws.id}`, { key: mia.key, json: { name: "Nope" } }))
        .status,
    ).toBe(403);
    expect(
      (await h.call("GET", `/api/workspaces/${ws.id}/activity`, { key: mia.key })).status,
    ).toBe(403);
    expect(
      (await h.call("GET", `/api/workspaces/${ws.id}/visitors`, { key: mia.key })).status,
    ).toBe(403);
    expect(
      (await h.call("GET", `/api/workspaces/${ws.id}/analytics`, { key: mia.key })).status,
    ).toBe(403);
    expect((await h.call("GET", `/api/workspaces/${ws.id}`, { key: outsider.key })).status).toBe(
      404,
    );

    const upd = await h.call("PATCH", `/api/workspaces/${ws.id}`, {
      key: owner.key,
      json: { headerLabel: "Acme internal", commentVisibility: "own" },
    });
    expect(upd.status).toBe(200);
    expect(upd.data.workspace.settings).toMatchObject({
      headerLabel: "Acme internal",
      commentVisibility: "own",
    });

    const members = (await h.call("GET", `/api/workspaces/${ws.id}/members`, { key: owner.key }))
      .data.members as any[];
    const miaRow = members.find((m) => m.email === "mia@acme.com");
    expect(
      (
        await h.call("PATCH", `/api/workspaces/${ws.id}/members/${miaRow.id}`, {
          key: owner.key,
          json: { role: "admin" },
        })
      ).status,
    ).toBe(200);
    expect(
      (await h.call("GET", `/api/workspaces/${ws.id}/activity`, { key: mia.key })).status,
    ).toBe(200);

    const act = await h.call("GET", `/api/workspaces/${ws.id}/activity`, { key: owner.key });
    expect(act.data.activity.length).toBeGreaterThan(0);
  });

  it("lets members leave but not the owner", async () => {
    const { h, ws, owner, lee } = await team();
    expect(
      (await h.call("POST", `/api/workspaces/${ws.id}/leave`, { key: owner.key })).status,
    ).toBeGreaterThanOrEqual(400);
    expect((await h.call("POST", `/api/workspaces/${ws.id}/leave`, { key: lee.key })).status).toBe(
      200,
    );
    expect((await h.call("GET", `/api/workspaces/${ws.id}`, { key: lee.key })).status).toBe(404);
  });
});

describe("pages, folders and stars", () => {
  it("paginates visible rows first and scopes each independent metric", async () => {
    const { h, ws, owner, mia, outsider, page } = await team();
    const hidden = await page(owner.key);
    const shared = await page(owner.key, { accessLevel: "workspace" });
    const base = `/api/workspaces/${ws.id}/pages`;
    const rows = (key: string, query = "") =>
      h.call("GET", `${base}/rows?view=sites${query}`, { key });
    expect((await h.call("GET", `${base}/rows`)).status).toBe(401);
    expect((await h.call("GET", `${base}/metrics/daily?ids=st_probe`)).status).toBe(401);
    expect((await rows(outsider.key)).status).toBe(404);
    expect((await rows(owner.key, "&limit=101")).status).toBe(400);
    const queries = vi.spyOn(h.env.DB, "query");
    const first = (await rows(owner.key, "&limit=1")).data;
    const statements = queries.mock.calls
      .map(([q]) => (typeof q === "string" ? q : (q as { text: string }).text))
      .join(" ");
    expect(statements).toMatch(/from "sites"/i);
    expect(statements).not.toMatch(
      /(?:from|join)\s+"?(?:comments|observations|page_view_days|site_shares|folder_members)\b/i,
    );
    queries.mockRestore();
    const second = (await rows(owner.key, "&limit=1&page=2")).data;
    expect(first.page).toEqual({ total: 2, page: 1, pages: 2, limit: 1 });
    expect(first.pages[0].id).not.toBe(second.pages[0].id);
    const mine = (await rows(mia.key)).data;
    expect(mine.page).toMatchObject({ limit: 25, total: 1 });
    expect(mine.pages).toMatchObject([{ id: shared.id, role: "comment" }]);
    for (const field of [
      "owner",
      "activity",
      "commentCount",
      "openComments",
      "guestCount",
      "folderName",
      "ownerId",
    ]) {
      expect(mine.pages[0]).not.toHaveProperty(field);
    }
    const metric = (key: string, name: string, ids = [hidden.id, shared.id, shared.id]) =>
      h.call("GET", `${base}/metrics/${name}?ids=${ids.join(",")}`, { key });
    expect((await metric(outsider.key, "guests")).status).toBe(404);
    expect((await metric(mia.key, "guests")).data.items).toEqual([
      { id: shared.id, guestCount: 0 },
    ]);
    expect((await metric(mia.key, "owners")).data.items).toMatchObject([
      { id: shared.id, owner: { email: "owner@acme.com" } },
    ]);
    for (const name of ["visits", "comments", "clicks", "clicked-views", "daily"]) {
      expect((await metric(mia.key, name)).data.items).toEqual([]);
    }
    const ids = [shared.id, ...Array.from({ length: 99 }, (_, n) => `st_${n}`)];
    expect((await metric(owner.key, "comments", ids)).data.items).toEqual([
      { id: shared.id, comments: 0 },
    ]);
    expect((await metric(owner.key, "guests", [...ids, hidden.id])).status).toBe(400);
    expect((await metric(owner.key, "guests", ["", "x"])).status).toBe(400);
    expect((await metric(owner.key, "everything")).status).toBe(400);
    await h.call("PATCH", `/api/workspaces/${ws.id}`, {
      key: owner.key,
      json: { analyticsEnabled: false },
    });
    expect((await metric(owner.key, "daily", [shared.id])).data).toEqual({
      source: "off",
      items: [{ id: shared.id, daily: null }],
    });
  });

  it("makes new pages private to their owner", async () => {
    const { h, ws, owner, mia, page } = await team();
    const p = await page(owner.key, { name: "Q3 review" });
    expect(p.accessLevel).toBe("private");
    const theirs = await h.call("GET", `/api/workspaces/${ws.id}/pages`, { key: mia.key });
    expect(theirs.data.pages.map((x: any) => x.id)).not.toContain(p.id);
    const mine = await h.call("GET", `/api/workspaces/${ws.id}/pages`, { key: owner.key });
    expect(mine.data.pages.map((x: any) => x.id)).toContain(p.id);
  });

  it("shows workspace pages to members only", async () => {
    const { h, ws, owner, mia, outsider, page } = await team();
    const p = await page(owner.key, {
      name: "Roadmap",
      description: "Blue ocean",
      accessLevel: "workspace",
    });
    const theirs = await h.call("GET", `/api/workspaces/${ws.id}/pages`, { key: mia.key });
    expect(theirs.data.pages.find((x: any) => x.id === p.id)).toMatchObject({
      role: "comment",
      artwork: { seed: 0, hue: 0, variant: 0, remote: false },
    });
    const mine = await h.call("GET", `/api/workspaces/${ws.id}/pages`, { key: owner.key });
    const card = mine.data.pages.find((x: any) => x.id === p.id);
    expect(card.artwork).toEqual({ seed: 0, hue: 0, variant: 0, remote: false });
    expect(card).not.toHaveProperty("description");
    expect(
      (await h.call("GET", `/api/view/${p.subdomain}?track=false`, { key: mia.key })).data.access,
    ).toBe("allow");
    expect(
      (await h.call("GET", `/api/view/${p.subdomain}?track=false`, { key: outsider.key })).data
        .access,
    ).toBe("forbidden");
    expect((await h.call("GET", `/api/view/${p.subdomain}?track=false`)).data.access).toBe(
      "sign_in",
    );
  });

  it("puts pages in folders and shares a drive with a member", async () => {
    const { h, ws, owner, mia, page } = await team();
    const drive = (
      await h.call("POST", `/api/workspaces/${ws.id}/folders`, {
        key: owner.key,
        json: { name: "Sales", kind: "drive" },
      })
    ).data.folder;
    expect(drive).toMatchObject({ kind: "drive", role: "manage" });
    const inner = await h.call("POST", `/api/workspaces/${ws.id}/folders`, {
      key: owner.key,
      json: { name: "Decks", parentId: drive.id },
    });
    expect(inner.status).toBe(201);
    const p = await page(owner.key, {
      name: "Pitch",
      folderId: inner.data.folder.id,
      kind: "presentation",
    });

    const flat = (key: string) =>
      h.call("GET", `/api/workspaces/${ws.id}/pages?view=sites`, { key });
    expect((await flat(owner.key)).data.pages.map((x: any) => x.id)).toContain(p.id);
    expect((await flat(mia.key)).data.pages).toHaveLength(0);
    const top = await h.call("GET", `/api/workspaces/${ws.id}/pages`, { key: owner.key });
    expect(top.data.folders.map((f: any) => f.id)).toContain(drive.id);
    const opened = await h.call(
      "GET",
      `/api/workspaces/${ws.id}/pages?folder=${inner.data.folder.id}`,
      { key: owner.key },
    );
    expect(opened.data.pages.map((x: any) => x.id)).toEqual([p.id]);
    expect(opened.data.breadcrumb.map((b: any) => b.name)).toEqual(["Sales", "Decks"]);

    expect(
      (await h.call("GET", `/api/view/${p.subdomain}?track=false`, { key: mia.key })).data.access,
    ).toBe("forbidden");
    const share = await h.call("POST", `/api/folders/${drive.id}/members`, {
      key: owner.key,
      json: { email: "mia@acme.com", role: "viewer" },
    });
    expect(share.status).toBe(201);
    expect(
      (await h.call("GET", `/api/view/${p.subdomain}?track=false`, { key: mia.key })).data.access,
    ).toBe("allow");
    const driveRows = (key: string) =>
      h.call("GET", `/api/workspaces/${ws.id}/pages/rows?folder=${inner.data.folder.id}`, { key });
    expect((await driveRows(mia.key)).data.pages).toMatchObject([{ id: p.id, role: "view" }]);
    const shared = await h.call("GET", `/api/workspaces/${ws.id}/pages?view=shared-with-me`, {
      key: mia.key,
    });
    expect([
      ...shared.data.folders.map((f: any) => f.id),
      ...shared.data.pages.map((x: any) => x.id),
    ]).toContain(drive.id);

    expect(
      (
        await h.call("DELETE", `/api/folders/${drive.id}/members/${share.data.member.id}`, {
          key: owner.key,
        })
      ).status,
    ).toBe(200);
    expect(
      (await h.call("GET", `/api/view/${p.subdomain}?track=false`, { key: mia.key })).data.access,
    ).toBe("forbidden");
  });

  it("stars pages and lists them", async () => {
    const { h, ws, owner, page } = await team();
    const p = await page(owner.key, { name: "Starred one" });
    await page(owner.key, { name: "Plain one" });
    expect(
      (await h.call("PUT", "/api/stars", { key: owner.key, json: { type: "page", id: p.id } }))
        .status,
    ).toBe(200);
    expect(
      (await h.call("GET", `/api/workspaces/${ws.id}/pages/rows?view=starred`, { key: owner.key }))
        .data.pages,
    ).toMatchObject([{ id: p.id, starred: true }]);
    const starred = await h.call("GET", `/api/workspaces/${ws.id}/pages?view=starred`, {
      key: owner.key,
    });
    expect(starred.data.pages.map((x: any) => x.id)).toEqual([p.id]);
    expect((await h.call("DELETE", `/api/stars/page/${p.id}`, { key: owner.key })).status).toBe(
      200,
    );
    expect(
      (await h.call("GET", `/api/workspaces/${ws.id}/pages?view=starred`, { key: owner.key })).data
        .pages,
    ).toEqual([]);
  });

  it("archives a page out of the directory and the viewer, and restores it", async () => {
    const { h, ws, owner, page } = await team();
    const p = await page(owner.key, { name: "Old deck", accessLevel: "public" });
    expect((await h.call("POST", `/api/sites/${p.id}/archive`, { key: owner.key })).status).toBe(
      200,
    );
    const all = await h.call("GET", `/api/workspaces/${ws.id}/pages`, { key: owner.key });
    expect(all.data.pages.map((x: any) => x.id)).not.toContain(p.id);
    expect(
      (await h.call("GET", `/api/workspaces/${ws.id}/pages/rows?view=archive`, { key: owner.key }))
        .data.pages,
    ).toMatchObject([{ id: p.id }]);
    const archive = await h.call("GET", `/api/workspaces/${ws.id}/pages?view=archive`, {
      key: owner.key,
    });
    expect(archive.data.pages.map((x: any) => x.id)).toContain(p.id);
    expect((await h.call("GET", `/api/view/${p.subdomain}?track=false`)).status).toBe(404);
    expect((await h.call("POST", `/api/sites/${p.id}/restore`, { key: owner.key })).status).toBe(
      200,
    );
    expect((await h.call("GET", `/api/view/${p.subdomain}?track=false`)).data.access).toBe("allow");
  });

  it("builds a dashboard", async () => {
    const { h, ws, owner, page } = await team();
    await page(owner.key, { name: "Mine" });
    const res = await h.call("GET", `/api/workspaces/${ws.id}/dashboard`, { key: owner.key });
    expect(res.status).toBe(200);
    expect(res.data.stats.myPages).toBe(1);
  });
});

describe("viewer", () => {
  it("frames public pages directly and private pages through a short sign-in link", async () => {
    const { h, owner, page } = await team();
    const pub = await page(owner.key, { name: "Public page", accessLevel: "public" });
    const view = await h.call("GET", `/api/view/${pub.subdomain}?path=/pricing&track=false`);
    expect(view.status).toBe(200);
    expect(view.data).toMatchObject({
      access: "allow",
      frameUrl: `https://${pub.subdomain}.agenticpages.test/pricing`,
      comments: { canComment: false },
    });

    const priv = await page(owner.key, { name: "Private page" });
    const mine = await h.call("GET", `/api/view/${priv.subdomain}?track=false`, { key: owner.key });
    expect(mine.data.access).toBe("allow");
    expect(mine.data.frameUrl).toMatch(
      new RegExp(`^https://${priv.subdomain}\\.agenticpages\\.test/__ap/enter\\?t=`),
    );
    expect(mine.data.header).toMatchObject({ workspaceName: "Acme" });
  });

  it("signs a reader in by email code and lets them comment on a page shared with them", async () => {
    const { h, ws, owner, page } = await team();
    const p = await page(owner.key, { name: "Client brief" });
    expect(
      (
        await h.call("POST", `/api/sites/${p.id}/shares`, {
          key: owner.key,
          json: { email: "client@buyer.com", notify: false },
        })
      ).status,
    ).toBe(201);

    // Without the console's headers the request is refused.
    expect(
      (
        await h.call("POST", "/api/reader/verify", {
          json: { email: "client@buyer.com", code: "123456" },
        })
      ).status,
    ).toBe(403);

    await h.db.insert(readerCodes).values({
      id: "rc_test",
      email: "client@buyer.com",
      codeHash: await sha256Hex("reader|client@buyer.com|123456"),
      expiresAt: new Date(Date.now() + 60_000),
    });
    expect(
      (
        await h.call("POST", "/api/reader/verify", {
          json: { email: "client@buyer.com", code: "654321" },
          headers: APP,
        })
      ).status,
    ).toBe(400);
    const ok = await h.call("POST", "/api/reader/verify", {
      json: { email: "client@buyer.com", code: "123456", name: "Cleo" },
      headers: APP,
    });
    expect(ok.status).toBe(200);
    expect(ok.data.me).toMatchObject({ kind: "reader", email: "client@buyer.com" });
    const cookie = (ok.headers.get("set-cookie") ?? "").split(";")[0]!;
    expect(cookie).toMatch(/ap_reader=/);

    const view = await h.call("GET", `/api/view/${p.subdomain}?track=false`, {
      headers: { cookie },
    });
    expect(view.data).toMatchObject({
      access: "allow",
      role: "comment",
      comments: { canComment: true },
    });

    const posted = await h.call("POST", `/api/sites/${p.id}/comments`, {
      json: { body: "Looks good" },
      headers: { cookie, ...APP },
    });
    expect(posted.status).toBe(201);
    expect(posted.data.thread.author).toMatchObject({ email: "client@buyer.com", team: false });

    const other = await page(owner.key, { name: "Draft product" });
    await h.call("POST", `/api/sites/${other.id}/shares`, {
      key: owner.key,
      json: { email: "client@buyer.com", notify: false },
    });
    const visitors = await h.call("GET", `/api/workspaces/${ws.id}/visitors`, { key: owner.key });
    expect(visitors.status).toBe(200);
    expect(visitors.data.visitors[0].sites).toEqual(
      expect.arrayContaining([
        { id: p.id, name: "Client brief", invitedByMe: true },
        { id: other.id, name: "Draft product", invitedByMe: true },
      ]),
    );
  });

  it("refuses a code after too many wrong tries", async () => {
    const h = makeHarness();
    await h.db.insert(readerCodes).values({
      id: "rc_t",
      email: "x@y.com",
      codeHash: await sha256Hex("reader|x@y.com|111111"),
      expiresAt: new Date(Date.now() + 60_000),
    });
    for (let i = 0; i < 5; i++) {
      expect(
        (
          await h.call("POST", "/api/reader/verify", {
            json: { email: "x@y.com", code: "000000" },
            headers: APP,
          })
        ).status,
      ).toBe(400);
    }
    expect(
      (
        await h.call("POST", "/api/reader/verify", {
          json: { email: "x@y.com", code: "111111" },
          headers: APP,
        })
      ).status,
    ).toBe(429);
  });
});

describe("comments", () => {
  it("threads, replies, resolves and keeps internal notes to editors", async () => {
    const { h, ws, owner, mia, page } = await team();
    const p = await page(owner.key, { name: "Spec", accessLevel: "workspace" });
    const root = await h.call("POST", `/api/sites/${p.id}/comments`, {
      key: mia.key,
      json: { body: "Typo on slide 2", path: "/slides/2", pin: { x: 0.4, y: 120 } },
    });
    expect(root.status).toBe(201);
    const id = root.data.thread.id;
    expect(
      (
        await h.call("POST", `/api/sites/${p.id}/comments`, {
          key: owner.key,
          json: { body: "Fixed", parentId: id },
        })
      ).status,
    ).toBe(201);
    expect(
      (
        await h.call("POST", `/api/sites/${p.id}/comments`, {
          key: owner.key,
          json: { body: "Editors only", internal: true },
        })
      ).status,
    ).toBe(201);

    const forMia = await h.call("GET", `/api/sites/${p.id}/comments`, { key: mia.key });
    expect(forMia.status).toBe(200);
    expect(forMia.data.threads).toHaveLength(1);
    expect(forMia.data.threads[0].replies).toHaveLength(1);
    const forOwner = await h.call("GET", `/api/sites/${p.id}/comments`, { key: owner.key });
    expect(forOwner.data.threads).toHaveLength(2);
    const badge = async (key: string) =>
      (
        await h.call("GET", `/api/workspaces/${ws.id}/pages/metrics/open-comments?ids=${p.id}`, {
          key,
        })
      ).data.items[0];
    expect(await badge(mia.key)).toEqual({ id: p.id, openComments: 1, commentCount: 2 });
    expect(await badge(owner.key)).toEqual({ id: p.id, openComments: 2, commentCount: 3 });

    expect(
      (await h.call("PATCH", `/api/comments/${id}`, { key: owner.key, json: { resolved: true } }))
        .data.thread.resolved,
    ).toBe(true);
    expect(
      (await h.call("GET", `/api/sites/${p.id}/comments?status=open`, { key: mia.key })).data
        .threads,
    ).toHaveLength(0);

    expect(await badge(mia.key)).toMatchObject({ openComments: 0, commentCount: 2 });
    const inbox = await h.call("GET", `/api/workspaces/${ws.id}/comments?filter=all`, {
      key: owner.key,
    });
    expect(inbox.status).toBe(200);
    expect(inbox.data.groups[0].page.id).toBe(p.id);
  });

  it("hides other outside readers' threads when visibility is own", async () => {
    const { h, owner, outsider, page } = await team();
    const other = await h.user("kim@client.com");
    const p = await page(owner.key, { name: "Survey" });
    for (const email of ["sam@other.com", "kim@client.com"]) {
      expect(
        (
          await h.call("POST", `/api/sites/${p.id}/shares`, {
            key: owner.key,
            json: { email, notify: false },
          })
        ).status,
      ).toBe(201);
    }
    expect(
      (
        await h.call("PATCH", `/api/sites/${p.id}/access`, {
          key: owner.key,
          json: { accessLevel: "private", commentVisibility: "own" },
        })
      ).status,
    ).toBe(200);
    expect(
      (
        await h.call("POST", `/api/sites/${p.id}/comments`, {
          key: other.key,
          json: { body: "Kim's note" },
        })
      ).status,
    ).toBe(201);
    await h.call("POST", `/api/sites/${p.id}/comments`, {
      key: owner.key,
      json: { body: "Owner's note" },
    });
    const forSam = await h.call("GET", `/api/sites/${p.id}/comments`, { key: outsider.key });
    expect(forSam.data.visibility).toBe("own");
    expect(forSam.data.threads.map((t: any) => t.body)).toEqual(["Owner's note"]);
    expect(forSam.data.hidden).toBe(1);
    expect(
      (await h.call("GET", `/api/sites/${p.id}/comments`, { key: owner.key })).data.threads,
    ).toHaveLength(2);
  });

  it("stops comments when the workspace turns them off", async () => {
    const { h, ws, owner, mia, page } = await team();
    const p = await page(owner.key, { name: "Quiet", accessLevel: "workspace" });
    await h.call("PATCH", `/api/workspaces/${ws.id}`, {
      key: owner.key,
      json: { commentsEnabled: false },
    });
    expect(
      (
        await h.call("POST", `/api/sites/${p.id}/comments`, {
          key: mia.key,
          json: { body: "Hello?" },
        })
      ).status,
    ).toBe(403);
  });
});

describe("insights", () => {
  it("returns independent traffic and reader sections and keeps the combined report", async () => {
    const { h, owner, mia, page } = await team();
    const site = await page(owner.key, { name: "Reading", accessLevel: "workspace" });
    const path = `/api/sites/${site.id}/stats`;
    const get = (query: string, key = owner.key) => h.call("GET", path + query, { key });
    const empty = await get("?section=readers");
    expect(empty.data).toEqual({ days: 30, readers: [], nextCursor: null });
    const lastAt = new Date();
    await h.db.insert(pageVisits).values(
      Array.from({ length: 51 }, (_, i) => ({
        siteId: site.id,
        email: `reader${String(i).padStart(2, "0")}@example.org`,
        lastAt,
        views: i + 1,
      })),
    );
    const day = (n: number) =>
      new Date(lastAt.getTime() - n * 86_400_000).toISOString().slice(0, 10);
    await h.db.insert(pageViewDays).values(
      [0, 1, 9].map((n) => ({
        siteId: site.id,
        day: day(n),
        visitor: "same",
        views: 3,
      })),
    );
    const combined = (await get("?days=7")).data;
    expect(combined.readers).toHaveLength(50);
    expect(combined).not.toHaveProperty("page");
    const traffic = await get("?section=traffic&days=7");
    expect(traffic.data).toEqual({
      days: 7,
      totals: { views: 6, visitors: 1, comments: 0, openComments: 0 },
      daily: combined.daily,
    });
    expect(traffic.data.daily).toHaveLength(7);
    expect(traffic.data.daily.slice(-2)).toEqual(
      [1, 0].map((n) => ({ day: day(n), views: 3, visitors: 1 })),
    );
    const first = await get("?section=readers");
    expect(first.data).toEqual({
      days: 30,
      readers: combined.readers.slice(0, 25),
      nextCursor: expect.any(String),
    });
    const more = (cursor: string) => `?section=readers&cursor=${encodeURIComponent(cursor)}`;
    const second = await get(more(first.data.nextCursor));
    expect(second.data.readers).toEqual(combined.readers.slice(25));
    const third = await get(more(second.data.nextCursor));
    expect(third.data).toMatchObject({
      nextCursor: null,
      readers: [{ email: "reader50@example.org" }],
    });
    const other = await page(owner.key, { name: "Other report" });
    expect(
      (
        await h.call("GET", `/api/sites/${other.id}/stats${more(first.data.nextCursor)}`, {
          key: owner.key,
        })
      ).status,
    ).toBe(400);
    for (const section of ["readers", "traffic"]) {
      expect((await get(`?section=${section}`, mia.key)).status).toBe(403);
      expect((await h.call("GET", `${path}?section=${section}`)).status).toBe(401);
    }
    for (const query of [
      "?section=unknown",
      "?section=traffic&cursor=other",
      "?section=readers&cursor=invalid",
      "?section=readers&limit=26",
      "?limit=5",
    ]) {
      expect((await get(query)).status, query).toBe(400);
    }
  });

  it("counts views and shows page stats and workspace analytics", async () => {
    const { h, ws, owner, mia, page } = await team();
    const p = await page(owner.key, { name: "Counted", accessLevel: "workspace" });
    await h.call("GET", `/api/view/${p.subdomain}`, { key: mia.key });
    await h.call("GET", `/api/view/${p.subdomain}`, { key: mia.key });
    const stats = await h.call("GET", `/api/sites/${p.id}/stats`, { key: owner.key });
    expect(stats.status).toBe(200);
    expect(JSON.stringify(stats.data)).toContain("mia@acme.com");
    expect(
      (await h.call("GET", `/api/sites/${p.id}/stats`, { key: mia.key })).status,
    ).toBeGreaterThanOrEqual(403);
    const analytics = await h.call("GET", `/api/workspaces/${ws.id}/analytics?days=30`, {
      key: owner.key,
    });
    expect(analytics.status).toBe(200);
  });
});

describe("Personal Drive", () => {
  it("provisions one drive at signup and at activation, including existing users, rejoining and domain joins", async () => {
    const { h, owner, ws, mia, outsider } = await team();
    const root = `/api/workspaces/${ws.id}`;
    const list = async (key: string, base = root) =>
      (await h.call("GET", `${base}/drives`, { key })).data.drives;
    const drives = () =>
      h.env.DB.query(
        "SELECT id, owner_id FROM folders WHERE workspace_id=$1 AND personal=1 AND kind='drive'",
        [ws.id],
      );
    expect((await drives()).rows).toHaveLength(3);
    const [mine] = await list(mia.key);
    expect(mine).toMatchObject({
      name: "Personal Drive",
      personal: true,
      primary: true,
      role: "manage",
      can: { rename: false, delete: false, share: false, join: false },
    });
    expect(await list(owner.key)).toHaveLength(3);
    expect((await list(owner.key))[0].id).not.toBe(mine.id);
    const solo = (await h.call("GET", "/api/workspaces", { key: mia.key })).data.workspaces.find(
      (w: { personal: boolean }) => w.personal,
    );
    const [own] = await list(mia.key, `/api/workspaces/${solo.id}`);
    expect(own.personal).toBe(true);
    expect(own.id).not.toBe(mine.id);
    expect(
      (
        await h.call("POST", `${root}/folders`, {
          key: mia.key,
          json: { parentId: own.id, name: "Wrong workspace" },
        })
      ).status,
    ).toBe(404);
    const invite = (emails: string[]) =>
      h.call("POST", `${root}/members`, { key: owner.key, json: { emails } });
    expect((await invite([outsider.user.email, "new@acme.com"])).status).toBe(201);
    expect((await drives()).rows).toHaveLength(4);
    const fresh = await h.user("new@acme.com");
    await h.user(fresh.user.email);
    expect((await drives()).rows).toHaveLength(5);
    expect((await h.call("POST", `${root}/leave`, { key: mia.key })).status).toBe(200);
    expect((await h.call("GET", `/api/folders/${mine.id}`, { key: mia.key })).status).toBe(404);
    await invite([mia.user.email]);
    expect(await list(mia.key)).toEqual([mine]);
    const another = await h.user("another@acme.com");
    await h.env.DB.query(
      "UPDATE workspaces SET domain='acme.com', domain_verified_at=1, allow_join=1 WHERE id=$1",
      [ws.id],
    );
    for (let i = 0; i < 2; i++) {
      expect((await h.call("POST", `${root}/join`, { key: another.key })).status).toBe(200);
    }
    expect((await drives()).rows).toHaveLength(6);
  });

  it("keeps one primary and pages the full directory for a large team", async () => {
    const { h, ws, owner, mia } = await team();
    const base = `/api/workspaces/${ws.id}`;
    await h.env.DB
      .query(`WITH RECURSIVE n(i) AS (VALUES(1) UNION ALL SELECT i+1 FROM n WHERE i < 101)
      INSERT INTO users(id,clerk_id,email,created_at,updated_at)
      SELECT 'person'||i,'clerk'||i,'member'||i||'@example.com',1,1 FROM n`);
    await h.env.DB.query(
      `INSERT INTO workspace_members(id,workspace_id,user_id,email,role,status,created_at)
      SELECT 'm_'||id,$1,id,email,'member','active',1 FROM users WHERE id LIKE 'person%'`,
      [ws.id],
    );
    const get = async (path: string, key = owner.key) =>
      (await h.call("GET", base + path, { key })).data;
    const first = await get("/drives?limit=100");
    const second = await get("/drives?limit=100&page=2");
    expect(first.page).toMatchObject({ total: 104, pages: 2 });
    const all = [...first.drives, ...second.drives];
    expect(new Set(all.map((d) => d.id)).size).toBe(104);
    expect(all.filter((d) => d.primary)).toEqual([first.drives[0]]);
    expect((await get("/pages?type=drive")).folders).toHaveLength(104);
    expect((await get("/drives", mia.key)).page.total).toBe(1);
  });

  it("keeps the root fixed, denies member access and limits workspace owners to reading even empty folders", async () => {
    const { h, ws, owner, mia, lee, outsider, page } = await team();
    const base = `/api/workspaces/${ws.id}`;
    const key = mia.key;
    const [mine] = (await h.call("GET", `${base}/drives`, { key })).data.drives;
    const folder = `/api/folders/${mine.id}`;
    expect((await h.call("GET", folder, { key })).data).toMatchObject({
      folder: { personal: true, can: mine.can },
      members: [],
    });
    expect((await h.call("PATCH", folder, { key, json: { name: "Changed" } })).status).toBe(409);
    expect((await h.call("DELETE", folder, { key })).status).toBe(409);
    const inside = (
      await h.call("POST", `${base}/folders`, { key, json: { name: "Drafts", parentId: mine.id } })
    ).data.folder;
    expect(inside.can).toMatchObject({ share: false, rename: true, delete: true });
    for (const id of [mine.id, inside.id]) {
      const path = `/api/folders/${id}`;
      expect(
        (
          await h.call("POST", `${path}/members`, {
            key,
            json: { email: lee.user.email, role: "editor" },
          })
        ).status,
      ).toBe(409);
      expect(
        (await h.call("PATCH", `${path}/members/fm_unknown`, { key, json: { role: "viewer" } }))
          .status,
      ).toBe(409);
      expect((await h.call("DELETE", `${path}/members/fm_unknown`, { key })).status).toBe(409);
      for (const { key: other } of [lee, outsider]) {
        expect((await h.call("GET", path, { key: other })).status).toBe(404);
        expect((await h.call("DELETE", path, { key: other })).status).toBe(404);
        expect((await h.call("PATCH", path, { key: other, json: { name: "Other" } })).status).toBe(
          404,
        );
        expect((await h.call("POST", `${base}/drives/${id}/join`, { key: other })).status).toBe(
          404,
        );
      }
      const admin = { key: owner.key };
      expect((await h.call("GET", path, admin)).data).toMatchObject({
        folder: { role: "view", can: mine.can },
        members: [],
      });
      expect((await h.call("DELETE", path, admin)).status).toBe(403);
      expect((await h.call("PATCH", path, { ...admin, json: { name: "Other" } })).status).toBe(403);
      expect(
        (await h.call("POST", `${path}/members`, { ...admin, json: { email: lee.user.email } }))
          .status,
      ).toBe(403);
      expect((await h.call("POST", `${base}/drives/${id}/join`, admin)).status).toBe(404);
      expect(
        (await h.call("POST", `${base}/folders`, { ...admin, json: { name: "New", parentId: id } }))
          .status,
      ).toBe(403);
      for (const query of ["/pages?folder=", "/pages/rows?folder="]) {
        expect((await h.call("GET", base + query + id, admin)).data.pages).toEqual([]);
        expect((await h.call("GET", base + query + id, { key: lee.key })).status).toBe(404);
      }
      expect(
        (
          await h.call("POST", "/api/sites", {
            key: owner.key,
            json: { workspaceId: ws.id, folderId: id },
          })
        ).status,
      ).toBe(404);
    }
    const site = await page(key, { folderId: inside.id });
    expect((await h.call("DELETE", `/api/folders/${inside.id}`, { key })).status).toBe(200);
    expect((await h.call("GET", `/api/sites/${site.id}`, { key })).data.site.folderId).toBe(
      mine.id,
    );
  });

  it("gives owners and active admins read access to private pages only in their workspace", async () => {
    const { h, ws, owner, mia, lee, page } = await team();
    const base = `/api/workspaces/${ws.id}`;
    const get = (key: string, path: string) => h.call("GET", path, { key });
    const members = (await get(owner.key, `${base}/members`)).data.members;
    const path = `${base}/members/${members.find((m: { userId: string }) => m.userId === lee.user.id).id}`;
    const setRole = (role: string) => h.call("PATCH", path, { key: owner.key, json: { role } });
    const [drive] = (await get(mia.key, `${base}/drives`)).data.drives;
    const child = (
      await h.call("POST", `${base}/folders`, {
        key: mia.key,
        json: { parentId: drive.id, name: "Drafts" },
      })
    ).data.folder;
    const rootPage = await page(mia.key);
    const nested = await page(mia.key, { folderId: child.id });
    const site = `/api/sites/${nested.id}`;
    const viewer = `/api/view/${nested.subdomain}?track=false`;
    const solo = (await get(mia.key, "/api/workspaces")).data.workspaces.find(
      (w: { personal: boolean }) => w.personal,
    );
    const [elsewhere] = (await get(mia.key, `/api/workspaces/${solo.id}/drives`)).data.drives;
    const otherSite = (
      await h.call("POST", "/api/sites", { key: mia.key, json: { workspaceId: solo.id } })
    ).data.site;
    expect((await get(lee.key, site)).status).toBe(404);
    expect((await setRole("admin")).status).toBe(200);
    for (const { key, user } of [owner, lee]) {
      const list = (await get(key, `${base}/drives`)).data;
      expect(list.page.total).toBe(3);
      expect(list.drives.filter((d: { primary: boolean }) => d.primary)).toEqual([list.drives[0]]);
      expect(list.drives[0]).toMatchObject({
        name: "Personal Drive",
        owner: { id: user.id },
        role: "manage",
      });
      expect(list.drives).toContainEqual(
        expect.objectContaining({
          id: drive.id,
          role: "view",
          name: expect.stringContaining(mia.user.email),
          owner: expect.objectContaining({ id: mia.user.id }),
          personal: true,
          primary: false,
          can: drive.can,
        }),
      );
      const root = (await get(key, `${base}/pages?folder=${drive.id}`)).data;
      expect(root.folders).toMatchObject([{ id: child.id, role: "view" }]);
      expect(root.pages).toMatchObject([{ id: rootPage.id, role: "view" }]);
      expect((await get(key, `${base}/pages?folder=${child.id}`)).data.pages).toMatchObject([
        { id: nested.id, folderName: "Drafts", folderId: child.id, role: "view" },
      ]);
      expect((await get(key, `${base}/pages/rows?folder=${child.id}`)).data.pages).toMatchObject([
        { id: nested.id, role: "view", folderId: child.id },
      ]);
      expect(
        (await get(key, `${base}/pages/rows?view=sites&limit=1&page=2`)).data.page,
      ).toMatchObject({ total: 2, pages: 2 });
      for (const suffix of ["/pages", "/pages/rows", "/pages?view=shared-with-me"]) {
        expect((await get(key, base + suffix)).data.pages).toEqual([]);
      }
      expect((await get(key, site)).data.site.folderId).toBe(child.id);
      expect((await get(key, viewer)).data).toMatchObject({
        access: "allow",
        role: "view",
        comments: { canComment: false, canSeeInternal: false },
      });
      expect((await get(key, `/api/folders/${elsewhere.id}`)).status).toBe(404);
      expect((await get(key, `${base}/pages/rows?folder=${elsewhere.id}`)).status).toBe(404);
      expect((await get(key, `/api/sites/${otherSite.id}`)).status).toBe(404);
      expect((await h.call("PATCH", site, { key, json: { name: "Edited" } })).status).toBe(403);
      expect((await h.call("PATCH", site, { key, json: { folderId: null } })).status).toBe(403);
      expect(
        (await h.call("PATCH", `${site}/access`, { key, json: { accessLevel: "public" } })).status,
      ).toBe(403);
      expect((await h.call("POST", `${site}/comments`, { key, json: { body: "No" } })).status).toBe(
        403,
      );
      expect(
        (
          await h.call("POST", `${site}/shares`, {
            key,
            json: { email: user.email, notify: false },
          })
        ).status,
      ).toBe(403);
      expect((await h.call("POST", `${site}/archive`, { key })).status).toBe(403);
      expect((await h.call("DELETE", site, { key })).status).toBe(403);
    }
    expect((await setRole("member")).status).toBe(200);
    expect((await get(lee.key, `${base}/drives`)).data.drives).toHaveLength(1);
    expect((await get(lee.key, site)).status).toBe(404);
    expect((await get(lee.key, viewer)).data.access).toBe("forbidden");
    expect((await get(lee.key, `${base}/pages/rows?folder=${child.id}`)).status).toBe(404);
    expect((await setRole("admin")).status).toBe(200);
    expect((await h.call("DELETE", path, { key: owner.key })).status).toBe(200);
    expect((await get(lee.key, `${base}/drives`)).status).toBe(404);
    expect((await get(lee.key, site)).status).toBe(404);
    expect((await h.call("POST", `${site}/archive`, { key: mia.key })).status).toBe(200);
    expect((await get(owner.key, `${base}/pages/rows?view=archive`)).data.page.total).toBe(0);
    expect((await get(owner.key, site)).status).toBe(404);
  });

  it("keeps the private folder hidden when an ordinary member receives a page invitation", async () => {
    const { h, ws, owner, mia, lee, page } = await team();
    const base = `/api/workspaces/${ws.id}`;
    const key = lee.key;
    const site = await page(mia.key);
    const path = `/api/sites/${site.id}`;
    const [drive] = (await h.call("GET", `${base}/drives`, { key: mia.key })).data.drives;
    expect(site.folderId).toBe(drive.id);
    expect((await h.call("GET", path, { key })).status).toBe(404);
    expect((await h.call("GET", `${base}/pages/rows?view=sites`, { key })).data.pages).toEqual([]);
    expect(
      (await h.call("GET", `${base}/pages/metrics/owners?ids=${site.id}`, { key })).data.items,
    ).toEqual([]);
    expect(
      (await h.call("GET", `${base}/dashboard/traffic?group=site`, { key: owner.key })).data.items,
    ).toEqual([]);
    expect(
      JSON.stringify((await h.call("GET", `${base}/activity`, { key: owner.key })).data),
    ).not.toContain(site.id);
    expect(
      (
        await h.call("POST", `${path}/shares`, {
          key: mia.key,
          json: { email: lee.user.email, notify: false, role: "view" },
        })
      ).status,
    ).toBe(201);
    expect((await h.call("GET", path, { key })).data.site.folderId).toBeNull();
    for (const query of ["/pages/rows?view=sites", "/pages?view=sites"]) {
      expect((await h.call("GET", base + query, { key })).data.pages).toMatchObject([
        { id: site.id, folderId: null, role: "view" },
      ]);
    }
    expect((await h.call("PATCH", path, { key, json: { folderId: null } })).status).toBe(403);
    const teamDrive = await h.call("POST", `${base}/folders`, {
      key: mia.key,
      json: { name: "Team", kind: "drive" },
    });
    const move = (folderId: string | null) =>
      h.call("PATCH", path, { key: mia.key, json: { folderId } });
    expect((await move(teamDrive.data.folder.id)).status).toBe(200);
    expect((await h.call("PATCH", path, { key: owner.key, json: { folderId: null } })).status).toBe(
      403,
    );
    expect((await h.call("PATCH", path, { key, json: { folderId: null } })).status).toBe(403);
    expect((await move(null)).data.site.folderId).toBe(drive.id);
  });

  it("reserves the name on creation and rename even with case, spacing or invisible characters", async () => {
    const { h, ws, mia } = await team();
    const key = mia.key;
    const create = (name: string) =>
      h.call("POST", `/api/workspaces/${ws.id}/folders`, {
        key,
        json: { name, kind: "drive" },
      });
    const other = await create("Personal Drive Archive");
    expect(other.status).toBe(201);
    for (const name of [
      "Personal Drive",
      "  PERSONAL   drive ",
      "Personal\u00A0Drive",
      "Ｐersonal Drive",
      "Per\u200Bsonal Drive",
    ]) {
      for (const result of [
        await create(name),
        await h.call("PATCH", `/api/folders/${other.data.folder.id}`, { key, json: { name } }),
      ]) {
        expect(result.status).toBe(400);
        expect(JSON.stringify(result.data)).toContain("reserved_drive_name");
      }
    }
  });
});

describe("Open workspace drives", () => {
  it("caps avatar previews, counts every active member once and drops former members", async () => {
    const { h, ws, owner, mia, lee } = await team();
    const base = `/api/workspaces/${ws.id}`;
    const emails = ["ali@acme.com", "jo@acme.com", "dev@acme.com"];
    const key = owner.key;
    expect((await h.call("POST", `${base}/members`, { key, json: { emails } })).status).toBe(201);
    const id = (
      await h.call("POST", `${base}/folders`, { key, json: { kind: "drive", name: "Design" } })
    ).data.folder.id;
    const readers = [mia, lee];
    for (const email of emails) readers.push(await h.user(email));
    for (const reader of readers) {
      expect((await h.call("POST", `${base}/drives/${id}/join`, { key: reader.key })).status).toBe(
        200,
      );
    }
    const preview = async () =>
      (await h.call("GET", `${base}/drives`, { key: mia.key })).data.drives.find(
        (d: { id: string }) => d.id === id,
      );
    const drive = await preview();
    expect(drive.memberCount).toBe(6);
    expect(drive.members).toHaveLength(5);
    expect(drive.members[0].id).toBe(owner.user.id);
    expect(new Set(drive.members.map((m: { id: string }) => m.id)).size).toBe(5);
    const former = drive.members.find(
      (m: { id: string }) => m.id !== owner.user.id && m.id !== mia.user.id,
    );
    const members = (await h.call("GET", `${base}/members`, { key })).data.members;
    const ref = members.find((m: { userId: string }) => m.userId === former.id).id;
    expect((await h.call("DELETE", `${base}/members/${ref}`, { key })).status).toBe(200);
    const after = await preview();
    expect(after.memberCount).toBe(5);
    expect(after.members).toHaveLength(5);
    expect(after.members).not.toContainEqual(expect.objectContaining({ id: former.id }));
  });

  it("keeps shared drives joinable once, rejects outsiders and grants editing without management", async () => {
    const { h, owner, ws, mia, outsider, page } = await team();
    const path = `/api/workspaces/${ws.id}/drives`;
    const created = await h.call("POST", `/api/workspaces/${ws.id}/folders`, {
      key: owner.key,
      json: { kind: "drive", name: "Team" },
    });
    expect(created.status).toBe(201);
    const list = await h.call("GET", path, { key: mia.key });
    expect(list.data.drives).toHaveLength(2);
    const drive = list.data.drives[1];
    expect(drive).toMatchObject({
      id: created.data.folder.id,
      primary: false,
      personal: false,
      role: "none",
      can: { join: true },
    });
    expect(drive).toMatchObject({ members: [], memberCount: 0 });
    expect(drive).not.toHaveProperty("owner");
    const site = await page(owner.key, { folderId: drive.id });
    expect(site.folderId).toBe(drive.id);
    const join = `${path}/${drive.id}/join`;
    expect((await h.call("POST", join, { key: outsider.key })).status).toBe(404);
    const change = () =>
      h.call("PATCH", `/api/sites/${site.id}`, { key: mia.key, json: { name: "Edited" } });
    expect((await change()).status).toBe(404);
    for (let i = 0; i < 2; i++) {
      expect((await h.call("POST", join, { key: mia.key })).status).toBe(200);
    }
    expect((await change()).status).toBe(200);
    expect(
      (await h.call("PATCH", `/api/sites/${site.id}`, { key: mia.key, json: { folderId: null } }))
        .status,
    ).toBe(403);
    expect(
      (await h.call("PATCH", `/api/folders/${drive.id}`, { key: mia.key, json: { name: "Other" } }))
        .status,
    ).toBe(403);
    expect(
      (
        await h.call("PATCH", `/api/sites/${site.id}/access`, {
          key: mia.key,
          json: { accessLevel: "public" },
        })
      ).status,
    ).toBe(403);
    expect((await h.call("GET", path, { key: mia.key })).data.drives).toMatchObject([
      { personal: true, memberCount: 1, members: [{ id: mia.user.id }] },
      {
        id: drive.id,
        role: "edit",
        owner: { id: owner.user.id },
        memberCount: 2,
        members: [{ id: owner.user.id }, { id: mia.user.id }],
      },
    ]);
    expect((await h.call("GET", `/api/sites/${site.id}`, { key: mia.key })).data.site.role).toBe(
      "edit",
    );
    expect(
      (
        await h.call("PATCH", `/api/sites/${site.id}`, {
          key: mia.key,
          json: { headerEnabled: false },
        })
      ).status,
    ).toBe(200);
    expect((await h.call("DELETE", `/api/folders/${drive.id}`, { key: owner.key })).status).toBe(
      200,
    );
  });
});
