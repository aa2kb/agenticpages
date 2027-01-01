import { expect, it } from "vitest";

import type { TestUser, Harness } from "../../support/harness";
import type { Fields } from "../../support/read-response";
import { required } from "../../support/required";
import { team } from "../../support/team-fixture";

type CheckDriveRightsOptions = {
  harness: Harness;
  owner: TestUser;
  mine: Fields["drives"][number];
  path: string;
  id: string;
  base: string;
  ws: Fields["workspace"];
  lee: TestUser;
};
async function checkDriveRights({
  harness,
  owner,
  mine,
  path,
  id,
  base,
  ws,
  lee,
}: CheckDriveRightsOptions): Promise<void> {
  const admin = { key: owner.key };
  expect((await harness.get(path, admin)).data).toMatchObject({
    folder: { role: "view", can: mine.can },
    members: [],
  });
  expect((await harness.delete(path, admin)).status).toBe(403);
  expect((await harness.patch(path, { ...admin, json: { name: "Other" } })).status).toBe(403);
  expect(
    (await harness.post(`${path}/members`, { ...admin, json: { email: lee.user.email } })).status,
  ).toBe(403);
  expect((await harness.post(`${base}/drives/${id}/join`, admin)).status).toBe(404);
  expect(
    (await harness.post(`${base}/folders`, { ...admin, json: { name: "New", parentId: id } }))
      .status,
  ).toBe(403);
  for (const query of ["/pages?folder=", "/pages/rows?folder="]) {
    expect((await harness.get(base + query + id, admin)).field("pages")).toEqual([]);
    expect((await harness.get(base + query + id, { key: lee.key })).status).toBe(404);
  }
  expect(
    (
      await harness.post("/api/sites", {
        key: owner.key,
        json: { workspaceId: ws.id, folderId: id },
      })
    ).status,
  ).toBe(404);
}
it("keeps the root fixed, denies member access and limits workspace owners to reading even empty folders", async () => {
  const { h: harness, ws, owner, mia, lee, outsider, page } = await team();
  const base = `/api/workspaces/${ws.id}`;
  const key = mia.key;
  const mine = required((await harness.get(`${base}/drives`, { key })).field("drives")[0]);
  const folder = `/api/folders/${mine.id}`;
  expect((await harness.get(folder, { key })).data).toMatchObject({
    folder: { personal: true, can: mine.can },
    members: [],
  });
  expect((await harness.patch(folder, { key, json: { name: "Changed" } })).status).toBe(409);
  expect((await harness.delete(folder, { key })).status).toBe(409);
  const inside = (
    await harness.post(`${base}/folders`, { key, json: { name: "Drafts", parentId: mine.id } })
  ).field("folder");
  expect(inside.can).toMatchObject({ share: false, rename: true, delete: true });
  for (const id of [mine.id, inside.id]) {
    const path = `/api/folders/${id}`;
    expect(
      (
        await harness.post(`${path}/members`, {
          key,
          json: { email: lee.user.email, role: "editor" },
        })
      ).status,
    ).toBe(409);
    expect(
      (await harness.patch(`${path}/members/fm_unknown`, { key, json: { role: "viewer" } })).status,
    ).toBe(409);
    expect((await harness.delete(`${path}/members/fm_unknown`, { key })).status).toBe(409);
    for (const { key: other } of [lee, outsider]) {
      expect((await harness.get(path, { key: other })).status).toBe(404);
      expect((await harness.delete(path, { key: other })).status).toBe(404);
      expect((await harness.patch(path, { key: other, json: { name: "Other" } })).status).toBe(404);
      expect((await harness.post(`${base}/drives/${id}/join`, { key: other })).status).toBe(404);
    }
    await checkDriveRights({ harness, owner, mine, path, id, base, ws, lee });
  }
  const site = await page(key, { folderId: inside.id });
  expect((await harness.delete(`/api/folders/${inside.id}`, { key })).status).toBe(200);
  expect((await harness.get(`/api/sites/${site.id}`, { key })).field("site").folderId).toBe(
    mine.id,
  );
});
