import { expect, it, vi } from "vitest";

import { createInvitationsFixture } from "../../support/invitations-fixture";
import { readLogLine } from "../../support/read-log-line";
import { required } from "../../support/required";

const path = "/api/reader/invite";
const email = "guest@example.org";
it("isolates failures in a batch and can retry only the affected share", async () => {
  const { h: harness, send, base, key, open } = await createInvitationsFixture();
  const mailbox = harness.env.EMAIL;
  harness.env.EMAIL = {
    send: async (mail: Parameters<typeof mailbox.send>[0]) => {
      if (mail.to === email) throw new Error("Delivery unavailable");
      return mailbox.send(mail);
    },
  } as typeof mailbox;
  const batch = await send([email, "second@example.org", email.toUpperCase()]);
  expect(batch.field("results")).toMatchObject([
    { email, status: "failed", share: { email } },
    { email: "second@example.org", status: "sent" },
  ]);
  expect(harness.sent).toHaveLength(1);
  expect((await open()).status).toBe(200);
  harness.env.EMAIL = mailbox;
  expect((await send()).field("results")[0]).toMatchObject({
    status: "sent",
    share: { id: required(batch.field("results")[0]?.share).id },
  });
  expect((await harness.get(`${base}/shares`, { key })).field("shares")).toHaveLength(2);
});

it("logs why an email was not sent, without the address, link or provider message", async () => {
  const { h: harness, send } = await createInvitationsFixture();
  const print = vi.spyOn(console, "log").mockReturnValue();
  const entry = { level: "warn", operation: "page_invite.send", share: "sh", traceId: "req" };
  const notSent = (step: string, code: string): void => {
    expect(print).toHaveBeenCalledTimes(1);
    expect(readLogLine(print.mock.calls[0]?.[0])).toEqual({ ...entry, code, step });
    print.mockClear();
  };
  const mailbox = harness.env.EMAIL;
  try {
    for (let i = 0; i < 5; i++) expect((await send()).field("results")[0]?.status).toBe("sent");
    expect(print).not.toHaveBeenCalled();
    expect((await send()).field("results")[0]?.status).toBe("failed");
    notSent("recipient_limit", "rate_limited");
    for (const [error, code] of [
      [Object.assign(new Error(`Rejected ${email}`), { code: "E_FIXTURE" }), "E_FIXTURE"],
      [Object.assign(new Error("Rejected"), { code: `to ${email}` }), "Error"],
      [new Error(`Rejected ${email}`), "Error"],
    ] as const) {
      harness.env.EMAIL = {
        send: async () => {
          throw error;
        },
      };
      expect((await send(["second@example.org"])).field("results")[0]?.status).toBe("failed");
      notSent("send_email", code);
    }
    harness.env.EMAIL = mailbox;
    harness.env.EMAIL_MONTHLY_CAP = "0";
    expect((await send(["third@example.org"])).field("results")[0]?.status).toBe("failed");
    notSent("send_email", "email_limit_reached");
  } finally {
    print.mockRestore();
  }
});

it("counts all visited pages, preserves role and limits workspace profiles to admins", async () => {
  const { h: harness, base, key, site, create, ws, send, enter } = await createInvitationsFixture();
  await send();
  const headers = await enter();
  await harness.get(`/api/view/${site.subdomain}`, { headers });
  await harness.post(`${base}/comments`, { headers, json: { body: "Review" } });
  const other = await create("Plan");
  await harness.post(`/api/sites/${other.id}/shares`, { key, json: { email } });
  const token = harness.sent.at(-1)!.text.split("#")[1]!.slice(0, 43);
  const next = await harness.post(path, { headers, json: { token } });
  await harness.get(`/api/view/${other.subdomain}`, {
    headers: { cookie: next.headers.get("set-cookie")!.split(";")[0]! },
  });
  const list = `/api/workspaces/${ws.id}/visitors`;
  expect((await harness.get(list, { key })).field("stats").pagesViewed).toBe(2);
  const url = `${list}/${encodeURIComponent(email)}`;
  const profile = (await harness.get(url, { key })).body("profile");
  expect(profile.pages).toHaveLength(2);
  expect(profile.pages[0]).toMatchObject({ role: "comment", views: 1 });
  expect(profile.recentComments[0]?.body).toBe("Review");
  expect((await harness.get(url, { headers })).status).toBe(401);
});
