import { expect, it } from "vitest";

import { readerCodes } from "../../../db/schema";
import { sha256Hex } from "../../../lib/helpers/hash";
import type { TestUser, Harness } from "../../support/harness";
import { makeHarness } from "../../support/harness";
import type { Fields } from "../../support/read-response";
import { team } from "../../support/team-fixture";

const APP = { origin: "https://app.agenticpages.test", "x-ap-csrf": "1" };

type ApproveReaderOptions = { harness: Harness; owner: TestUser; createdPage: Fields["site"] };
async function approveReader({
  harness,
  owner,
  createdPage,
}: ApproveReaderOptions): Promise<string> {
  expect(
    (
      await harness.post(`/api/sites/${createdPage.id}/shares`, {
        key: owner.key,
        json: { email: "client@buyer.com", notify: false },
      })
    ).status,
  ).toBe(201);

  // Without the console's headers the request is refused.
  expect(
    (
      await harness.post("/api/reader/verify", {
        json: { email: "client@buyer.com", code: "123456" },
      })
    ).status,
  ).toBe(403);

  await harness.db.insert(readerCodes).values({
    id: "rc_test",
    email: "client@buyer.com",
    codeHash: await sha256Hex("reader|client@buyer.com|123456"),
    expiresAt: new Date(Date.now() + 60_000),
  });
  expect(
    (
      await harness.post("/api/reader/verify", {
        json: { email: "client@buyer.com", code: "654321" },
        headers: APP,
      })
    ).status,
  ).toBe(400);
  const ok = await harness.post("/api/reader/verify", {
    json: { email: "client@buyer.com", code: "123456", name: "Cleo" },
    headers: APP,
  });
  expect(ok.status).toBe(200);
  expect(ok.field("me")).toMatchObject({ kind: "reader", email: "client@buyer.com" });
  const cookie = (ok.headers.get("set-cookie") ?? "").split(";")[0]!;
  expect(cookie).toMatch(/ap_reader=/);
  return cookie;
}
it("frames public pages directly and private pages through a short sign-in link", async () => {
  const { h: harness, owner, page } = await team();
  const pub = await page(owner.key, { name: "Public page", accessLevel: "public" });
  const view = await harness.get(`/api/view/${pub.subdomain}?path=/pricing&track=false`);
  expect(view.status).toBe(200);
  expect(view.data).toMatchObject({
    access: "allow",
    frameUrl: `https://${pub.subdomain}.agenticpages.test/pricing`,
    comments: { canComment: false },
  });

  const priv = await page(owner.key, { name: "Private page" });
  const mine = await harness.get(`/api/view/${priv.subdomain}?track=false`, { key: owner.key });
  expect(mine.field("access")).toBe("allow");
  expect(mine.field("frameUrl")).toMatch(
    new RegExp(`^https://${priv.subdomain}\\.agenticpages\\.test/__ap/enter\\?t=`),
  );
  expect(mine.field("header")).toMatchObject({ workspaceName: "Acme" });
});

it("signs a reader in by email code and lets them comment on a page shared with them", async () => {
  const { h: harness, ws, owner, page } = await team();
  const createdPage = await page(owner.key, { name: "Client brief" });
  const cookie = await approveReader({ harness, owner, createdPage });

  const view = await harness.get(`/api/view/${createdPage.subdomain}?track=false`, {
    headers: { cookie },
  });
  expect(view.data).toMatchObject({
    access: "allow",
    role: "comment",
    comments: { canComment: true },
  });

  const posted = await harness.post(`/api/sites/${createdPage.id}/comments`, {
    json: { body: "Looks good" },
    headers: { cookie, ...APP },
  });
  expect(posted.status).toBe(201);
  expect(posted.field("thread").author).toMatchObject({ email: "client@buyer.com", team: false });

  const other = await page(owner.key, { name: "Draft product" });
  await harness.post(`/api/sites/${other.id}/shares`, {
    key: owner.key,
    json: { email: "client@buyer.com", notify: false },
  });
  const visitors = await harness.get(`/api/workspaces/${ws.id}/visitors`, { key: owner.key });
  expect(visitors.status).toBe(200);
  expect(visitors.field("visitors")[0]?.sites).toEqual(
    expect.arrayContaining([
      { id: createdPage.id, name: "Client brief", invitedByMe: true },
      { id: other.id, name: "Draft product", invitedByMe: true },
    ]),
  );
});

it("refuses a code after too many wrong tries", async () => {
  const harness = makeHarness();
  await harness.db.insert(readerCodes).values({
    id: "rc_t",
    email: "x@y.com",
    codeHash: await sha256Hex("reader|x@y.com|111111"),
    expiresAt: new Date(Date.now() + 60_000),
  });
  for (let i = 0; i < 5; i++) {
    expect(
      (
        await harness.post("/api/reader/verify", {
          json: { email: "x@y.com", code: "000000" },
          headers: APP,
        })
      ).status,
    ).toBe(400);
  }
  expect(
    (
      await harness.post("/api/reader/verify", {
        json: { email: "x@y.com", code: "111111" },
        headers: APP,
      })
    ).status,
  ).toBe(429);
});
