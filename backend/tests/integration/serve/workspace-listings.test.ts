import { expect, it } from "vitest";

import { frameTickets } from "../../../db/schema";
import type { TestResponse } from "../../support/harness";
import { fetchHost } from "../../support/testkit";
import { createWorkspaceViewerFixture } from "../../support/workspace-viewer-fixture";

const app = "https://app.agenticpages.test";
const host = "sprinklr.agenticpages.test";
const source = "table.source.agenticpages.test";
const root = `https://${host}/table`;
const frame = { "sec-fetch-dest": "iframe", "sec-fetch-mode": "navigate", referer: `${app}/` };

it("uses the same address for site details, listings, new pages and directory rows", async () => {
  const { h: harness, site, key } = await createWorkspaceViewerFixture();
  const getResource = (path: string): Promise<TestResponse> => harness.get(`/api/${path}`, { key });
  expect((await getResource(`sites/${site.id}`)).field("site")).toMatchObject({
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
    const res = await getResource(path);
    expect((path === "sites" ? res.field("sites") : res.field("pages"))[0]).toMatchObject({
      url: root,
      viewerUrl: root,
    });
  }
  expect((await getResource("sites/links")).field("links")[0]).toMatchObject({ host, url: root });
  expect((await getResource("sites/available-domains")).data).toMatchObject({ domains: [] });
  expect(
    (await harness.post(`/api/sites/${site.id}/domains`, { key, json: { name: "alias" } })).status,
  ).toBe(400);
  const createSite = (subdomain: string): Promise<TestResponse> =>
    harness.post("/api/sites", { key, json: { subdomain } });
  expect((await createSite("sprinklr")).status).toBe(409);
  const second = await createSite("second");
  expect(second.field("site").viewerUrl).toBe(`https://${host}/second`);
  expect((await fetchHost(harness, host, { path: "/second" })).status).toBe(200);
  const other = await harness.user();
  const conflict = await harness.patch("/api/workspaces/current", {
    key: other.key,
    json: { workspaceSubdomain: "table", confirmSubdomain: "table" },
  });
  expect(conflict.status).toBe(409);
});

it.each(["public", "private", "gated"] as const)(
  "reads %s during maintenance without persisting grants or analytics",
  async (access) => {
    const { h: harness, view, key } = await createWorkspaceViewerFixture(access);
    harness.env.AP_READ_ONLY = "1";
    const ticket = new URL((await view(access === "public" ? undefined : key)).field("frameUrl"));
    expect(ticket.search).toMatch(/^\?t=[A-Za-z0-9_-]+$/);
    const path = ticket.pathname + ticket.search;
    expect(
      (
        await fetchHost(harness, source, {
          path,
          headers: { ...frame, "user-agent": "different" },
        })
      ).status,
    ).toBe(404);
    const result = await fetchHost(harness, source, { path, headers: frame });
    expect(result.status).toBe(303);
    const cookie = result.headers.get("set-cookie")!.split(";")[0]!;
    expect(
      (await fetchHost(harness, source, { path: "/", headers: { ...frame, cookie } })).text,
    ).toContain("File contents");
    expect(
      (await fetchHost(harness, source, { path: "/__ap/measure", method: "POST" })).status,
    ).toBe(503);
    expect(harness.hits).toHaveLength(0);
    expect(await harness.db.select().from(frameTickets)).toHaveLength(0);
    harness.env.AP_READ_ONLY = "0";
    expect((await fetchHost(harness, source, { path, headers: frame })).status).toBe(404);
  },
);
