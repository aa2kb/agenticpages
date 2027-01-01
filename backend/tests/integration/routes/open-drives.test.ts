import { expect, it } from "vitest";

import type { TestResponse, TestUser, Harness } from "../../support/harness";
import type { Fields } from "../../support/read-response";
import { required } from "../../support/required";
import { team } from "../../support/team-fixture";

type CheckDriveJoinOptions = {
  harness: Harness;
  path: string;
  mia: TestUser;
  owner: TestUser;
  site: Fields["site"];
  drive: Fields["drives"][number];
  patchSettings: () => Promise<TestResponse>;
};
async function checkDriveJoin({
  harness,
  path,
  mia,
  owner,
  site,
  drive,
  patchSettings,
}: CheckDriveJoinOptions): Promise<void> {
  expect((await patchSettings()).status).toBe(200);
  expect(
    (await harness.patch(`/api/sites/${site.id}`, { key: mia.key, json: { folderId: null } }))
      .status,
  ).toBe(403);
  expect(
    (await harness.patch(`/api/folders/${drive.id}`, { key: mia.key, json: { name: "Other" } }))
      .status,
  ).toBe(403);
  expect(
    (
      await harness.patch(`/api/sites/${site.id}/access`, {
        key: mia.key,
        json: { accessLevel: "public" },
      })
    ).status,
  ).toBe(403);
  expect((await harness.get(path, { key: mia.key })).field("drives")).toMatchObject([
    { personal: true, memberCount: 1, members: [{ id: mia.user.id }] },
    {
      id: drive.id,
      role: "edit",
      owner: { id: owner.user.id },
      memberCount: 2,
      members: [{ id: owner.user.id }, { id: mia.user.id }],
    },
  ]);
  expect((await harness.get(`/api/sites/${site.id}`, { key: mia.key })).field("site").role).toBe(
    "edit",
  );
  expect(
    (
      await harness.patch(`/api/sites/${site.id}`, {
        key: mia.key,
        json: { headerEnabled: false },
      })
    ).status,
  ).toBe(200);
}
it("caps avatar previews, counts every active member once and drops former members", async () => {
  const { h: harness, ws, owner, mia, lee } = await team();
  const base = `/api/workspaces/${ws.id}`;
  const emails = ["ali@acme.com", "jo@acme.com", "dev@acme.com"];
  const key = owner.key;
  expect((await harness.post(`${base}/members`, { key, json: { emails } })).status).toBe(201);
  const id = (
    await harness.post(`${base}/folders`, { key, json: { kind: "drive", name: "Design" } })
  ).field("folder").id;
  const readers = [mia, lee];
  for (const email of emails) readers.push(await harness.user(email));
  for (const reader of readers) {
    expect((await harness.post(`${base}/drives/${id}/join`, { key: reader.key })).status).toBe(200);
  }
  const preview = async (): Promise<Fields["drives"][number] | undefined> =>
    (await harness.get(`${base}/drives`, { key: mia.key }))
      .field("drives")
      .find((d) => d.id === id);
  const drive = required(await preview());
  expect(drive.memberCount).toBe(6);
  expect(drive.members).toHaveLength(5);
  expect(drive.members[0]?.id).toBe(owner.user.id);
  expect(new Set(drive.members.map((m) => m.id)).size).toBe(5);
  const former = required(
    drive.members.find((m) => m.id !== owner.user.id && m.id !== mia.user.id),
  );
  const members = (await harness.get(`${base}/members`, { key })).field("members");
  const ref = required(members.find((m) => m.userId === former.id)).id;
  expect((await harness.delete(`${base}/members/${ref}`, { key })).status).toBe(200);
  const after = required(await preview());
  expect(after.memberCount).toBe(5);
  expect(after.members).toHaveLength(5);
  expect(after.members).not.toContainEqual(expect.objectContaining({ id: former.id }));
});

it("keeps shared drives joinable once, rejects outsiders and grants editing without management", async () => {
  const { h: harness, owner, ws, mia, outsider, page } = await team();
  const path = `/api/workspaces/${ws.id}/drives`;
  const created = await harness.post(`/api/workspaces/${ws.id}/folders`, {
    key: owner.key,
    json: { kind: "drive", name: "Team" },
  });
  expect(created.status).toBe(201);
  const list = await harness.get(path, { key: mia.key });
  expect(list.field("drives")).toHaveLength(2);
  const drive = required(list.field("drives")[1]);
  expect(drive).toMatchObject({
    id: created.field("folder").id,
    primary: false,
    personal: false,
    role: "none",
    can: { join: true },
  });
  expect(drive).toMatchObject({ members: [], memberCount: 0 });
  expect(drive).not.toHaveProperty("owner");
  const site = await page(owner.key, { folderId: drive.id });
  expect(site.folderId).toBe(drive.id);
  const join = `${path}/${drive.id}/join`;
  expect((await harness.post(join, { key: outsider.key })).status).toBe(404);
  const patchSettings = (): Promise<TestResponse> =>
    harness.patch(`/api/sites/${site.id}`, { key: mia.key, json: { name: "Edited" } });
  expect((await patchSettings()).status).toBe(404);
  for (let i = 0; i < 2; i++) {
    expect((await harness.post(join, { key: mia.key })).status).toBe(200);
  }
  await checkDriveJoin({ harness, path, mia, owner, site, drive, patchSettings });

  expect((await harness.delete(`/api/folders/${drive.id}`, { key: owner.key })).status).toBe(200);
});
