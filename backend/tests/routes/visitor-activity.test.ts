import { eq } from "drizzle-orm";
import { expect, it, vi } from "vitest";
import { z } from "zod";

import {
  comments,
  inviteMessages,
  observations,
  pageViewDays,
  readerOpens,
  sites,
  viewerDeviceDays,
} from "../../db/schema";
import { makeHarness } from "../support/helpers";
import { required } from "../support/required";

const email = "ana+demo@external.test";
const app = { origin: "https://app.agenticpages.test", "x-ap-csrf": "1" };
const phone = { "user-agent": "Mozilla/5.0 (iPhone) Version/17.1 Mobile Safari" };
const types = (data: { items: { type: string }[] }) => data.items.map((e) => e.type);
async function setup(detailed = true) {
  const h = makeHarness();
  const { key } = await h.user("owner@team.test");
  const workspaceId = (await h.post("/api/workspaces", { key, json: { name: "Studio" } })).field(
    "workspace",
  ).id;
  const ws = `/api/workspaces/${workspaceId}`;
  const config = (detailedAnalytics: boolean, analyticsEnabled = true) =>
    h.patch(ws, { key, json: { detailedAnalytics, analyticsEnabled } });
  if (detailed) expect((await config(true)).status).toBe(200);
  const create = async (name: string, k = key) =>
    (
      await h.post("/api/sites", {
        key: k,
        json: { workspaceId, name, accessLevel: "private" },
      })
    ).field("site");
  const site = await create("Test & demo");
  const base = `/api/sites/${site.id}`;
  const invite = (who = email) => h.post(`${base}/shares/send`, { key, json: { emails: [who] } });
  const token = () => h.sent.at(-1)!.text.split("/invite#")[1]!.slice(0, 43);
  const pixel = () => new URL(/src="([^"]+)"/.exec(h.sent.at(-1)!.html!)![1]!);
  const redeem = (value = token(), headers = {}) =>
    h.post("/api/reader/invite", {
      json: { token: value },
      headers: { ...app, ...phone, ...headers },
    });
  const path = `${ws}/visitors/${encodeURIComponent(email)}/timeline`;
  const get = (url: string, k = key) => h.get(url, { key: k });
  const timeline = (q = "") => get(`${path}?${q}`);
  const device = (q = "") => get(`${ws}/devices?${q}`);
  const open = (cookie: string, headers = {}) =>
    h.get(`/api/view/${site.subdomain}`, { headers: { cookie, ...phone, ...headers } });
  return {
    h,
    key,
    ws,
    workspaceId,
    site,
    base,
    path,
    create,
    config,
    invite,
    token,
    pixel,
    redeem,
    get,
    timeline,
    device,
    open,
  };
}

it("separates mail image requests, actual link uses, opens, verified sign-ins, measured activity and comments", async () => {
  const { h, get, base, site, workspaceId, invite, token, pixel, redeem, timeline, open, device } =
    await setup();
  expect((await invite()).field("results")[0]?.status).toBe("sent");
  const url = pixel();
  const key = url.searchParams.get("key")!;
  expect(url.origin).toBe(app.origin);
  expect(url.href).not.toContain(token());
  expect(url.href).not.toContain("external");
  expect(h.sent[0]!.html).toContain("Test &amp; demo");
  expect(h.sent[0]!.html).toContain("first load");
  expect(JSON.stringify(await h.db.select().from(inviteMessages))).not.toContain(key);
  const image = url.pathname + url.search;
  const invalid = await h.get(`${url.pathname}?key=bogus`);
  expect(invalid.status).toBe(200);
  expect(invalid.body("text").startsWith("GIF89a")).toBe(true);
  expect((await h.call("HEAD", image)).status).toBe(200);
  for (const header of ["sec-gpc", "dnt"]) {
    await h.get(image, { headers: { [header]: "1" } });
  }
  await h.get("/api/reader/invite");
  expect(types((await timeline()).body("events"))).toEqual(["email_sent", "invited"]);
  expect((await redeem(key)).status).toBe(400);
  for (let i = 0; i < 2; i++) {
    const r = await h.get(image, { headers: phone });
    expect(r.data).toEqual(invalid.data);
    expect(r.headers.get("content-type")).toBe("image/gif");
    expect(r.headers.get("cache-control")).toContain("no-store");
    expect(r.headers.has("set-cookie")).toBe(false);
  }
  expect(types((await timeline()).body("events"))).toEqual(["email_open", "email_sent", "invited"]);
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
  await h.db.insert(observations).values([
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
  await h.db.insert(comments).values([
    { ...comment, id: "a" },
    { ...comment, id: "b", parentId: "a" },
    { ...comment, id: "hidden", internal: true },
    { ...comment, id: "deleted", deletedAt: new Date() },
  ]);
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
  for (const privateValue of [key, token(), email, comment.body, "session2", "unverified"]) {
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
  const first = (await timeline("limit=3")).body("timeline");
  const next = (await timeline(`cursor=${first.nextCursor}`)).body("timeline");
  expect(next.asOf).toBe(first.asOf);
  expect([...first.items, ...next.items]).toEqual(all.items);
  expect(next.nextCursor).toBeNull();
  for (const q of [
    "days=90",
    "limit=101",
    "cursor=abc",
    `days=7&cursor=${first.nextCursor}`,
    `site=${site.id}&cursor=${first.nextCursor}`,
  ]) {
    expect((await timeline(q)).status).toBe(400);
  }
});

it("reconciles older viewer totals and classifies each open without linking anonymous visitors", async () => {
  const { h, site, base, device, get, ws } = await setup(false);
  await h.db.update(sites).set({ accessLevel: "public" }).where(eq(sites.id, site.id));
  const url = `/api/view/${site.subdomain}`;
  const today = new Date().toISOString().slice(0, 10);
  await h.db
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
    expect((await h.get(url, { headers: { "user-agent": agent } })).field("access")).toBe("allow");
  }
  await h.get(`${url}?track=false`, { headers: phone });
  const result = (await device()).body("devices");
  expect(result.source).toBe("viewer");
  expect(result.items.map((r) => r.views)).toEqual([1, 1, 3, 6]);
  expect((await get(`${base}/devices`)).data).toEqual(result);
  expect((await get(`${base}/stats`)).field("totals").views).toBe(11);
  expect((await get(`${ws}/dashboard/traffic`)).field("total").views).toBe(11);
  expect(await h.db.select().from(readerOpens)).toEqual([]);
  expect(JSON.stringify(await h.db.select().from(viewerDeviceDays))).not.toContain("iPhone");
  expect((await device("source=measured")).field("enabled")).toBe(false);
  expect((await device("days=8")).status).toBe(400);
  expect((await get(`${base}/devices?days=0`)).status).toBe(400);
});

it("scopes each resend, stops disabled and expired pixels, and ignores failed mail and opt-outs", async () => {
  const { h, config, invite, pixel, token, redeem, timeline, site, device } = await setup(false);
  await invite();
  expect(h.sent[0]!.html).not.toContain("<img");
  const old = token();
  await config(true);
  await invite();
  const image = pixel().pathname + pixel().search;
  expect((await redeem(old)).status).toBe(400);
  await config(false);
  await h.get(image);
  await config(true);
  await h.db.update(sites).set({ analyticsEnabled: false }).where(eq(sites.id, site.id));
  await h.get(image);
  expect((await device(`site=${site.id}`)).field("enabled")).toBe(false);
  await h.db.update(sites).set({ analyticsEnabled: true }).where(eq(sites.id, site.id));
  await h.db.update(inviteMessages).set({ created: Date.now() - 31 * 86_400_000 });
  await h.get(image);
  expect((await redeem(token(), { dnt: "1" })).status).toBe(200);
  expect(types((await timeline()).body("events"))).toEqual(["email_sent", "email_sent", "invited"]);
  const fail = vi.spyOn(h.env.EMAIL, "send").mockRejectedValueOnce(new Error("test"));
  expect((await invite()).field("results")[0]?.status).toBe("failed");
  fail.mockRestore();
  expect(types((await timeline()).body("events"))).toEqual(["email_sent", "email_sent", "invited"]);
  await config(false, false);
  await invite();
  expect(h.sent.at(-1)!.html).not.toContain("<img");
  expect((await redeem()).status).toBe(200);
  expect(types((await timeline()).body("events"))).toEqual(["email_sent", "email_sent", "invited"]);
});

it("protects profiles, devices and site filters across roles, workspaces and Personal Drives", async () => {
  const { h, key, ws, invite, site, path, get, create, device, timeline, base } = await setup();
  await invite();
  const other = await h.user();
  const memberMail = "member@team.test";
  await h.post(`${ws}/members`, { key, json: { emails: [memberMail] } });
  const member = await h.user(memberMail);
  const result = await h.post("/api/sites", { key: other.key, json: { name: "Elsewhere" } });
  const outside = result.field("site");
  const privateSite = await create("Personal", member.key);
  for (const url of [path, `${ws}/devices`, `${base}/devices`]) {
    expect((await h.get(url)).status).toBe(401);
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
  const image = /src="([^"]+)"/.exec(h.sent.find((m) => m.to === email)!.html!)![1]!;
  const shares = (await get(`${base}/shares`)).field("shares");
  const id = required(shares.find((r) => r.email === email)).id;
  await h.delete(`${base}/shares/${id}`, { key });
  expect((await h.get(new URL(image).pathname + new URL(image).search)).status).toBe(200);
  expect((await timeline()).status).toBe(404);
  expect((await get(`/api/sites/${site.id}/devices`)).status).toBe(200);
});

it("uses indexed date and site ranges for the device and visitor reads", async () => {
  const { h, invite, timeline, device } = await setup();
  await invite();
  const db = h.env.DB;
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
