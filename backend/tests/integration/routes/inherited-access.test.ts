/** `inheritedFrom`: the nearest shared folder or drive that gives people access to a page. */
import { expect, it, vi } from "vitest";

import { addToFolder, createFolder, invite, sharingTeam } from "../../support/sharing-fixture";

it("names the nearest shared folder on the page and on every row", async () => {
  const fixture = await sharingTeam();
  const { h: harness, base, owner, mia, lee, drive, nested, page } = fixture;
  const fromDrive = { id: drive.id, name: "Drive", kind: "drive", memberCount: 2 };
  const inside = await page(mia.key, { name: "Inside", folderId: nested.id });
  const alone = await createFolder(fixture, mia.key, { name: "Only me" });
  const plain = await page(mia.key, { name: "Plain", folderId: alone.id });
  const sources = async (key: string, id: string): Promise<unknown[]> => {
    const detail = (await harness.get(`/api/sites/${id}`, { key })).field("site");
    const listed = [];
    for (const path of ["pages", "pages/rows"]) {
      const rows = (await harness.get(`${base}/${path}?view=sites`, { key })).field("pages");
      listed.push(rows.find((row) => row.id === id)?.inheritedFrom);
    }
    return [detail.inheritedFrom, ...listed];
  };
  for (const { key } of [owner, mia, lee]) {
    expect(await sources(key, inside.id)).toEqual([fromDrive, fromDrive, fromDrive]);
  }
  expect(await sources(mia.key, plain.id)).toEqual([null, null, null]);
  await addToFolder(fixture, mia.key, { id: nested.id, email: lee.user.email });
  const near = { id: nested.id, name: "Nested", kind: "folder", memberCount: 2 };
  expect(await sources(lee.key, inside.id)).toEqual([near, near, near]);
});

it("does not name a folder that the reader cannot open", async () => {
  const fixture = await sharingTeam();
  const { h: harness, mia, outsider, drive, page } = fixture;
  const site = await page(mia.key, { name: "Shared out", folderId: drive.id });
  await invite(fixture, mia.key, { id: site.id, email: outsider.user.email });
  const detail = await harness.get(`/api/sites/${site.id}`, { key: outsider.key });
  expect(detail.field("site").inheritedFrom).toBeNull();
  expect(JSON.stringify(detail.data)).not.toContain(drive.id);
});

it("reads the shared folders of a whole list with one query", async () => {
  const { h: harness, base, mia } = await sharingTeam();
  const queries = vi.spyOn(harness.env.DB, "query");
  await harness.get(`${base}/pages/rows?view=sites`, { key: mia.key });
  const texts = queries.mock.calls.map(([query]) => JSON.stringify(query));
  queries.mockRestore();
  expect(texts.filter((text) => text.includes("AS ancestors"))).toHaveLength(1);
});
