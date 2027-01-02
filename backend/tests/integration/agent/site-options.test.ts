/** The options of the tools that publish a site, find one and choose its audience. */
import { expect, it } from "vitest";

import { sites, workspaces } from "../../../db/schema";
import { toolOutput } from "../../agent/tool-output";
import { callTool } from "../../support/mcp";
import { team } from "../../support/team-fixture";

const files = [{ path: "index.html", content: "<h1>Hi</h1>" }];

it("publishes to the chosen workspace, and finds the site there again", async () => {
  const { h: harness, ws, mia } = await team();
  const made = await harness.post("/api/workspaces", { key: mia.key, json: { name: "Other" } });
  const other = made.field("workspace").id;
  const args = { site: "plan", files, workspace: other, accessLevel: "workspace" };
  const first = await callTool(harness, { name: "publish_site", args }, mia.key);
  expect(first.data).toMatchObject({ created: true });
  const { id } = toolOutput.site.parse(first.data).site;
  const site = (await harness.get(`/api/sites/${id}`, { key: mia.key })).field("site");
  expect(site).toMatchObject({ workspaceId: other, accessLevel: "workspace" });
  const again = await callTool(harness, { name: "publish_site", args }, mia.key);
  expect(again.data).toMatchObject({ created: false, version: 2, site: { id } });
  const found = { name: "get_site", args: { site: "plan", workspace: other } };
  expect(toolOutput.site.parse((await callTool(harness, found, mia.key)).data).site.id).toBe(id);
  const elsewhere = { name: "get_site", args: { site: "plan", workspace: ws.id } };
  expect((await callTool(harness, elsewhere, mia.key)).isError).toBe(true);
});

it("refuses an audience that the workspace has turned off, before anything is stored", async () => {
  const { h: harness, ws, mia, page } = await team();
  const existing = await page(mia.key, { name: "Old", subdomain: "old-plan" });
  await harness.db.update(workspaces).set({ clientAccess: false });
  const before = await harness.db.select().from(sites);
  const publish = async (site: string, accessLevel: string): Promise<unknown> => {
    const args = { site, files, workspace: ws.id, accessLevel };
    return (await callTool(harness, { name: "publish_site", args }, mia.key)).data;
  };
  const codes = { public: "forbidden", gated: "forbidden", domain: "domain_sharing_off" };
  for (const [level, code] of Object.entries(codes)) {
    expect(await publish("new-plan", level)).toMatchObject({ error: { code } });
    // Publishing never changes the audience of a page that exists.
    expect(await publish(existing.subdomain, level)).toMatchObject({
      error: { code: "access_differs" },
    });
  }
  expect(await harness.db.select().from(sites)).toEqual(before);
  const versions = await harness.get(`/api/sites/${existing.id}/versions`, { key: mia.key });
  expect(versions.field("versions")).toHaveLength(1);
});

it("sets every access and comment option of the API", async () => {
  const { h: harness, mia, page } = await team();
  const site = await page(mia.key, { name: "Plan" });
  const changeAccess = async (args: object): Promise<unknown> => {
    const tool = { name: "set_site_access", args: { site: site.id, ...args } };
    return (await callTool(harness, tool, mia.key)).data;
  };
  for (const accessLevel of ["workspace", "gated", "public", "private"]) {
    expect(await changeAccess({ accessLevel })).toMatchObject({ site: { accessLevel } });
  }
  const options = { commentsEnabled: false, audienceRole: "view", commentVisibility: "own" };
  expect(await changeAccess(options)).toMatchObject({
    site: { ...options, accessLevel: "private" },
  });
  expect(await changeAccess({ commentVisibility: null })).toMatchObject({
    site: { commentVisibility: null },
  });
  expect(await changeAccess({ accessLevel: "domain" })).toMatchObject({
    error: { code: "domain_sharing_off" },
  });
  expect(await changeAccess({ emails: ["sam@other.com"] })).toMatchObject({
    site: { id: site.id, accessLevel: "private" },
    shared: ["sam@other.com"],
  });
  expect(await changeAccess({})).toMatchObject({ error: { code: "invalid_request" } });
});

it("names the matching sites when a name means more than one", async () => {
  const { h: harness, ws, mia, page } = await team();
  const same = [
    await page(mia.key, { name: "Report", subdomain: "report-1" }),
    await page(mia.key, { name: "Report", subdomain: "report-2" }),
  ];
  const get = { name: "get_site", args: { site: "Report", workspace: ws.id } };
  const answer = await callTool(harness, get, mia.key);
  expect(answer.data).toMatchObject({ error: { code: "ambiguous_name" } });
  for (const { id } of same) expect(JSON.stringify(answer.data)).toContain(id);
});
