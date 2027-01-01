import { expect, it } from "vitest";

import type { TestResponse, TestUser, Harness } from "../../support/harness";
import type { Fields } from "../../support/read-response";
import { team } from "../../support/team-fixture";

type CheckSharedOptions = {
  harness: Harness;
  owner: TestUser;
  mia: TestUser;
  ws: Fields["workspace"];
  drive: Fields["folder"];
  inner: TestResponse;
  createdPage: Fields["site"];
};
async function checkShared(options: CheckSharedOptions): Promise<void> {
  const { harness, owner, mia, ws, drive, inner, createdPage } = options;
  expect(
    (await harness.get(`/api/view/${createdPage.subdomain}?track=false`, { key: mia.key })).field(
      "access",
    ),
  ).toBe("forbidden");
  const share = await harness.post(`/api/folders/${drive.id}/members`, {
    key: owner.key,
    json: { email: "mia@acme.com", role: "viewer" },
  });
  expect(share.status).toBe(201);
  expect(
    (await harness.get(`/api/view/${createdPage.subdomain}?track=false`, { key: mia.key })).field(
      "access",
    ),
  ).toBe("allow");
  const driveRows = (key: string): Promise<TestResponse> =>
    harness.get(`/api/workspaces/${ws.id}/pages/rows?folder=${inner.field("folder").id}`, {
      key,
    });
  expect((await driveRows(mia.key)).field("pages")).toMatchObject([
    { id: createdPage.id, role: "view" },
  ]);
  const shared = await harness.get(`/api/workspaces/${ws.id}/pages?view=shared-with-me`, {
    key: mia.key,
  });
  expect([
    ...shared.field("folders").map((f) => f.id),
    ...shared.field("pages").map((x) => x.id),
  ]).toContain(drive.id);

  expect(
    (
      await harness.delete(`/api/folders/${drive.id}/members/${share.field("member").id}`, {
        key: owner.key,
      })
    ).status,
  ).toBe(200);
  expect(
    (await harness.get(`/api/view/${createdPage.subdomain}?track=false`, { key: mia.key })).field(
      "access",
    ),
  ).toBe("forbidden");
}
it("puts pages in folders and shares a drive with a member", async () => {
  const { h: harness, ws, owner, mia, page } = await team();
  const drive = (
    await harness.post(`/api/workspaces/${ws.id}/folders`, {
      key: owner.key,
      json: { name: "Sales", kind: "drive" },
    })
  ).field("folder");
  expect(drive).toMatchObject({ kind: "drive", role: "manage" });
  const inner = await harness.post(`/api/workspaces/${ws.id}/folders`, {
    key: owner.key,
    json: { name: "Decks", parentId: drive.id },
  });
  expect(inner.status).toBe(201);
  const createdPage = await page(owner.key, {
    name: "Pitch",
    folderId: inner.field("folder").id,
    kind: "presentation",
  });

  const flat = (key: string): Promise<TestResponse> =>
    harness.get(`/api/workspaces/${ws.id}/pages?view=sites`, { key });
  expect((await flat(owner.key)).field("pages").map((x) => x.id)).toContain(createdPage.id);
  expect((await flat(mia.key)).field("pages")).toHaveLength(0);
  const top = await harness.get(`/api/workspaces/${ws.id}/pages`, { key: owner.key });
  expect(top.field("folders").map((f) => f.id)).toContain(drive.id);
  const opened = await harness.get(
    `/api/workspaces/${ws.id}/pages?folder=${inner.field("folder").id}`,
    { key: owner.key },
  );
  expect(opened.field("pages").map((x) => x.id)).toEqual([createdPage.id]);
  expect(opened.field("breadcrumb").map((b) => b.name)).toEqual(["Sales", "Decks"]);

  await checkShared({ harness, owner, mia, ws, drive, inner, createdPage });
});

it("stars pages and lists them", async () => {
  const { h: harness, ws, owner, page } = await team();
  const createdPage = await page(owner.key, { name: "Starred one" });
  await page(owner.key, { name: "Plain one" });
  expect(
    (
      await harness.put("/api/stars", {
        key: owner.key,
        json: { type: "page", id: createdPage.id },
      })
    ).status,
  ).toBe(200);
  expect(
    (
      await harness.get(`/api/workspaces/${ws.id}/pages/rows?view=starred`, { key: owner.key })
    ).field("pages"),
  ).toMatchObject([{ id: createdPage.id, starred: true }]);
  const starred = await harness.get(`/api/workspaces/${ws.id}/pages?view=starred`, {
    key: owner.key,
  });
  expect(starred.field("pages").map((x) => x.id)).toEqual([createdPage.id]);
  expect(
    (await harness.delete(`/api/stars/page/${createdPage.id}`, { key: owner.key })).status,
  ).toBe(200);
  expect(
    (await harness.get(`/api/workspaces/${ws.id}/pages?view=starred`, { key: owner.key })).field(
      "pages",
    ),
  ).toEqual([]);
});

it("archives a page out of the directory and the viewer, and restores it", async () => {
  const { h: harness, ws, owner, page } = await team();
  const createdPage = await page(owner.key, { name: "Old deck", accessLevel: "public" });
  expect(
    (await harness.post(`/api/sites/${createdPage.id}/archive`, { key: owner.key })).status,
  ).toBe(200);
  const all = await harness.get(`/api/workspaces/${ws.id}/pages`, { key: owner.key });
  expect(all.field("pages").map((x) => x.id)).not.toContain(createdPage.id);
  expect(
    (
      await harness.get(`/api/workspaces/${ws.id}/pages/rows?view=archive`, { key: owner.key })
    ).field("pages"),
  ).toMatchObject([{ id: createdPage.id }]);
  const archive = await harness.get(`/api/workspaces/${ws.id}/pages?view=archive`, {
    key: owner.key,
  });
  expect(archive.field("pages").map((x) => x.id)).toContain(createdPage.id);
  expect((await harness.get(`/api/view/${createdPage.subdomain}?track=false`)).status).toBe(404);
  expect(
    (await harness.post(`/api/sites/${createdPage.id}/restore`, { key: owner.key })).status,
  ).toBe(200);
  expect(
    (await harness.get(`/api/view/${createdPage.subdomain}?track=false`)).field("access"),
  ).toBe("allow");
});

it("builds a dashboard", async () => {
  const { h: harness, ws, owner, page } = await team();
  await page(owner.key, { name: "Mine" });
  const res = await harness.get(`/api/workspaces/${ws.id}/dashboard`, { key: owner.key });
  expect(res.status).toBe(200);
  expect(res.field("stats").myPages).toBe(1);
});
