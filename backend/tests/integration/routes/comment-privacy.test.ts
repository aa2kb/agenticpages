import { eq } from "drizzle-orm";
import { expect, it } from "vitest";

import { comments } from "../../../db/schema";
import { commentsFixture } from "../../support/comments-fixture";
import type { TestResponse } from "../../support/harness";
import { required } from "../../support/required";

/** What a caller learns about a comment that does not exist. */
function expectMissing(res: TestResponse): void {
  expect(res.status, JSON.stringify(res.data)).toBe(404);
  expect(res.field("error").message).toBe("No such comment");
}

it("answers a reply with only the replies its author may see", async () => {
  const { harness, owner, mia, sam, kim, say, threadsFor } = await commentsFixture("own");
  const { id } = await say(owner.key, { body: "What do you think?" });
  await say(kim.key, { body: "Private to the team", parentId: id });
  await say(mia.key, { body: "Thanks", parentId: id });

  const answer = await say(sam.key, { body: "Looks good", parentId: id });
  expect(answer.replies.map((reply) => reply.body)).toEqual(["Thanks", "Looks good"]);
  expect((await threadsFor(sam.key)).field("threads")).toEqual([answer]);

  const reply = required(answer.replies.at(-1));
  const edited = await harness.patch(`/api/comments/${reply.id}`, {
    key: sam.key,
    json: { body: "Looks great" },
  });
  expect(edited.field("thread").replies.map((r) => r.body)).toEqual(["Thanks", "Looks great"]);
  expect((await threadsFor(sam.key)).field("threads")).toEqual([edited.field("thread")]);
  expect(required((await threadsFor(owner.key)).field("threads")[0]).replies).toHaveLength(3);
});

it("treats another reader's thread as missing for every change", async () => {
  const { harness, owner, sam, kim, submit, say, threadsFor } = await commentsFixture("own");
  const { id } = await say(sam.key, { body: "Only for the team" });
  const answered = await say(owner.key, { body: "Noted", parentId: id });
  const replyId = required(answered.replies[0]).id;

  for (const target of [id, replyId]) {
    const path = `/api/comments/${target}`;
    for (const json of [{}, { resolved: true }, { body: "Mine now" }]) {
      expectMissing(await harness.patch(path, { key: kim.key, json }));
    }
    expectMissing(await harness.delete(path, { key: kim.key }));
    expectMissing(await submit(kim.key, { body: "Hello", parentId: target }));
  }
  expectMissing(await harness.patch("/api/comments/cm_missing", { key: kim.key, json: {} }));
  const [thread] = (await threadsFor(sam.key)).field("threads");
  expect(thread).toMatchObject({ body: "Only for the team", resolved: false });
  expect(required(thread).replies.map((r) => r.body)).toEqual(["Noted"]);
});

it("keeps replies to an internal note with the people who can edit", async () => {
  const { harness, owner, mia, submit, say, threadsFor } = await commentsFixture("all");
  const { id } = await say(owner.key, { body: "Margin is 40%", internal: true });
  const replyId = required(
    (await say(owner.key, { body: "Keep it quiet", parentId: id })).replies[0],
  ).id;
  const [stored] = await harness.db.select().from(comments).where(eq(comments.id, replyId));
  expect(stored?.internal).toBe(true);

  const expectHidden = async (): Promise<void> => {
    for (const target of [id, replyId]) {
      const path = `/api/comments/${target}`;
      expectMissing(await harness.patch(path, { key: mia.key, json: {} }));
      expectMissing(await harness.delete(path, { key: mia.key }));
      expectMissing(await submit(mia.key, { body: "What is this?", parentId: target }));
    }
    expect((await threadsFor(mia.key)).data).toMatchObject({ hidden: 0, threads: [] });
  };
  await expectHidden();
  // Replies from before this rule were stored as not internal.
  await harness.db.update(comments).set({ internal: false }).where(eq(comments.id, replyId));
  await expectHidden();
  const same = await harness.patch(`/api/comments/${replyId}`, { key: owner.key, json: {} });
  expect(same.field("thread")).toMatchObject({ id, internal: true });
});

it("does not tell strangers which comments exist", async () => {
  const { harness, owner, kim, page, say, submit } = await commentsFixture("all");
  const { id } = await say(owner.key, { body: "Hello" });
  const stranger = await harness.user("stranger@else.where");
  expectMissing(await harness.patch(`/api/comments/${id}`, { key: stranger.key, json: {} }));
  expectMissing(await harness.delete(`/api/comments/${id}`, { key: stranger.key }));
  const headers = { origin: "https://app.agenticpages.test", "x-ap-csrf": "1" };
  expectMissing(await harness.delete(`/api/comments/${id}`, { headers }));

  const secret = await page(owner.key, { name: "Secret" });
  expect(secret.accessLevel).toBe("private");
  const elsewhere = await harness.post(`/api/sites/${secret.id}/comments`, {
    key: owner.key,
    json: { body: "Elsewhere" },
  });
  expectMissing(await submit(kim.key, { body: "Hi", parentId: elsewhere.field("thread").id }));
});

it("still tells people who see a comment why they cannot change it", async () => {
  const { harness, owner, kim, sam, submit, say, threadsFor } = await commentsFixture("all");
  const { id } = await say(sam.key, { body: "A question" });
  const path = `/api/comments/${id}`;
  expect((await harness.patch(path, { key: kim.key, json: { resolved: true } })).status).toBe(403);
  expect((await harness.patch(path, { key: kim.key, json: { body: "Mine" } })).status).toBe(403);
  expect((await harness.delete(path, { key: kim.key })).status).toBe(403);
  const answered = await say(kim.key, { body: "Me too", parentId: id });
  const nested = await submit(sam.key, { body: "No", parentId: required(answered.replies[0]).id });
  expect(nested.status).toBe(400);
  expect(nested.field("error").code).toBe("invalid_parent");
  expect((await harness.patch(path, { key: owner.key, json: { resolved: true } })).status).toBe(
    200,
  );
  expect((await harness.delete(path, { key: owner.key })).status).toBe(200);
  expect((await threadsFor(sam.key)).field("threads")).toEqual([]);
});
