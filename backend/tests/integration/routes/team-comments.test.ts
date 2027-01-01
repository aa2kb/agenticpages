import { expect, it } from "vitest";

import type { TestUser, Harness } from "../../support/harness";
import type { Fields } from "../../support/read-response";
import { team } from "../../support/team-fixture";

type CheckRepliesOptions = {
  harness: Harness;
  owner: TestUser;
  mia: TestUser;
  createdPage: Fields["site"];
  id: string;
};
async function checkReplies({
  harness,
  owner,
  mia,
  createdPage,
  id,
}: CheckRepliesOptions): Promise<void> {
  expect(
    (
      await harness.post(`/api/sites/${createdPage.id}/comments`, {
        key: owner.key,
        json: { body: "Fixed", parentId: id },
      })
    ).status,
  ).toBe(201);
  expect(
    (
      await harness.post(`/api/sites/${createdPage.id}/comments`, {
        key: owner.key,
        json: { body: "Editors only", internal: true },
      })
    ).status,
  ).toBe(201);

  const forMia = await harness.get(`/api/sites/${createdPage.id}/comments`, { key: mia.key });
  expect(forMia.status).toBe(200);
  expect(forMia.field("threads")).toHaveLength(1);
  expect(forMia.field("threads")[0]?.replies).toHaveLength(1);
  const forOwner = await harness.get(`/api/sites/${createdPage.id}/comments`, { key: owner.key });
  expect(forOwner.field("threads")).toHaveLength(2);
}
it("threads, replies, resolves and keeps internal notes to editors", async () => {
  const { h: harness, ws, owner, mia, page } = await team();
  const createdPage = await page(owner.key, { name: "Spec", accessLevel: "workspace" });
  const root = await harness.post(`/api/sites/${createdPage.id}/comments`, {
    key: mia.key,
    json: { body: "Typo on slide 2", path: "/slides/2", pin: { x: 0.4, y: 120 } },
  });
  expect(root.status).toBe(201);
  const id = root.field("thread").id;
  await checkReplies({ harness, owner, mia, createdPage, id });

  const badge = async (key: string): Promise<Record<string, unknown> | undefined> =>
    (
      await harness.get(
        `/api/workspaces/${ws.id}/pages/metrics/open-comments?ids=${createdPage.id}`,
        {
          key,
        },
      )
    ).field("items")[0];
  expect(await badge(mia.key)).toEqual({ id: createdPage.id, openComments: 1, commentCount: 2 });
  expect(await badge(owner.key)).toEqual({
    id: createdPage.id,
    openComments: 2,
    commentCount: 3,
  });

  expect(
    (
      await harness.patch(`/api/comments/${id}`, { key: owner.key, json: { resolved: true } })
    ).field("thread").resolved,
  ).toBe(true);
  expect(
    (
      await harness.get(`/api/sites/${createdPage.id}/comments?status=open`, { key: mia.key })
    ).field("threads"),
  ).toHaveLength(0);

  expect(await badge(mia.key)).toMatchObject({ openComments: 0, commentCount: 2 });
  const inbox = await harness.get(`/api/workspaces/${ws.id}/comments?filter=all`, {
    key: owner.key,
  });
  expect(inbox.status).toBe(200);
  expect(inbox.field("groups")[0]?.page.id).toBe(createdPage.id);
});

it("hides other outside readers' threads when visibility is own", async () => {
  const { h: harness, owner, outsider, page } = await team();
  const other = await harness.user("kim@client.com");
  const createdPage = await page(owner.key, { name: "Survey" });
  for (const email of ["sam@other.com", "kim@client.com"]) {
    expect(
      (
        await harness.post(`/api/sites/${createdPage.id}/shares`, {
          key: owner.key,
          json: { email, notify: false },
        })
      ).status,
    ).toBe(201);
  }
  expect(
    (
      await harness.patch(`/api/sites/${createdPage.id}/access`, {
        key: owner.key,
        json: { accessLevel: "private", commentVisibility: "own" },
      })
    ).status,
  ).toBe(200);
  expect(
    (
      await harness.post(`/api/sites/${createdPage.id}/comments`, {
        key: other.key,
        json: { body: "Kim's note" },
      })
    ).status,
  ).toBe(201);
  await harness.post(`/api/sites/${createdPage.id}/comments`, {
    key: owner.key,
    json: { body: "Owner's note" },
  });
  const forSam = await harness.get(`/api/sites/${createdPage.id}/comments`, {
    key: outsider.key,
  });
  expect(forSam.field("visibility")).toBe("own");
  expect(forSam.field("threads").map((t) => t.body)).toEqual(["Owner's note"]);
  expect(forSam.field("hidden")).toBe(1);
  expect(
    (await harness.get(`/api/sites/${createdPage.id}/comments`, { key: owner.key })).field(
      "threads",
    ),
  ).toHaveLength(2);
});

it("stops comments when the workspace turns them off", async () => {
  const { h: harness, ws, owner, mia, page } = await team();
  const createdPage = await page(owner.key, { name: "Quiet", accessLevel: "workspace" });
  await harness.patch(`/api/workspaces/${ws.id}`, {
    key: owner.key,
    json: { commentsEnabled: false },
  });
  expect(
    (
      await harness.post(`/api/sites/${createdPage.id}/comments`, {
        key: mia.key,
        json: { body: "Hello?" },
      })
    ).status,
  ).toBe(403);
});
