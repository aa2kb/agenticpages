import { eq } from "drizzle-orm";
import { expect, it, vi } from "vitest";
import { z } from "zod";

import {
  inviteMessages,
  pageViewDays,
  readerOpens,
  sites,
  viewerDeviceDays,
} from "../../../db/schema";
import { required } from "../../support/required";
import { createVisitorActivityFixture } from "../../support/visitor-activity-fixture";

const email = "ana+demo@external.test";
const phone = { "user-agent": "Mozilla/5.0 (iPhone) Version/17.1 Mobile Safari" };
const types = (data: { items: { type: string }[] }): string[] => data.items.map((e) => e.type);
it("reconciles older viewer totals and classifies each open without linking anonymous visitors", async () => {
  const {
    h: harness,
    site,
    base,
    device,
    get,
    ws,
  } = await createVisitorActivityFixture({ detailed: false });
  await harness.db.update(sites).set({ accessLevel: "public" }).where(eq(sites.id, site.id));
  const url = `/api/view/${site.subdomain}`;
  const today = new Date().toISOString().slice(0, 10);
  await harness.db
    .insert(pageViewDays)
    .values({ siteId: site.id, visitor: "existing", day: today, views: 4 });
  for (const agent of [
    "iPhone Mobile",
    "iPad",
    "Android Tablet",
    "Macintosh",
    "",
    "Macintosh Mobile/15E148",
    "unidentified",
  ]) {
    expect((await harness.get(url, { headers: { "user-agent": agent } })).field("access")).toBe(
      "allow",
    );
  }
  await harness.get(`${url}?track=false`, { headers: phone });
  const result = (await device()).body("devices");
  expect(result.source).toBe("viewer");
  expect(result.items.map((r) => r.views)).toEqual([1, 1, 3, 6]);
  expect((await get(`${base}/devices`)).data).toEqual(result);
  expect((await get(`${base}/stats`)).field("totals").views).toBe(11);
  expect((await get(`${ws}/dashboard/traffic`)).field("total").views).toBe(11);
  expect(await harness.db.select().from(readerOpens)).toEqual([]);
  expect(JSON.stringify(await harness.db.select().from(viewerDeviceDays))).not.toContain("iPhone");
  expect((await device("source=measured")).field("enabled")).toBe(false);
  expect((await device("days=8")).status).toBe(400);
  expect((await get(`${base}/devices?days=0`)).status).toBe(400);
});

it("scopes each resend, stops disabled and expired pixels, and ignores failed mail and opt-outs", async () => {
  const {
    h: harness,
    config,
    invite,
    pixel,
    token,
    redeem,
    timeline,
    site,
    device,
  } = await createVisitorActivityFixture({ detailed: false });
  await invite();
  expect(harness.sent[0]!.html).not.toContain("<img");
  const old = token();
  await config({ detailedAnalytics: true });
  await invite();
  const image = pixel().pathname + pixel().search;
  expect((await redeem(old)).status).toBe(400);
  await config({ detailedAnalytics: false });
  await harness.get(image);
  await config({ detailedAnalytics: true });
  await harness.db.update(sites).set({ analyticsEnabled: false }).where(eq(sites.id, site.id));
  await harness.get(image);
  expect((await device(`site=${site.id}`)).field("enabled")).toBe(false);
  await harness.db.update(sites).set({ analyticsEnabled: true }).where(eq(sites.id, site.id));
  await harness.db.update(inviteMessages).set({ created: Date.now() - 31 * 86_400_000 });
  await harness.get(image);
  expect((await redeem(token(), { dnt: "1" })).status).toBe(200);
  expect(types((await timeline()).body("events"))).toEqual(["email_sent", "email_sent", "invited"]);
  const fail = vi.spyOn(harness.env.EMAIL, "send").mockRejectedValueOnce(new Error("test"));
  expect((await invite()).field("results")[0]?.status).toBe("failed");
  fail.mockRestore();
  expect(types((await timeline()).body("events"))).toEqual(["email_sent", "email_sent", "invited"]);
  await config({ detailedAnalytics: false, analyticsEnabled: false });
  await invite();
  expect(harness.sent.at(-1)!.html).not.toContain("<img");
  expect((await redeem()).status).toBe(200);
  expect(types((await timeline()).body("events"))).toEqual(["email_sent", "email_sent", "invited"]);
});

it("protects profiles, devices and site filters across roles, workspaces and Personal Drives", async () => {
  const {
    h: harness,
    key,
    ws,
    invite,
    site,
    path,
    get,
    create,
    device,
    timeline,
    base,
  } = await createVisitorActivityFixture();
  await invite();
  const other = await harness.user();
  const memberMail = "member@team.test";
  await harness.post(`${ws}/members`, { key, json: { emails: [memberMail] } });
  const member = await harness.user(memberMail);
  const result = await harness.post("/api/sites", { key: other.key, json: { name: "Elsewhere" } });
  const outside = result.field("site");
  const privateSite = await create("Personal", member.key);
  for (const url of [path, `${ws}/devices`, `${base}/devices`]) {
    expect((await harness.get(url)).status).toBe(401);
    expect((await get(url, other.key)).status).toBe(404);
    expect((await get(url, member.key)).status, url).toBe(url === `${base}/devices` ? 404 : 403);
  }
  for (const id of [outside.id, privateSite.id, "missing"]) {
    expect((await device(`site=${id}`)).status).toBe(404);
    expect((await timeline(`site=${id}`)).status).toBe(404);
  }
  await invite(memberMail);
  for (const name of [memberMail, "none@external.test"]) {
    expect((await get(`${ws}/visitors/${name}/timeline`)).status).toBe(404);
    expect((await device(`visitor=${name}`)).status).toBe(404);
  }
  const image = /src="([^"]+)"/.exec(harness.sent.find((m) => m.to === email)!.html!)![1]!;
  const shares = (await get(`${base}/shares`)).field("shares");
  const id = required(shares.find((r) => r.email === email)).id;
  await harness.delete(`${base}/shares/${id}`, { key });
  expect((await harness.get(new URL(image).pathname + new URL(image).search)).status).toBe(200);
  expect((await timeline()).status).toBe(404);
  expect((await get(`/api/sites/${site.id}/devices`)).status).toBe(200);
});

it("uses indexed date and site ranges for the device and visitor reads", async () => {
  const { h: harness, invite, timeline, device } = await createVisitorActivityFixture();
  await invite();
  const db = harness.env.DB;
  const spy = vi.spyOn(db, "query");
  await timeline();
  await device("source=viewer");
  await device(`source=measured&visitor=${encodeURIComponent(email)}`);
  const queries = spy.mock.calls.filter(
    ([q]) => typeof q === "string" && q.startsWith("WITH chosen"),
  );
  spy.mockRestore();
  const client = await db.connect();
  const plans: string[] = [];
  try {
    await client.query("BEGIN");
    await client.query("SET LOCAL enable_seqscan = off");
    const statement = z.tuple([z.string(), z.array(z.unknown())]);
    for (const [query, args] of z.array(statement).parse(queries)) {
      const result = await client.query<{ "QUERY PLAN": string }>(`EXPLAIN ${query}`, args);
      plans.push(...result.rows.map((r) => r["QUERY PLAN"]));
    }
  } finally {
    await client.query("ROLLBACK");
    client.release();
  }
  const plan = plans.join("\n");
  for (const index of [
    "comments_reader_history",
    "reader_opens_history",
    "invite_messages_share",
    "obs_reader",
    "viewer_device_days",
  ]) {
    expect(plan).toContain(index);
  }
});
