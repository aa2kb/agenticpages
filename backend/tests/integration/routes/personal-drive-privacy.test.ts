import { expect, it } from "vitest";

import type { TestResponse, TestUser, Harness } from "../../support/harness";
import type { Fields } from "../../support/read-response";
import { required } from "../../support/required";
import { team } from "../../support/team-fixture";

type CheckPrivateOptions = {
  harness: Harness;
  key: string;
  path: string;
  base: string;
  site: Fields["site"];
  owner: TestUser;
  mia: TestUser;
  lee: TestUser;
};
async function checkPrivate({
  harness,
  key,
  path,
  base,
  site,
  owner,
  mia,
  lee,
}: CheckPrivateOptions): Promise<void> {
  expect((await harness.get(path, { key })).status).toBe(404);
  expect((await harness.get(`${base}/pages/rows?view=sites`, { key })).field("pages")).toEqual([]);
  expect(
    (await harness.get(`${base}/pages/metrics/owners?ids=${site.id}`, { key })).field("items"),
  ).toEqual([]);
  expect(
    (await harness.get(`${base}/dashboard/traffic?group=site`, { key: owner.key })).field("items"),
  ).toEqual([]);
  expect(
    JSON.stringify((await harness.get(`${base}/activity`, { key: owner.key })).data),
  ).not.toContain(site.id);
  expect(
    (
      await harness.post(`${path}/shares`, {
        key: mia.key,
        json: { email: lee.user.email, notify: false, role: "view" },
      })
    ).status,
  ).toBe(201);
}
it("keeps the private folder hidden when an ordinary member receives a page invitation", async () => {
  const { h: harness, ws, owner, mia, lee, page } = await team();
  const base = `/api/workspaces/${ws.id}`;
  const key = lee.key;
  const site = await page(mia.key);
  const path = `/api/sites/${site.id}`;
  const drive = required(
    (await harness.get(`${base}/drives`, { key: mia.key })).field("drives")[0],
  );
  expect(site.folderId).toBe(drive.id);
  await checkPrivate({ harness, key, path, base, site, owner, mia, lee });

  expect((await harness.get(path, { key })).field("site").folderId).toBeNull();
  for (const query of ["/pages/rows?view=sites", "/pages?view=sites"]) {
    expect((await harness.get(base + query, { key })).field("pages")).toMatchObject([
      { id: site.id, folderId: null, role: "view" },
    ]);
  }
  expect((await harness.patch(path, { key, json: { folderId: null } })).status).toBe(403);
  const teamDrive = await harness.post(`${base}/folders`, {
    key: mia.key,
    json: { name: "Team", kind: "drive" },
  });
  const move = (folderId: string | null): Promise<TestResponse> =>
    harness.patch(path, { key: mia.key, json: { folderId } });
  expect((await move(teamDrive.field("folder").id)).status).toBe(200);
  expect((await harness.patch(path, { key: owner.key, json: { folderId: null } })).status).toBe(
    403,
  );
  expect((await harness.patch(path, { key, json: { folderId: null } })).status).toBe(403);
  expect((await move(null)).field("site").folderId).toBe(drive.id);
});

it("reserves the name on creation and rename even with case, spacing or invisible characters", async () => {
  const { h: harness, ws, mia } = await team();
  const key = mia.key;
  const createSite = (name: string): Promise<TestResponse> =>
    harness.post(`/api/workspaces/${ws.id}/folders`, {
      key,
      json: { name, kind: "drive" },
    });
  const other = await createSite("Personal Drive Archive");
  expect(other.status).toBe(201);
  for (const name of [
    "Personal Drive",
    "  PERSONAL   drive ",
    "Personal\u00A0Drive",
    "Ｐersonal Drive",
    "Per\u200Bsonal Drive",
  ]) {
    for (const result of [
      await createSite(name),
      await harness.patch(`/api/folders/${other.field("folder").id}`, { key, json: { name } }),
    ]) {
      expect(result.status).toBe(400);
      expect(JSON.stringify(result.data)).toContain("reserved_drive_name");
    }
  }
});
