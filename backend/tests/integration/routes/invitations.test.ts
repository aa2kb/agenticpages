import { expect, it } from "vitest";

import { pageInvites, workspaces } from "../../../db/schema";
import type { TestResponse, Harness } from "../../support/harness";
import { createInvitationsFixture } from "../../support/invitations-fixture";
import { required } from "../../support/required";

const path = "/api/reader/invite";
const email = "guest@example.org";
async function checkInviteLanding(harness: Harness): Promise<void> {
  const landing = await harness.get(path);
  expect(landing.status).toBe(200);
  const nonce = /style-src 'nonce-([^']+)'/.exec(
    landing.headers.get("content-security-policy")!,
  )![1];
  expect(landing.data).toContain(`<style nonce="${nonce}">`);
  expect(landing.data).toContain('fill="#FF5C35"');
  expect(landing.data).not.toMatch(/<(img|link) |<script [^>]*src=/);
  expect(landing.headers.get("content-security-policy")).toContain("frame-ancestors 'none'");
  expect(landing.headers.get("referrer-policy")).toBe("no-referrer");
}
it.each(["private", "gated", "public"])(
  "opens %s with comment rights for exactly one page",
  async (mode) => {
    const {
      h: harness,
      key,
      site,
      base,
      send,
      secret,
      open,
      enter,
      create,
    } = await createInvitationsFixture(mode);
    const result = await send();
    expect(result.field("results")[0]).toMatchObject({ email, status: "sent" });
    expect(JSON.stringify(result.data)).not.toContain(secret());
    expect(JSON.stringify(await harness.db.select().from(pageInvites))).not.toContain(secret());
    await checkInviteLanding(harness);
    expect((await harness.post(path, { json: { token: secret() } })).status).toBe(403);
    const headers = await enter();
    expect((await open()).status).toBe(400);
    const view = (): Promise<TestResponse> =>
      harness.get(`/api/view/${site.subdomain}`, { headers });
    expect((await view()).data).toMatchObject({
      access: "allow",
      me: { email },
      comments: { canComment: true },
    });
    const other = await create("Another page");
    await harness.post(`/api/sites/${other.id}/shares`, {
      key,
      json: { email, notify: false },
    });
    const otherView = await harness.get(`/api/view/${other.subdomain}`, { headers });
    expect(otherView.field("me").email).toBeNull();
    expect((await harness.get(`${base}/shares`, { headers })).status).toBe(401);
    const postAction = (): Promise<TestResponse> =>
      harness.post(`${base}/comments`, { headers, json: { body: "Ready" } });
    expect((await postAction()).status).toBe(201);
    const patch = await harness.patch(`${base}/access`, {
      key,
      json: { commentsEnabled: false },
    });
    expect(patch.field("site")).toMatchObject({ accessLevel: mode, commentsEnabled: false });
    expect((await postAction()).status).toBe(403);
    expect((await view()).field("comments")).toMatchObject({ enabled: false, canComment: false });
    const share = required(result.field("results")[0]?.share);
    await harness.delete(`${base}/shares/${share.id}`, { key });
    expect((await view()).field("me").email).toBeNull();
  },
);

it("deduplicates, resends without elevating, and revokes on logout", async () => {
  const { h: harness, site, send, secret, open, enter } = await createInvitationsFixture();
  await send([email, email.toUpperCase(), "other@example.org"], "view");
  expect(harness.sent).toHaveLength(2);
  const old = harness.sent
    .find((m) => m.to === email)!
    .text.split("#")[1]!
    .slice(0, 43);
  expect((await send()).field("results")[0]?.share?.role).toBe("view");
  expect((await open(old)).status).toBe(400);
  const headers = await enter();
  const view = (): Promise<TestResponse> => harness.get(`/api/view/${site.subdomain}`, { headers });
  expect((await view()).field("comments").canComment).toBe(false);
  expect((await harness.post("/api/reader/logout", { headers })).status).toBe(200);
  expect((await view()).field("access")).toBe("sign_in");
  await send();
  await harness.db.update(pageInvites).set({ expiresAt: new Date(0) });
  expect((await open(secret())).status).toBe(400);
});

it("fails closed for permissions, invalid addresses, disabled clients and failed mail", async () => {
  const { h: harness, base, send, open } = await createInvitationsFixture();
  expect(
    (
      await harness.post(`${base}/shares/send`, {
        key: (await harness.user()).key,
        json: { emails: [email] },
      })
    ).status,
  ).toBe(404);
  expect((await send(["incomplete"])).status).toBe(400);
  expect((await send(Array.from({ length: 51 }, () => email))).status).toBe(400);
  await send();
  await harness.db.update(workspaces).set({ clientAccess: false });
  expect((await open()).status).toBe(400);
  expect((await send()).field("results")[0]?.status).toBe("skipped");
  await harness.db.update(workspaces).set({ clientAccess: true });
  harness.env.EMAIL_MONTHLY_CAP = "0";
  expect((await send()).field("results")[0]).toMatchObject({
    status: "failed",
    share: { email },
  });
  expect(harness.sent).toHaveLength(1);
});
