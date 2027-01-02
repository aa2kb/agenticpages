/** Pages that somebody in another workspace shared with the caller personally. */
import { expect, it } from "vitest";

import { workspaces } from "../../../db/schema";
import { addToFolder, createFolder, invite, names, namesIn } from "../../support/sharing-fixture";
import { team } from "../../support/team-fixture";

const current = "/api/workspaces/current";
type Fixture = Awaited<ReturnType<typeof team>>;

/** Mia shares a page in a team drive with the outsider; other pages are public or for the domain. */
async function sharedOutside(): Promise<Fixture & { site: { id: string } }> {
  const fixture = await team();
  const { mia, lee, outsider, page } = fixture;
  const drive = await createFolder(fixture, mia.key, { name: "Secret drive", kind: "drive" });
  await addToFolder(fixture, mia.key, { id: drive.id, email: lee.user.email });
  const site = await page(mia.key, { name: "Offer", folderId: drive.id });
  await page(mia.key, { name: "Public page", accessLevel: "public" });
  await page(mia.key, { name: "Hidden page" });
  await invite(fixture, mia.key, { id: site.id, email: outsider.user.email });
  return { ...fixture, site };
}

it("lists an external page in shared and shared-with-me, without facts about its folder", async () => {
  const fixture = await sharedOutside();
  const { h: harness, outsider, site } = fixture;
  for (const internal of [true, false]) {
    const json = { body: "Have a look", internal };
    const said = await harness.post(`/api/sites/${site.id}/comments`, {
      key: fixture.mia.key,
      json,
    });
    expect(said.status).toBe(201);
  }
  for (const view of ["shared", "shared-with-me"]) {
    const query = { base: current, query: `view=${view}` };
    expect(await namesIn(fixture, outsider, query)).toEqual({ pages: ["Offer"], folders: [] });
  }
  for (const view of ["shared-by-me", "all", "starred"]) {
    const query = { base: current, query: `view=${view}` };
    expect((await namesIn(fixture, outsider, query)).pages).toEqual([]);
  }
  for (const view of ["sites", "archive"]) {
    const rows = await harness.get(`${current}/pages/rows?view=${view}`, { key: outsider.key });
    expect(rows.field("pages")).toEqual([]);
  }
  const facts = {
    id: site.id,
    external: { workspaceName: "Acme" },
    role: "view",
    folderId: null,
    inheritedFrom: null,
  };
  const key = outsider.key;
  const rows = await harness.get(`${current}/pages/rows?view=shared`, { key });
  expect(rows.field("pages")).toEqual([expect.objectContaining(facts)]);
  const directory = await harness.get(`${current}/pages?view=shared`, { key });
  const numbers = { folderName: null, guestCount: 0, commentCount: 1, openComments: 1 };
  expect(directory.field("pages")).toEqual([expect.objectContaining({ ...facts, ...numbers })]);
  expect(JSON.stringify([rows.data, directory.data])).not.toContain("Secret drive");
});

it("searches, sorts and counts external pages with those of the workspace", async () => {
  const { h: harness, outsider } = await sharedOutside();
  const { key } = outsider;
  const own = await harness.post("/api/sites", {
    key,
    json: { name: "Another", accessLevel: "public" },
  });
  expect(own.status).toBe(201);
  const listShared = async (query: string): Promise<{ pages: string[]; total: number }> => {
    const answer = await harness.get(`${current}/pages/rows?view=shared&${query}`, { key });
    return { pages: names(answer.field("pages")), total: answer.field("page").total };
  };
  expect(await listShared("sort=name")).toEqual({ pages: ["Another", "Offer"], total: 2 });
  expect(await listShared("sort=name&limit=1&page=2")).toEqual({ pages: ["Offer"], total: 2 });
  expect(await listShared("q=off")).toEqual({ pages: ["Offer"], total: 1 });
});

it("leaves a page to its own workspace when the caller is a member there", async () => {
  const fixture = await sharedOutside();
  const { h: harness, ws, mia, lee, site } = fixture;
  await invite(fixture, mia.key, { id: site.id, email: lee.user.email });
  const made = await harness.post("/api/workspaces", { key: lee.key, json: { name: "Lee & Co" } });
  const other = `/api/workspaces/${made.field("workspace").id}`;
  const query = "view=shared-with-me";
  expect((await namesIn(fixture, lee, { base: other, query })).pages).toEqual([]);
  const inside = await harness.get(`/api/workspaces/${ws.id}/pages/rows?${query}`, {
    key: lee.key,
  });
  expect(inside.field("pages")).toContainEqual(
    expect.objectContaining({ id: site.id, external: null }),
  );
});

it("drops an external page when its workspace turns client access off or the page is archived", async () => {
  const fixture = await sharedOutside();
  const { h: harness, mia, outsider, site } = fixture;
  const view = { base: current, query: "view=shared" };
  await harness.db.update(workspaces).set({ clientAccess: false });
  expect((await namesIn(fixture, outsider, view)).pages).toEqual([]);
  await harness.db.update(workspaces).set({ clientAccess: true });
  expect((await namesIn(fixture, outsider, view)).pages).toEqual(["Offer"]);
  expect((await harness.post(`/api/sites/${site.id}/archive`, { key: mia.key })).status).toBe(200);
  expect((await namesIn(fixture, outsider, view)).pages).toEqual([]);
});
