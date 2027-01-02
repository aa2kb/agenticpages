import { like } from "drizzle-orm";
import { expect, it } from "vitest";

import { pageInvites, rateLimits, readerCodes } from "../../../db/schema";
import type { Harness, TestResponse } from "../../support/harness";
import { mailedCode } from "../../support/invitation-mail";
import { createInvitationsFixture } from "../../support/invitations-fixture";

const path = "/api/reader/invite";
const app = { origin: "https://app.agenticpages.test", "x-ap-csrf": "1" };
const email = "guest@example.org";
const masked = "g•••@e•••.org";
const redeem = (harness: Harness, json: { token: string; code?: string }): Promise<TestResponse> =>
  harness.post(path, { headers: app, json });
const askCode = (harness: Harness, token: string): Promise<TestResponse> =>
  harness.post(`${path}/code`, { headers: app, json: { token } });
const wrongOf = (code: string): string => (code === "000000" ? "111111" : "000000");

it("opens nothing with a forwarded link alone and sends nothing by itself", async () => {
  const { h: harness, site, send, secret } = await createInvitationsFixture();
  await send();
  const token = secret();
  const before = await harness.db.select().from(pageInvites);
  const landing = await harness.get(path);
  const alone = await redeem(harness, { token });
  expect(alone.status).toBe(403);
  expect(alone.data).toMatchObject({ error: { code: "code_required" }, email: masked });
  expect(alone.headers.get("set-cookie")).toBeNull();
  expect(harness.sent).toHaveLength(1);
  expect(await harness.db.select().from(pageInvites)).toEqual(before);
  const sent = await askCode(harness, token);
  expect(sent.data).toEqual({ ok: true });
  expect(harness.sent).toHaveLength(2);
  for (const answer of [landing, alone, sent]) {
    expect(JSON.stringify(answer.data)).not.toContain("guest");
    expect(JSON.stringify([...answer.headers])).not.toContain("guest");
  }
  const opened = await redeem(harness, { token, code: mailedCode(harness.sent, email) });
  expect(opened.status).toBe(200);
  expect(opened.data).toEqual({ viewerUrl: site.viewerUrl });
  const headers = { cookie: opened.headers.get("set-cookie")!.split(";")[0]! };
  const view = await harness.get(`/api/view/${site.subdomain}`, { headers });
  expect(view.data).toMatchObject({ access: "allow", me: { email } });
  for (const used of [await redeem(harness, { token }), await askCode(harness, token)]) {
    expect(used).toMatchObject({ status: 400, data: { error: { code: "invalid_invite" } } });
  }
  expect(harness.sent).toHaveLength(2);
});

it("refuses wrong, worn out and expired codes without spending the link", async () => {
  const { h: harness, send, secret } = await createInvitationsFixture();
  await send();
  const token = secret();
  const before = await harness.db.select().from(pageInvites);
  await askCode(harness, token);
  const first = mailedCode(harness.sent, email);
  for (let i = 0; i < 5; i++) {
    const wrong = await redeem(harness, { token, code: wrongOf(first) });
    expect(wrong).toMatchObject({ status: 400, data: { error: { code: "invalid_code" } } });
  }
  const worn = await redeem(harness, { token, code: first });
  expect(worn).toMatchObject({ status: 429, data: { error: { code: "too_many_attempts" } } });
  await askCode(harness, token);
  const second = mailedCode(harness.sent, email);
  await harness.db.update(readerCodes).set({ expiresAt: new Date(0) });
  const late = await redeem(harness, { token, code: second });
  expect(late).toMatchObject({ status: 400, data: { error: { code: "invalid_code" } } });
  expect(await harness.db.select().from(pageInvites)).toEqual(before);
  await askCode(harness, token);
  expect((await redeem(harness, { token, code: mailedCode(harness.sent, email) })).status).toBe(
    200,
  );
});

it("does not open an invitation with the code of another person", async () => {
  const { h: harness, send } = await createInvitationsFixture();
  await send([email, "other@example.org"]);
  const tokenOf = (to: string): string =>
    harness.sent
      .find((mail) => mail.to === to)!
      .text.split("/invite#")[1]!
      .slice(0, 43);
  const [guest, other] = [tokenOf(email), tokenOf("other@example.org")];
  await askCode(harness, guest);
  await askCode(harness, other);
  const code = mailedCode(harness.sent, "other@example.org");
  const crossed = await redeem(harness, { token: guest, code });
  expect(crossed).toMatchObject({ status: 400, data: { error: { code: "invalid_code" } } });
  expect((await redeem(harness, { token: other, code })).status).toBe(200);
});

it("sends no code for a revoked, expired or unknown invitation", async () => {
  const { h: harness, key, base, send, secret } = await createInvitationsFixture();
  const gone = { status: 400, data: { error: { code: "invalid_invite" } } };
  await send();
  await harness.db.update(pageInvites).set({ expiresAt: new Date(0) });
  expect(await askCode(harness, secret())).toMatchObject(gone);
  const share = (await send()).field("results")[0]!.share!;
  const code =
    (await askCode(harness, secret())).status === 200 ? mailedCode(harness.sent, email) : "";
  await harness.delete(`${base}/shares/${share.id}`, { key });
  const mails = harness.sent.length;
  expect(await askCode(harness, secret())).toMatchObject(gone);
  expect(await redeem(harness, { token: secret(), code })).toMatchObject(gone);
  expect(await askCode(harness, "x".repeat(43))).toMatchObject(gone);
  expect(harness.sent).toHaveLength(mails);
});

it("limits code emails per address, invitation and browser request", async () => {
  const { h: harness, send, secret } = await createInvitationsFixture();
  await send();
  const token = secret();
  const cross = await harness.post(`${path}/code`, { json: { token } });
  expect(cross.status).toBe(403);
  for (let i = 0; i < 5; i++) expect((await askCode(harness, token)).status).toBe(200);
  expect((await askCode(harness, token)).status).toBe(429);
  const forget = (): Promise<unknown> =>
    harness.db.delete(rateLimits).where(like(rateLimits.key, "reader:email:%"));
  await forget();
  for (let i = 0; i < 4; i++) expect((await askCode(harness, token)).status).toBe(200);
  const limited = await askCode(harness, token);
  expect(limited.field("error").message).toContain("Ask the sender for a new link");
  expect(harness.sent).toHaveLength(10);
  await harness.db.delete(rateLimits).where(like(rateLimits.key, "invite:code:%"));
  await harness.db
    .update(rateLimits)
    .set({ count: 1000 })
    .where(like(rateLimits.key, "reader:ip:%"));
  expect((await askCode(harness, token)).status).toBe(429);
});
