import { expect } from "vitest";

import type { Harness, TestResponse, TestUser } from "./harness";
import type { Fields } from "./read-response";
import { team } from "./team-fixture";

type Thread = Fields["thread"];
type Note = { body: string; parentId?: string; internal?: boolean };
type CommentsFixture = {
  harness: Harness;
  ws: Fields["workspace"];
  site: Fields["site"];
  owner: TestUser;
  /** A workspace member who cannot edit the page. */
  mia: TestUser;
  /** Two readers from outside the workspace. */
  sam: TestUser;
  kim: TestUser;
  page: (key: string, json?: object) => Promise<Fields["site"]>;
  submit: (key: string, note: Note) => Promise<TestResponse>;
  say: (key: string, note: Note) => Promise<Thread>;
  threadsFor: (key?: string, query?: string) => Promise<TestResponse>;
  share: (siteId: string, email: string) => Promise<void>;
};

/** One page where the owner, a member and two outside readers can comment. */
export async function commentsFixture(visibility: "own" | "all"): Promise<CommentsFixture> {
  const { h: harness, ws, owner, mia, outsider: sam, page } = await team();
  const kim = await harness.user("kim@client.com");
  const site = await page(owner.key, { name: "Survey", accessLevel: "workspace" });
  const base = `/api/sites/${site.id}`;
  const share = async (siteId: string, email: string): Promise<void> => {
    const json = { email, role: "comment", notify: false };
    expect(
      (await harness.post(`/api/sites/${siteId}/shares`, { key: owner.key, json })).status,
    ).toBe(201);
  };
  await share(site.id, sam.user.email);
  await share(site.id, kim.user.email);
  const access = { key: owner.key, json: { commentVisibility: visibility } };
  expect((await harness.patch(`${base}/access`, access)).status).toBe(200);
  const submit = async (key: string, json: Note): Promise<TestResponse> =>
    harness.post(`${base}/comments`, { key, json });
  const say = async (key: string, note: Note): Promise<Thread> => {
    const res = await submit(key, note);
    expect(res.status, JSON.stringify(res.data)).toBe(201);
    return res.field("thread");
  };
  const threadsFor = async (key?: string, query = ""): Promise<TestResponse> =>
    harness.get(`${base}/comments${query}`, { key });
  return { harness, ws, site, owner, mia, sam, kim, page, submit, say, threadsFor, share };
}
