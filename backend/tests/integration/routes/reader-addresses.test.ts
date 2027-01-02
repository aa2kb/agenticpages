import { expect, it } from "vitest";

import { commentsFixture } from "../../support/comments-fixture";
import type { Fields } from "../../support/read-response";
import { required } from "../../support/required";

/** The address of the thread's author and of each reply, as one person sees them. */
const addresses = (threads: Fields["threads"]): string[] => {
  const [thread] = threads;
  const { author, replies } = required(thread);
  return [author, ...replies.map((reply) => reply.author)].map(({ email }) => email);
};

it("gives full addresses only to people who can edit the page, and to their owner", async () => {
  const { owner, mia, sam, kim, say, threadsFor } = await commentsFixture("all");
  const { id } = await say(sam.key, { body: "Looks good" });
  const answer = await say(kim.key, { body: "Agreed", parentId: id });
  expect(addresses([answer])).toEqual(["s•••@o•••.com", "kim@client.com"]);

  const seenBy = async (key: string): Promise<string[]> =>
    addresses((await threadsFor(key)).field("threads"));
  expect(await seenBy(owner.key)).toEqual([sam.user.email, "kim@client.com"]);
  expect(await seenBy(sam.key)).toEqual([sam.user.email, "k•••@c•••.com"]);
  expect(await seenBy(mia.key)).toEqual(["s•••@o•••.com", "k•••@c•••.com"]);
});

it("keeps the addresses of a public page from people who are not signed in", async () => {
  const { harness, owner, sam, site, say, threadsFor } = await commentsFixture("all");
  const access = { key: owner.key, json: { accessLevel: "public" } };
  expect((await harness.patch(`/api/sites/${site.id}/access`, access)).status).toBe(200);
  await say(sam.key, { body: "Looks good" });

  const view = `/api/view/${site.subdomain}?track=false`;
  const anonymous = await harness.get(view);
  expect(anonymous.data).toMatchObject({ page: { owner: { email: "o•••@a•••.com" } } });
  expect((await harness.get(view, { key: owner.key })).data).toMatchObject({
    page: { owner: { email: owner.user.email } },
  });
  const threads = await threadsFor();
  expect(addresses(threads.field("threads"))).toEqual(["s•••@o•••.com"]);
  const answers = JSON.stringify([threads.data, anonymous.data]);
  for (const { user } of [owner, sam]) expect(answers).not.toContain(user.email);
});
