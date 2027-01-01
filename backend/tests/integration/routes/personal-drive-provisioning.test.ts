import { expect, it } from "vitest";

import type { TestResponse, TestUser, Harness } from "../../support/harness";
import type { Fields } from "../../support/read-response";
import { required } from "../../support/required";
import { team } from "../../support/team-fixture";

type CheckActivationOptions = {
  harness: Harness;
  mia: TestUser;
  mine: Fields["drives"][number];
  root: string;
  listItems: (key: string, base?: string) => Promise<Fields["drives"]>;
};
async function checkActivation({
  harness,
  mia,
  mine,
  root,
  listItems,
}: CheckActivationOptions): Promise<void> {
  const solo = required(
    (await harness.get("/api/workspaces", { key: mia.key }))
      .field("workspaces")
      .find((w) => w.personal),
  );
  const own = required((await listItems(mia.key, `/api/workspaces/${solo.id}`))[0]);
  expect(own.personal).toBe(true);
  expect(own.id).not.toBe(mine.id);
  expect(
    (
      await harness.post(`${root}/folders`, {
        key: mia.key,
        json: { parentId: own.id, name: "Wrong workspace" },
      })
    ).status,
  ).toBe(404);
}
it("provisions one drive at signup and at activation, including existing users, rejoining and domain joins", async () => {
  const { h: harness, owner, ws, mia, outsider } = await team();
  const root = `/api/workspaces/${ws.id}`;
  const listItems = async (key: string, base = root): Promise<Fields["drives"]> =>
    (await harness.get(`${base}/drives`, { key })).field("drives");
  const drives = (): Promise<{ rows: { id: string; owner_id: string }[] }> =>
    harness.env.DB.query<{ id: string; owner_id: string }>(
      "SELECT id, owner_id FROM folders WHERE workspace_id=$1 AND personal=1 AND kind='drive'",
      [ws.id],
    );
  expect((await drives()).rows).toHaveLength(3);
  const mine = required((await listItems(mia.key))[0]);
  expect(mine).toMatchObject({
    name: "Personal Drive",
    personal: true,
    primary: true,
    role: "manage",
    can: { rename: false, delete: false, share: false, join: false },
  });
  expect(await listItems(owner.key)).toHaveLength(3);
  expect(required((await listItems(owner.key))[0]).id).not.toBe(mine.id);
  await checkActivation({ harness, mia, mine, root, listItems });

  const invite = (emails: string[]): Promise<TestResponse> =>
    harness.post(`${root}/members`, { key: owner.key, json: { emails } });
  expect((await invite([outsider.user.email, "new@acme.com"])).status).toBe(201);
  expect((await drives()).rows).toHaveLength(4);
  const fresh = await harness.user("new@acme.com");
  await harness.user(fresh.user.email);
  expect((await drives()).rows).toHaveLength(5);
  expect((await harness.post(`${root}/leave`, { key: mia.key })).status).toBe(200);
  expect((await harness.get(`/api/folders/${mine.id}`, { key: mia.key })).status).toBe(404);
  await invite([mia.user.email]);
  expect(await listItems(mia.key)).toEqual([mine]);
  const another = await harness.user("another@acme.com");
  await harness.env.DB.query(
    "UPDATE workspaces SET domain='acme.com', domain_verified_at=1, allow_join=1 WHERE id=$1",
    [ws.id],
  );
  for (let i = 0; i < 2; i++) {
    expect((await harness.post(`${root}/join`, { key: another.key })).status).toBe(200);
  }
  expect((await drives()).rows).toHaveLength(6);
});

it("keeps one primary and pages the full directory for a large team", async () => {
  const { h: harness, ws, owner, mia } = await team();
  const base = `/api/workspaces/${ws.id}`;
  await harness.env.DB
    .query(`WITH RECURSIVE n(i) AS (VALUES(1) UNION ALL SELECT i+1 FROM n WHERE i < 101)
      INSERT INTO users(id,clerk_id,email,created_at,updated_at)
      SELECT 'person'||i,'clerk'||i,'member'||i||'@example.com',1,1 FROM n`);
  await harness.env.DB.query(
    `INSERT INTO workspace_members(id,workspace_id,user_id,email,role,status,created_at)
      SELECT 'm_'||id,$1,id,email,'member','active',1 FROM users WHERE id LIKE 'person%'`,
    [ws.id],
  );
  const getResource = (path: string, key = owner.key): Promise<TestResponse> =>
    harness.get(base + path, { key });
  const first = (await getResource("/drives?limit=100")).body("drives");
  const second = (await getResource("/drives?limit=100&page=2")).body("drives");
  expect(first.page).toMatchObject({ total: 104, pages: 2 });
  const all = [...first.drives, ...second.drives];
  expect(new Set(all.map((d) => d.id)).size).toBe(104);
  expect(all.filter((d) => d.primary)).toEqual([first.drives[0]]);
  expect((await getResource("/pages?type=drive")).field("folders")).toHaveLength(104);
  expect((await getResource("/drives", mia.key)).field("page").total).toBe(1);
});
