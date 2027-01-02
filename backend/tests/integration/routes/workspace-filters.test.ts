/** Lists over all workspaces can be limited to one; the dashboard counts its own workspace only. */
import { expect, it } from "vitest";

import { viewerActivity } from "../../../db/schema";
import { names, sharingTeam } from "../../support/sharing-fixture";
import { team } from "../../support/team-fixture";

it("limits viewers and links to the chosen workspace", async () => {
  const { h: harness, ws, mia, outsider, page } = await team();
  const { key } = mia;
  const inside = await page(key, { name: "Inside" });
  const made = await harness.post("/api/workspaces", { key, json: { name: "Second" } });
  const second = made.field("workspace").id;
  const other = await page(key, { name: "Elsewhere", workspaceId: second });
  await harness.db.insert(viewerActivity).values([
    { id: "va_1", siteId: inside.id, email: "one@example.com", verifiedAt: new Date(1000) },
    { id: "va_2", siteId: other.id, email: "two@example.com", verifiedAt: new Date(2000) },
  ]);
  const links = async (query: string): Promise<string[]> =>
    names((await harness.get(`/api/sites/links${query}`, { key })).field("links")).toSorted();
  const viewers = async (query: string): Promise<string[]> =>
    (await harness.get(`/api/viewers${query}`, { key }))
      .field("viewers")
      .map(({ email }) => email)
      .toSorted();
  expect(await links("")).toEqual(["Elsewhere", "Inside"]);
  expect(await links(`?workspace=${ws.id}`)).toEqual(["Inside"]);
  expect(await links(`?workspace=${second}`)).toEqual(["Elsewhere"]);
  expect(await viewers("")).toEqual(["one@example.com", "two@example.com"]);
  expect(await viewers(`?workspace=${ws.id}`)).toEqual(["one@example.com"]);
  const total = await harness.get(`/api/viewers?workspace=${ws.id}`, { key });
  expect(total.field("page").total).toBe(1);
  for (const path of ["/api/viewers", "/api/sites/links"]) {
    const refused = await harness.get(`${path}?workspace=${ws.id}`, { key: outsider.key });
    expect(refused.status).toBe(404);
  }
});

it("counts only the starred items that the Starred view of this workspace shows", async () => {
  const { h: harness, base, mia, drive, page } = await sharingTeam();
  const { key } = mia;
  const made = await harness.post("/api/workspaces", { key, json: { name: "Second" } });
  const second = made.field("workspace").id;
  const other = await page(key, { name: "Elsewhere", workspaceId: second });
  const mine = await page(key, { name: "Mine" });
  const gone = await page(key, { name: "Gone" });
  for (const json of [
    { type: "page", id: other.id },
    { type: "page", id: mine.id },
    { type: "page", id: gone.id },
    { type: "folder", id: drive.id },
  ]) {
    expect((await harness.put("/api/stars", { key, json })).status).toBe(200);
  }
  expect((await harness.post(`/api/sites/${gone.id}/archive`, { key })).status).toBe(200);
  const starred = async (path: string): Promise<unknown> =>
    (await harness.get(`${path}/dashboard`, { key })).field("stats").starred;
  expect(await starred(base)).toBe(2);
  expect(await starred(`/api/workspaces/${second}`)).toBe(1);
});
