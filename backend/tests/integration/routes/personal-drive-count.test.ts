/** A Personal Drive counts the pages that it lists, also the older ones without a stored folder. */
import { inArray } from "drizzle-orm";
import { expect, it } from "vitest";

import { sites } from "../../../db/schema";
import type { Harness, TestUser } from "../../support/harness";
import { required } from "../../support/required";
import { team } from "../../support/team-fixture";

type Place = { harness: Harness; base: string; id: string };
type Team = Awaited<ReturnType<typeof team>> & { base: string };

/** Forget the stored folder, as on pages from before Personal Drives. */
async function unfile(harness: Harness, ...ids: string[]): Promise<void> {
  await harness.db.update(sites).set({ folderId: null }).where(inArray(sites.id, ids));
}

async function ownDrive(harness: Harness, base: string, { key }: TestUser): Promise<string> {
  const drives = (await harness.get(`${base}/drives`, { key })).field("drives");
  return required(drives.find(({ primary }) => primary)).id;
}

/** The count of one drive, after checking that every count and both page lists agree on it. */
async function agreedCount({ harness, base, id }: Place, { key }: TestUser): Promise<number> {
  const getPath = async (path: string): ReturnType<Harness["get"]> => harness.get(path, { key });
  const { pageCount } = (await getPath(`/api/folders/${id}`)).field("folder");
  for (const path of [`${base}/folders?limit=100`, `${base}/pages`]) {
    const row = (await getPath(path)).field("folders").find((folder) => folder.id === id);
    expect(row, path).toMatchObject({ pageCount });
  }
  const opened = (await getPath(`${base}/pages?folder=${id}`)).body("directory");
  expect(opened.folder).toMatchObject({ id, pageCount });
  expect(opened.pages).toHaveLength(pageCount);
  const rows = await getPath(`${base}/pages/rows?folder=${id}`);
  expect(rows.field("page").total).toBe(pageCount);
  expect(rows.field("pages")).toHaveLength(pageCount);
  return pageCount;
}

async function setUp(): Promise<Team> {
  const fixture = await team();
  return { ...fixture, base: `/api/workspaces/${fixture.ws.id}` };
}

it("counts the owner's older page without a folder, as the drive's list does", async () => {
  const { h: harness, base, mia, page } = await setUp();
  const old = await page(mia.key, { name: "Old" });
  await unfile(harness, old.id);
  const id = await ownDrive(harness, base, mia);
  const home = await harness.get(`${base}/pages/rows`, { key: mia.key });
  expect(home.field("pages")).toMatchObject([{ id: old.id, folderId: null }]);
  const listed = (await harness.get(`${base}/folders`, { key: mia.key })).field("folders");
  expect(listed.find((folder) => folder.id === id)?.pageCount).toBe(home.field("page").total);
  await page(mia.key, { name: "Filed" });
  expect(await agreedCount({ harness, base, id }, mia)).toBe(2);
});

it("leaves an archived page without a folder out of the count", async () => {
  const { h: harness, base, mia, page } = await setUp();
  const old = await page(mia.key);
  const archived = await page(mia.key);
  await unfile(harness, old.id, archived.id);
  const answer = await harness.post(`/api/sites/${archived.id}/archive`, { key: mia.key });
  expect(answer.status).toBe(200);
  const id = await ownDrive(harness, base, mia);
  expect(await agreedCount({ harness, base, id }, mia)).toBe(1);
});

it("counts a page without a folder for its owner only, not for members or admins", async () => {
  const { h: harness, base, owner, mia, lee, page } = await setUp();
  const old = await page(mia.key, { accessLevel: "workspace" });
  await page(mia.key);
  await unfile(harness, old.id);
  const id = await ownDrive(harness, base, mia);
  expect(await agreedCount({ harness, base, id }, mia)).toBe(2);
  // An admin opens the drive read-only, and it lists the filed page alone.
  expect(await agreedCount({ harness, base, id }, owner)).toBe(1);
  expect((await harness.get(`/api/folders/${id}`, { key: lee.key })).status).toBe(404);
  const seen = (await harness.get(`${base}/folders`, { key: lee.key })).field("folders");
  expect(seen.map((folder) => folder.id)).not.toContain(id);
  for (const person of [owner, lee]) {
    const own = await ownDrive(harness, base, person);
    expect(await agreedCount({ harness, base, id: own }, person)).toBe(0);
  }
});

it("counts it once for a person with a Personal Drive in two workspaces", async () => {
  const { h: harness, base, mia, page } = await setUp();
  const { key } = mia;
  const all = (await harness.get("/api/workspaces", { key })).field("workspaces");
  const solo = required(all.find(({ personal }) => personal));
  const old = await page(key);
  await unfile(harness, old.id);
  const counts: number[] = [];
  for (const workspace of [base, `/api/workspaces/${solo.id}`]) {
    const id = await ownDrive(harness, workspace, mia);
    counts.push(await agreedCount({ harness, base: workspace, id }, mia));
  }
  expect(counts).toEqual([1, 0]);
});

it("keeps the count of shared drives and of folders in a Personal Drive", async () => {
  const { h: harness, base, mia, page } = await setUp();
  const { key } = mia;
  const parentId = await ownDrive(harness, base, mia);
  const created: string[] = [];
  for (const json of [
    { name: "Team", kind: "drive" },
    { name: "Drafts", parentId },
  ]) {
    created.push((await harness.post(`${base}/folders`, { key, json })).field("folder").id);
  }
  const old = await page(key);
  await unfile(harness, old.id);
  for (const id of created) {
    await page(key, { folderId: id });
    const { pageCount } = (await harness.get(`/api/folders/${id}`, { key })).field("folder");
    expect(pageCount).toBe(1);
    const rows = await harness.get(`${base}/pages/rows?folder=${id}`, { key });
    expect(rows.field("page").total).toBe(1);
  }
});
