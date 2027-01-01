import { eq } from "drizzle-orm";
import { expect, it } from "vitest";

import { sites, workspaces } from "../../../db/schema";
import type { Fetched, ServeHarness } from "../../support/testkit";
import { addDomain, fetchHost } from "../../support/testkit";
import { createWorkspaceViewerFixture } from "../../support/workspace-viewer-fixture";

const app = "https://app.agenticpages.test";
const host = "sprinklr.agenticpages.test";
const source = "table.source.agenticpages.test";
const root = `https://${host}/table`;
const frame = { "sec-fetch-dest": "iframe", "sec-fetch-mode": "navigate", referer: `${app}/` };
const top = { "sec-fetch-dest": "document", "sec-fetch-mode": "navigate" };

it("keeps previously issued workspace and site names routable when the allocation policy expands", async () => {
  const { h: harness, site, ws } = await createWorkspaceViewerFixture();
  const workspace = eq(workspaces.id, ws.id);
  await harness.db.update(workspaces).set({ workspaceSubdomain: "roadmap" }).where(workspace);
  await harness.db.update(sites).set({ subdomain: "invites" }).where(eq(sites.id, site.id));
  const viewer = await fetchHost(harness, "roadmap.agenticpages.test", {
    path: "/invites",
    headers: top,
  });
  expect(viewer.status).toBe(200);
  expect(viewer.text).toContain("/viewer/invites");
  const read = await harness.get("/api/view/invites?track=false");
  expect(read.body("viewer").page.viewerUrl).toBe("https://roadmap.agenticpages.test/invites");
});

async function verifyAliases(harness: ServeHarness): Promise<void> {
  for (const legacy of ["table.agenticpages.test", "table.sprinklr.agenticpages.test"]) {
    for (const path of ["/", "/nested/?a=b", "/img/photo.png", "/?ap_raw=1", "/__ap/enter"]) {
      const old = await fetchHost(harness, legacy, { path, headers: top });
      expect(old.status).toBe(404);
      expect(old.headers.has("location")).toBe(false);
    }
    expect((await fetchHost(harness, legacy, { path: "/", method: "HEAD" })).status).toBe(404);
  }
  expect((await fetchHost(harness, "app.agenticpages.test", { path: "/p/table" })).status).toBe(
    404,
  );
  const alias = await fetchHost(harness, "pages.example.org", {
    path: "/nested/?a=b",
    headers: top,
  });
  expect(alias.status).toBe(302);
  expect(alias.headers.get("location")).toBe(`${root}/nested/?a=b`);
  const parent = await fetchHost(harness, host, { path: "/table", method: "HEAD" });
  expect(parent.status).toBe(200);
  expect(parent.headers.get("x-ap-viewer")).toBe("table");
  expect(
    (await fetchHost(harness, "another.agenticpages.test", { path: "/table", method: "HEAD" }))
      .status,
  ).toBe(404);
  for (const path of [
    "/",
    "/other",
    "/table/__ap/enter",
    "/table//example.org",
    "/table%2fother",
  ]) {
    expect((await fetchHost(harness, host, { path })).status).toBe(404);
  }
  expect((await fetchHost(harness, "another.agenticpages.test", { path: "/table" })).status).toBe(
    404,
  );
  expect((await fetchHost(harness, host, { path: "/table", method: "POST" })).status).toBe(405);
}
async function checkFrame(harness: ServeHarness, ticket: URL): Promise<() => Promise<Fetched>> {
  expect(ticket.hostname).toBe(source);
  const start = (): Promise<Fetched> =>
    fetchHost(harness, source, { path: ticket.pathname + ticket.search, headers: frame });
  expect(
    (await fetchHost(harness, source, { path: ticket.pathname + ticket.search, headers: top }))
      .status,
  ).toBe(404);
  const redeemed = await start();
  expect(redeemed.headers.get("location")).toBe("/nested/?slide=2#chart");
  expect((await start()).status).toBe(404);
  const cookie = redeemed.headers.get("set-cookie")!.split(";")[0]!;
  const readResource = (): Promise<Fetched> =>
    fetchHost(harness, source, { path: "/", headers: { ...frame, cookie } });
  const file = await readResource();
  expect(file.text).toContain("File contents");
  expect(file.headers.get("content-security-policy")).toContain(`https://${host}`);
  expect(
    (await fetchHost(harness, source, { path: "/", headers: { ...top, cookie } })).status,
  ).toBe(404);
  expect(
    (
      await fetchHost(harness, source, {
        path: "/img/photo.png",
        headers: {
          "sec-fetch-dest": "image",
          "sec-fetch-mode": "no-cors",
          referer: `https://${source}/`,
          cookie,
        },
      })
    ).text,
  ).toBe("bytes");
  return readResource;
}
it.each(["public", "private", "gated"] as const)(
  "confines %s pages to the correct workspace and source",
  async (access) => {
    const { h: harness, site, key, view, ws } = await createWorkspaceViewerFixture(access);
    await addDomain(harness, site.id, { hostname: "pages.example.org" });
    await verifyAliases(harness);
    const anon = await view();
    if (access !== "public") {
      expect(anon.data).toMatchObject({ access: "sign_in", frameUrl: null, page: null });
    }
    if (access === "private") {
      expect((await view((await harness.user()).key)).field("access")).toBe("forbidden");
    }
    expect((await harness.get("/api/view/table", { key })).data).toMatchObject({
      frameUrl: null,
    });
    const allowed = access === "public" ? anon : await view(key);
    expect(allowed.data).toMatchObject({
      domainViewer: true,
      access: "allow",
      page: { viewerUrl: root, url: root },
    });
    const ticket = new URL(allowed.field("frameUrl"));
    const readResource = await checkFrame(harness, ticket);
    const workspace = eq(workspaces.id, ws.id);
    await harness.db.update(workspaces).set({ workspaceSubdomain: "renamed" }).where(workspace);
    expect((await readResource()).status).toBe(404);
    expect((await view(key)).status).toBe(404);
    expect((await fetchHost(harness, host, { path: "/table" })).status).toBe(404);
    expect((await fetchHost(harness, "renamed.agenticpages.test", { path: "/table" })).status).toBe(
      200,
    );
    await harness.db.update(sites).set({ archivedAt: new Date() });
    expect((await fetchHost(harness, "renamed.agenticpages.test", { path: "/table" })).status).toBe(
      404,
    );
  },
);
