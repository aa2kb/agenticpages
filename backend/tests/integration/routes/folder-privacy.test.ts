/** A folder's ID, name and trail reach only the people who can open that folder. */
import { expect, it } from "vitest";

import type { Harness, TestUser } from "../../support/harness";
import type { Fields } from "../../support/read-response";
import { team } from "../../support/team-fixture";

type Team = Awaited<ReturnType<typeof team>>;
type Lists = { base: string; site: Fields["site"] };

async function createFolder(
  { h: harness, ws }: Team,
  key: string,
  json: { name: string; kind?: string; parentId?: string },
): Promise<Fields["folder"]> {
  const created = await harness.post(`/api/workspaces/${ws.id}/folders`, { key, json });
  expect(created.status).toBe(201);
  return created.field("folder");
}

async function sharePage(harness: Harness, site: Fields["site"], email: string): Promise<void> {
  const owner = await harness.user("mia@acme.com");
  const json = { email, notify: false, role: "view" };
  expect(
    (await harness.post(`/api/sites/${site.id}/shares`, { key: owner.key, json })).status,
  ).toBe(201);
}

/** Every list that can show this page, as the reader sees it. */
async function listedPages(
  { h: harness }: Team,
  { base, site }: Lists,
  reader: TestUser,
): Promise<object[]> {
  const { key } = reader;
  expect(
    (await harness.put("/api/stars", { key, json: { type: "page", id: site.id } })).status,
  ).toBe(200);
  const rows = [];
  for (const query of [
    "pages?view=sites",
    "pages?view=starred",
    "pages?q=forecast",
    "pages/rows?view=sites",
    "pages/rows?view=starred",
  ]) {
    rows.push(...(await harness.get(`${base}/${query}`, { key })).field("pages"));
  }
  const shown = (await harness.get(`${base}/dashboard`, { key })).data;
  expect(JSON.stringify(shown)).toContain(site.id);
  rows.push(...(await harness.get(`${base}/pages?view=shared`, { key })).field("pages"));
  return rows;
}

it("hides the folder of a shared page from colleagues and guests who cannot open it", async () => {
  const fixture = await team();
  const { h: harness, ws, owner, mia, lee, outsider, page } = fixture;
  const base = `/api/workspaces/${ws.id}`;
  const drive = await createFolder(fixture, mia.key, { name: "Hidden drive", kind: "drive" });
  const folder = await createFolder(fixture, mia.key, {
    name: "Secret plans",
    parentId: drive.id,
  });
  const site = await page(mia.key, { name: "Forecast", folderId: folder.id });
  await sharePage(harness, site, lee.user.email);
  await sharePage(harness, site, outsider.user.email);

  for (const reader of [lee, outsider]) {
    const detail = await harness.get(`/api/sites/${site.id}`, { key: reader.key });
    expect(detail.field("site")).toMatchObject({ folderId: null, role: "view" });
  }
  const hidden = await listedPages(fixture, { base, site }, lee);
  expect(hidden).toHaveLength(6);
  for (const row of hidden) expect(row).toMatchObject({ id: site.id, folderId: null });
  expect(JSON.stringify(hidden)).not.toContain("Secret plans");
  const dashboard = await harness.get(`${base}/dashboard`, { key: lee.key });
  expect(JSON.stringify(dashboard.data)).not.toMatch(/Secret plans|fd_/);

  // The folder's owner and workspace administrators can open the folder, so they still see it.
  for (const reader of [mia, owner]) {
    const detail = await harness.get(`/api/sites/${site.id}`, { key: reader.key });
    expect(detail.field("site").folderId).toBe(folder.id);
    const listed = await harness.get(`${base}/pages?view=sites`, { key: reader.key });
    expect(listed.field("pages")).toMatchObject([
      { folderId: folder.id, folderName: "Secret plans" },
    ]);
  }
  expect((await harness.get(`/api/folders/${folder.id}`, { key: lee.key })).status).toBe(404);
});

it("does not give the drive of a folder that is shared on its own", async () => {
  const fixture = await team();
  const { h: harness, ws, mia, lee } = fixture;
  const drive = await createFolder(fixture, mia.key, { name: "Hidden drive", kind: "drive" });
  const folder = await createFolder(fixture, mia.key, { name: "Shared", parentId: drive.id });
  const json = { email: lee.user.email, role: "viewer" };
  expect(
    (await harness.post(`/api/folders/${folder.id}/members`, { key: mia.key, json })).status,
  ).toBe(201);

  const detail = await harness.get(`/api/folders/${folder.id}`, { key: lee.key });
  expect(detail.field("folder").parentId).toBeNull();
  const opened = await harness.get(`/api/workspaces/${ws.id}/pages?folder=${folder.id}`, {
    key: lee.key,
  });
  expect(opened.field("breadcrumb").map(({ name }) => name)).toEqual(["Shared"]);
  expect(JSON.stringify(opened.data)).not.toContain(drive.id);
  const own = await harness.get(`/api/folders/${folder.id}`, { key: mia.key });
  expect(own.field("folder").parentId).toBe(drive.id);
});

it("hides the folder from a page owner who lost access to it, in every answer", async () => {
  const fixture = await team();
  const { h: harness, ws, mia, lee, page } = fixture;
  const { key } = lee;
  const folder = await createFolder(fixture, mia.key, { name: "Secret plans" });
  const json = { email: lee.user.email, role: "editor" };
  const members = `/api/folders/${folder.id}/members`;
  const member = (await harness.post(members, { key: mia.key, json })).field("member");
  const site = await page(key, { folderId: folder.id });
  expect(site.folderId).toBe(folder.id);
  expect((await harness.delete(`${members}/${member.id}`, { key: mia.key })).status).toBe(200);

  const path = `/api/sites/${site.id}`;
  for (const answer of [
    await harness.get(path, { key }),
    await harness.patch(path, { key, json: { name: "Renamed" } }),
    await harness.patch(`${path}/access`, { key, json: { accessLevel: "workspace" } }),
    await harness.post(`${path}/archive`, { key }),
    await harness.post(`${path}/restore`, { key }),
  ]) {
    expect(answer.status).toBe(200);
    expect(answer.field("site").folderId).toBeNull();
  }
  const listed = await harness.get(`/api/sites?workspace=${ws.id}`, { key });
  expect(listed.field("sites")).toMatchObject([{ id: site.id, folderId: null }]);
  const moved = await harness.patch(path, { key, json: { folderId: null } });
  expect(moved.field("site").folderId).toEqual(expect.any(String));
});

it("leaves the folder out when a platform admin lists every site", async () => {
  const fixture = await team();
  const { h: harness, mia, page } = fixture;
  const site = await page(mia.key);
  const admin = await harness.user("admin@example.com");
  const listed = await harness.get("/api/sites?all=true", { key: admin.key });
  expect(listed.field("sites")).toMatchObject([{ id: site.id, folderId: null }]);
  const detail = await harness.get(`/api/sites/${site.id}`, { key: admin.key });
  expect(detail.field("site")).toMatchObject({ folderId: null, role: "manage" });
});
