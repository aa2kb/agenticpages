/** Search and order work inside the chosen view, in the directory and in the page rows. */
import { expect, it } from "vitest";

import { names, sharingTeam } from "../../support/sharing-fixture";

it("searches within the chosen view and never outside it", async () => {
  const { h: harness, base, mia, lee, drive, page } = await sharingTeam();
  const starred = await page(mia.key, { name: "Starred page" });
  const json = { type: "page", id: starred.id };
  expect((await harness.put("/api/stars", { key: mia.key, json })).status).toBe(200);
  const search = async (key: string, query: string): Promise<string[]> => {
    const path = `${query}&q=PAGE&sort=name`;
    const rows = names((await harness.get(`${base}/pages/rows?${path}`, { key })).field("pages"));
    const found = await harness.get(`${base}/pages?${path}`, { key });
    expect(names(found.field("pages"))).toEqual(rows);
    return rows;
  };
  expect(await search(mia.key, "view=starred")).toEqual(["Starred page"]);
  expect(await search(mia.key, "view=archive")).toEqual(["Old page"]);
  expect(await search(lee.key, "view=archive")).toEqual([]);
  expect(await search(mia.key, `folder=${drive.id}`)).toEqual(["Drive page"]);
  expect(await search(lee.key, "view=shared-by-me")).toEqual(["Lee page"]);
  expect(await search(mia.key, "view=shared-with-me")).toEqual(["Lee page"]);
  const shared = ["Drive page", "Invited page", "Nested page", "Public page", "Team page"];
  expect(await search(lee.key, "view=shared-with-me")).toEqual(shared);
});

it("still searches everything the caller can open without a view", async () => {
  const { h: harness, base, lee } = await sharingTeam();
  const found = await harness.get(`${base}/pages?q=nested`, { key: lee.key });
  expect(names(found.field("pages"))).toEqual(["Nested page"]);
  expect(names(found.field("folders"))).toEqual(["Nested"]);
});
