import { expect, it } from "vitest";

import { pageInvites, sessions } from "../../../db/schema";
import { sha256Hex } from "../../../lib/helpers/hash";
import type { Harness, TestResponse } from "../../support/harness";
import { mailedCode } from "../../support/invitation-mail";
import { createInvitationsFixture } from "../../support/invitations-fixture";

const path = "/api/reader/invite";
const app = { origin: "https://app.agenticpages.test", "x-ap-csrf": "1" };
const email = "guest@example.org";
const required = { status: 403, data: { error: { code: "code_required" } } };
const different = {
  status: 409,
  data: { error: { code: "different_reader", message: "A different email is signed in" } },
};
const gone = { status: 400, data: { error: { code: "invalid_invite" } } };

type Body = { token: string; code?: string };
const redeem = (harness: Harness, json: Body, cookie = ""): Promise<TestResponse> =>
  harness.post(path, { headers: { ...app, cookie }, json });
const askCode = (harness: Harness, token: string, cookie = ""): Promise<TestResponse> =>
  harness.post(`${path}/code`, { headers: { ...app, cookie }, json: { token } });
const cookieOf = (answer: TestResponse): string => answer.headers.get("set-cookie")!.split(";")[0]!;

/** Sign a browser in as a reader, as the viewer does. */
async function readerCookie(harness: Harness, address: string): Promise<string> {
  await harness.post("/api/reader/send-code", { headers: app, json: { email: address } });
  const code = mailedCode(harness.sent, address);
  const json = { email: address, code };
  return cookieOf(await harness.post("/api/reader/verify", { headers: app, json }));
}

/** Sign a browser in to the console. */
async function consoleCookie(harness: Harness, address: string): Promise<string> {
  const { user } = await harness.user(address);
  const value = `session-of-${address}`;
  const expiresAt = new Date(Date.now() + 3_600_000);
  await harness.db
    .insert(sessions)
    .values({ id: await sha256Hex(value), userId: user.id, expiresAt });
  return `__Host-ap_session=${value}`;
}

it.each([readerCookie, consoleCookie])(
  "opens at once for the signed-in invited person only (%o)",
  async (signIn) => {
    const { h: harness, site, send, secret } = await createInvitationsFixture();
    await send();
    const token = secret();
    const other = await signIn(harness, "other@example.org");
    const mails = harness.sent.length;
    expect(await redeem(harness, { token }, other)).toMatchObject(different);
    expect(await redeem(harness, { token, code: "123456" }, other)).toMatchObject(different);
    expect(await askCode(harness, token, other)).toMatchObject(different);
    expect(harness.sent).toHaveLength(mails);
    const opened = await redeem(harness, { token }, await signIn(harness, email));
    expect(opened).toMatchObject({ status: 200, data: { viewerUrl: site.viewerUrl } });
    expect(await redeem(harness, { token })).toMatchObject(gone);
  },
);

it("asks for the code for an invitation sent before codes were needed", async () => {
  const { h: harness, key, base, send, secret } = await createInvitationsFixture();
  const shared = await harness.post(`${base}/shares`, { key, json: { email, notify: false } });
  const token = "o".repeat(43);
  await harness.db.insert(pageInvites).values({
    shareId: shared.field("share").id,
    tokenHash: await sha256Hex(token),
    createdAt: new Date(Date.now() - 3_600_000),
    expiresAt: new Date(Date.now() + 3_600_000),
  });
  expect(harness.sent).toHaveLength(0);
  expect(await redeem(harness, { token })).toMatchObject(required);
  expect((await askCode(harness, token)).status).toBe(200);
  expect((await redeem(harness, { token, code: mailedCode(harness.sent, email) })).status).toBe(
    200,
  );
  await send();
  expect(secret()).not.toBe(token);
});

it("keeps an open page session, which proves no email for another link", async () => {
  const { h: harness, site, send, secret, open } = await createInvitationsFixture();
  await send();
  const cookie = cookieOf(await open());
  const view = async (): Promise<unknown> =>
    (await harness.get(`/api/view/${site.subdomain}`, { headers: { cookie } })).field("me").email;
  await send(["other@example.org"]);
  const theirs = secret();
  expect(await redeem(harness, { token: theirs }, cookie)).toMatchObject(different);
  await askCode(harness, theirs);
  const code = mailedCode(harness.sent, "other@example.org");
  expect(await redeem(harness, { token: theirs, code }, cookie)).toMatchObject(different);
  expect(await view()).toBe(email);
  // A forwarded link may have opened this session before codes were needed, so it does not count as the invited person.
  await send();
  expect(await redeem(harness, { token: secret() }, cookie)).toMatchObject(required);
  expect(await view()).toBe(email);
});

it("replaces the old link when the invitation is sent again", async () => {
  const { h: harness, send, secret } = await createInvitationsFixture();
  await send();
  const old = secret();
  await askCode(harness, old);
  await send();
  const token = secret();
  const code = mailedCode(
    harness.sent.filter((mail) => mail.subject.includes("code")),
    email,
  );
  expect(await redeem(harness, { token: old })).toMatchObject(gone);
  expect(await redeem(harness, { token: old, code })).toMatchObject(gone);
  expect(await askCode(harness, old)).toMatchObject(gone);
  expect(await redeem(harness, { token })).toMatchObject(required);
  const other = await readerCookie(harness, "other@example.org");
  expect(await redeem(harness, { token }, other)).toMatchObject(different);
  expect((await redeem(harness, { token, code })).status).toBe(200);
});
