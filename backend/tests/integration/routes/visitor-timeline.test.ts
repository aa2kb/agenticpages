import { expect, it } from "vitest";

import { comments, inviteMessages, observations } from "../../../db/schema";
import type { Bodies } from "../../support/read-response";
import { createVisitorActivityFixture } from "../../support/visitor-activity-fixture";

const email = "ana+demo@external.test";
const app = { origin: "https://app.agenticpages.test", "x-ap-csrf": "1" };
const phone = { "user-agent": "Mozilla/5.0 (iPhone) Version/17.1 Mobile Safari" };
const types = (data: { items: { type: string }[] }): string[] => data.items.map((e) => e.type);
type Activity = Awaited<ReturnType<typeof createVisitorActivityFixture>>;
async function verifyEmailPixel({
  h: harness,
  invite,
  pixel,
  token,
  timeline,
  redeem,
}: Activity): Promise<string> {
  expect((await invite()).field("results")[0]?.status).toBe("sent");
  const url = pixel();
  const key = url.searchParams.get("key")!;
  expect(url.origin).toBe(app.origin);
  expect(url.href).not.toContain(token());
  expect(url.href).not.toContain("external");
  expect(harness.sent[0]!.html).toContain("Test &amp; demo");
  expect(harness.sent[0]!.html).toContain("first load");
  expect(JSON.stringify(await harness.db.select().from(inviteMessages))).not.toContain(key);
  const image = url.pathname + url.search;
  const invalid = await harness.get(`${url.pathname}?key=bogus`);
  expect(invalid.status).toBe(200);
  expect(invalid.body("text").startsWith("GIF89a")).toBe(true);
  expect((await harness.call("HEAD", image)).status).toBe(200);
  for (const header of ["sec-gpc", "dnt"]) {
    await harness.get(image, { headers: { [header]: "1" } });
  }
  await harness.get("/api/reader/invite");
  expect(types((await timeline()).body("events"))).toEqual(["email_sent", "invited"]);
  expect((await redeem(key)).status).toBe(400);
  for (let i = 0; i < 2; i++) {
    const response = await harness.get(image, { headers: phone });
    expect(response.data).toEqual(invalid.data);
    expect(response.headers.get("content-type")).toBe("image/gif");
    expect(response.headers.get("cache-control")).toContain("no-store");
    expect(response.headers.has("set-cookie")).toBe(false);
  }
  expect(types((await timeline()).body("events"))).toEqual(["email_open", "email_sent", "invited"]);
  return key;
}
async function checkActivity({ site, redeem, timeline, open }: Activity): Promise<void> {
  const accepted = await redeem();
  expect(accepted.status).toBe(200);
  expect((await redeem()).status).toBe(400);
  const cookie = accepted.headers.get("set-cookie")!.split(";")[0]!;
  for (const header of ["sec-gpc", "dnt"]) await open(cookie, { [header]: "1" });
  expect((await open(cookie)).field("access")).toBe("allow");
  const seen = await timeline();
  expect(types(seen.body("events"))).toEqual([
    "viewer_open",
    "link_open",
    "email_open",
    "email_sent",
    "invited",
  ]);
  expect(seen.field("items")[0]).toMatchObject({
    device: "Mobile",
    browser: "Safari 17",
    platform: "iOS",
    siteId: site.id,
  });
  expect(seen.field("items")[1]?.device).toBe("Mobile");
  expect(seen.field("items")[2]?.device).toBeNull();
  expect(seen.headers.get("server-timing")).toContain("api;dur=");
  expect(seen.headers.get("cache-control")).toContain("no-store");
}
async function seedObservations({ h: harness, site, workspaceId }: Activity): Promise<string> {
  const at = Date.now();
  const shared = {
    reader: email,
    siteId: site.id,
    workspaceId,
    at,
    device: "Tablet",
    known: 1,
    version: 2,
  };
  await harness.db.insert(observations).values([
    { ...shared, id: "unverified", kind: "auth" },
    { ...shared, id: "auth", kind: "auth", verified: at },
    { ...shared, id: "one", kind: "view", session: "session" },
    { ...shared, id: "two", kind: "click", target: "Button #3", session: "session" },
    { ...shared, id: "anonymous", kind: "view", reader: null, session: "session2", known: 0 },
  ]);
  const comment = {
    siteId: site.id,
    authorEmail: email,
    body: "Never return the text",
    createdAt: new Date(at),
  };
  await harness.db.insert(comments).values([
    { ...comment, id: "a" },
    { ...comment, id: "b", parentId: "a" },
    { ...comment, id: "hidden", internal: true },
    { ...comment, id: "deleted", deletedAt: new Date() },
  ]);
  return comment.body;
}
async function verifyTimeline(
  { site, timeline, device, get, base, token }: Activity,
  key: string,
  commentBody: string,
): Promise<Bodies["timeline"]> {
  const all = (await timeline(`site=${site.id}`)).body("timeline");
  expect(types(all)).toEqual([
    "reply",
    "comment",
    "click",
    "view",
    "sign_in",
    "viewer_open",
    "link_open",
    "email_open",
    "email_sent",
    "invited",
  ]);
  for (const privateValue of [key, token(), email, commentBody, "session2", "unverified"]) {
    expect(JSON.stringify(all)).not.toContain(privateValue);
  }
  const visitor = `visitor=${encodeURIComponent(email)}`;
  const recent = await device(`${visitor}&days=90`);
  expect(recent.data).toMatchObject({ days: 30, source: "measured" });
  expect(recent.field("items")).toContainEqual({
    device: "Tablet",
    views: 1,
    clicks: 1,
    sessions: 1,
  });
  expect((await device()).field("items")[2]).toMatchObject({ views: 2, clicks: 1, sessions: 2 });
  const stats = (await get(`${base}/devices`)).body("devices");
  expect(stats.items[1]).toEqual({ device: "Mobile", views: 1, clicks: null, sessions: null });
  expect((await device(`${visitor}&source=viewer`)).data).toEqual(stats);
  const slides = await device("source=viewer&kind=presentation");
  expect(slides.body("devices").items.every((row) => row.views === 0)).toBe(true);
  return all;
}
it("separates mail image requests, actual link uses, opens, verified sign-ins, measured activity and comments", async () => {
  const activity = await createVisitorActivityFixture();
  const key = await verifyEmailPixel(activity);
  await checkActivity(activity);
  const commentBody = await seedObservations(activity);
  const all = await verifyTimeline(activity, key, commentBody);
  const { timeline, site } = activity;
  const first = (await timeline("limit=3")).body("timeline");
  const next = (await timeline(`cursor=${first.nextCursor}`)).body("timeline");
  expect(next.asOf).toBe(first.asOf);
  expect([...first.items, ...next.items]).toEqual(all.items);
  expect(next.nextCursor).toBeNull();
  for (const query of [
    "days=90",
    "limit=101",
    "cursor=abc",
    `days=7&cursor=${first.nextCursor}`,
    `site=${site.id}&cursor=${first.nextCursor}`,
  ]) {
    expect((await timeline(query)).status).toBe(400);
  }
});
