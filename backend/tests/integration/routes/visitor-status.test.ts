import { expect, it } from "vitest";

import {
  observations,
  pageInvites,
  pageViewDays,
  pageVisits,
  readerCodes,
  readerOpens,
  viewerActivity,
  viewerDeviceDays,
} from "../../../db/schema";
import { sha256Hex } from "../../../lib/helpers/hash";
import type { TestResponse } from "../../support/harness";
import { guest, visitorNumbers } from "../../support/visitor-numbers-fixture";

const headers = { origin: "https://app.agenticpages.test", "x-ap-csrf": "1" };
type Numbers = Awaited<ReturnType<typeof visitorNumbers>>;
type Opened = Numbers & {
  cookie: string;
  site: Awaited<ReturnType<Numbers["page"]>>;
  open: (extra?: Record<string, string>) => Promise<TestResponse>;
};

/** A reader signed in with an email code, without an invitation, and a workspace without analytics. */
async function codeReader(analyticsEnabled = false): Promise<Opened> {
  const numbers = await visitorNumbers();
  const { h: harness, ws, owner, page } = numbers;
  await harness.patch(`/api/workspaces/${ws.id}`, { key: owner.key, json: { analyticsEnabled } });
  const site = await page(owner.key, { name: "Open to emails", accessLevel: "gated" });
  await harness.db.insert(readerCodes).values({
    id: "rc_status",
    email: guest,
    codeHash: await sha256Hex(`reader|${guest}|123456`),
    expiresAt: new Date(Date.now() + 60_000),
  });
  const verified = await harness.post("/api/reader/verify", {
    json: { email: guest, code: "123456" },
    headers,
  });
  expect(verified.status).toBe(200);
  const cookie = (verified.headers.get("set-cookie") ?? "").split(";")[0] ?? "";
  const open = async (extra: Record<string, string> = {}): Promise<TestResponse> => {
    const view = await harness.get(`/api/view/${site.subdomain}`, {
      headers: { cookie, ...extra },
    });
    expect(view.field("access")).toBe("allow");
    return view;
  };
  return { ...numbers, cookie, site, open };
}
async function expectNoMeasurements({ db }: Numbers["h"]): Promise<void> {
  for (const table of [pageVisits, pageViewDays, viewerDeviceDays, readerOpens, observations]) {
    expect(await db.select().from(table)).toEqual([]);
  }
}

it("marks the first visit only once, and nothing else, when analytics is off", async () => {
  const { h: harness, open, list, panel, discussion, site, get } = await codeReader();
  expect((await list()).visitors).toEqual([]);
  await open();
  await open();
  const marks = await harness.db.select().from(viewerActivity);
  expect(marks).toHaveLength(1);
  const { visitors, stats } = await list();
  expect(stats).toEqual({ active: 1, invited: 0, pagesViewed: 0, views: 0 });
  expect(visitors).toMatchObject([
    {
      email: guest,
      status: "active",
      views: 0,
      pages: 0,
      lastPage: null,
      lastSeenAt: null,
      firstSeenAt: marks[0]?.verifiedAt.toISOString(),
      sites: [{ id: site.id }],
    },
  ]);
  expect((await panel()).pages).toMatchObject([{ page: { id: site.id }, views: 0 }]);
  expect((await discussion()).comments).toEqual([]);
  expect((await get(`/visitors/${guest}/timeline`)).status).toBe(200);
  await expectNoMeasurements(harness);
});

it("marks nobody who asked not to be tracked, who is on the team or who only previews", async () => {
  const { h: harness, open, site, mia, cookie } = await codeReader();
  await open({ dnt: "1" });
  await open({ "sec-gpc": "1" });
  await harness.get(`/api/view/${site.subdomain}`, { key: mia.key });
  await harness.get(`/api/view/${site.subdomain}?track=false`, { headers: { cookie } });
  expect(await harness.db.select().from(viewerActivity)).toEqual([]);
  await expectNoMeasurements(harness);
});

it("needs no mark when analytics is on", async () => {
  const { h: harness, open, list } = await codeReader(true);
  await open();
  expect(await harness.db.select().from(viewerActivity)).toEqual([]);
  expect((await list()).visitors).toMatchObject([{ status: "active", views: 1, pages: 1 }]);
});

it("turns an invited person active once the personal link was used", async () => {
  const { h: harness, page, owner, ws, list } = await visitorNumbers();
  await harness.patch(`/api/workspaces/${ws.id}`, {
    key: owner.key,
    json: { analyticsEnabled: false },
  });
  const site = await page(owner.key, { name: "Invited", accessLevel: "private" });
  const sendInvitation = (): Promise<TestResponse> =>
    harness.post(`/api/sites/${site.id}/shares/send`, {
      key: owner.key,
      json: { emails: [guest] },
    });
  expect((await sendInvitation()).status).toBe(200);
  expect((await list()).visitors).toMatchObject([{ status: "invited", firstSeenAt: null }]);
  const token = /\/invite#([\w-]{43})/.exec(harness.sent.at(-1)?.text ?? "")?.[1];
  const used = await harness.post("/api/reader/invite", { json: { token }, headers });
  expect(used.status).toBe(200);
  expect((await harness.db.select().from(pageInvites))[0]?.usedAt).not.toBeNull();
  expect((await list("status=active")).visitors).toMatchObject([{ email: guest, views: 0 }]);
  const cookie = (used.headers.get("set-cookie") ?? "").split(";")[0] ?? "";
  await harness.get(`/api/view/${site.subdomain}`, { headers: { cookie } });
  // A new invitation replaces the used link. The first visit stays.
  expect((await sendInvitation()).status).toBe(200);
  expect((await list()).visitors).toMatchObject([{ status: "active" }]);
  await expectNoMeasurements(harness);
});
