import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";

import { gateCodes, sites, viewerActivity } from "../../db/schema";
import { parseJson } from "../../lib/helpers/parse-json";
import { fetchHost, makeServeHarness, seedSite } from "../support/testkit";
import type { ServeHarness } from "../support/testkit";

const HOST = "acme.agenticpages.test";

const post = (h: ServeHarness, action: string, json: unknown, extra: Record<string, string> = {}) =>
  fetchHost(h, HOST, `/__ap/gate/${action}`, {
    method: "POST",
    body: JSON.stringify(json),
    headers: {
      "content-type": "application/json",
      origin: `https://${HOST}`,
      "cf-connecting-ip": "198.51.100.1",
      ...extra,
    },
  });

const lastCode = (h: ServeHarness) => /\b(\d{6})\b/.exec(h.sent.at(-1)!.subject)![1]!;
const cookieOf = (r: { headers: Headers }) => r.headers.get("set-cookie")!.split(";")[0]!;

async function signIn(h: ServeHarness, email: string) {
  await post(h, "send-code", { email });
  return post(h, "verify-code", { email, code: lastCode(h) });
}

describe("gated site", () => {
  it("shows the gate page to a browser and a JSON 401 to everything else", async () => {
    const h = makeServeHarness();
    await seedSite(h, { access: "gated" });
    const page = await fetchHost(h, HOST, "/", { headers: { accept: "text/html" } });
    expect(page.status).toBe(401);
    expect(page.text).toContain("Demo site");
    expect(page.text).toContain('viewBox="0 0 512 512"');
    expect(page.text).toContain('fill="#FF5C35"');
    expect(page.headers.get("content-security-policy")).toMatch(/script-src 'nonce-[^']+'/);
    expect(page.headers.get("cache-control")).toBe("no-store");
    expect(page.text).not.toContain("hello");
    const api = await fetchHost(h, HOST, "/", { headers: { accept: "application/json" } });
    expect(api.status).toBe(401);
    expect(parseJson(api.text)).toMatchObject({ error: { code: "sign_in_required" } });
  });

  it("completes the code flow, then serves the site with private caching", async () => {
    const h = makeServeHarness();
    await seedSite(h, { access: "gated" });
    const sent = await post(h, "send-code", { email: "Viewer@Example.com" });
    expect(sent.status).toBe(200);
    expect(h.sent).toHaveLength(1);
    expect(h.sent[0]!.to).toBe("viewer@example.com");
    const verified = await post(h, "verify-code", {
      email: "viewer@example.com",
      code: lastCode(h),
    });
    expect(verified.status).toBe(200);
    const setCookie = verified.headers.get("set-cookie")!;
    expect(setCookie).toMatch(/^__Host-ap_viewer=/);
    for (const flag of ["HttpOnly", "Secure", "SameSite=Lax", "Path=/"]) {
      expect(setCookie).toContain(flag);
    }
    expect(setCookie).not.toMatch(/Domain=/i);
    const page = await fetchHost(h, HOST, "/", { headers: { cookie: cookieOf(verified) } });
    expect(page.status).toBe(200);
    expect(page.text).toContain("hello");
    expect(page.headers.get("cache-control")).toBe("private, no-cache");
    expect((await h.db.select().from(viewerActivity)).map((r) => r.email)).toEqual([
      "viewer@example.com",
    ]);
    const info = await fetchHost(h, HOST, "/__ap/gate/info", {
      headers: { cookie: cookieOf(verified) },
    });
    expect(JSON.parse(info.text)).toMatchObject({
      authenticated: true,
      email: "viewer@example.com",
      accessLevel: "gated",
    });
  });

  it("uses the plain cookie name and no Secure flag over http", async () => {
    const h = makeServeHarness();
    await seedSite(h, { access: "gated" });
    const send = await fetchHost(h, HOST, "/__ap/gate/send-code", {
      https: false,
      method: "POST",
      body: JSON.stringify({ email: "a@example.com" }),
      headers: { "content-type": "application/json", origin: `http://${HOST}` },
    });
    expect(send.status).toBe(200);
    const v = await fetchHost(h, HOST, "/__ap/gate/verify-code", {
      https: false,
      method: "POST",
      body: JSON.stringify({ email: "a@example.com", code: lastCode(h) }),
      headers: { "content-type": "application/json", origin: `http://${HOST}` },
    });
    expect(v.headers.get("set-cookie")).toMatch(/^ap_viewer=/);
    expect(v.headers.get("set-cookie")).not.toContain("Secure");
  });

  it("makes a code single use", async () => {
    const h = makeServeHarness();
    await seedSite(h, { access: "gated" });
    await post(h, "send-code", { email: "a@example.com" });
    const code = lastCode(h);
    expect((await post(h, "verify-code", { email: "a@example.com", code })).status).toBe(200);
    expect((await post(h, "verify-code", { email: "a@example.com", code })).status).toBe(400);
  });

  it("stores only a hash of the code", async () => {
    const h = makeServeHarness();
    await seedSite(h, { access: "gated" });
    await post(h, "send-code", { email: "a@example.com" });
    const [row] = await h.db.select().from(gateCodes);
    expect(JSON.stringify(row)).not.toContain(lastCode(h));
    expect(row!.expiresAt.getTime() - Date.now()).toBeLessThanOrEqual(10 * 60_000);
  });

  it("refuses a wrong code, locks after 5 tries, and a new code resets", async () => {
    const h = makeServeHarness();
    await seedSite(h, { access: "gated" });
    await post(h, "send-code", { email: "a@example.com" });
    const real = lastCode(h);
    const wrong = real === "000000" ? "111111" : "000000";
    for (let i = 0; i < 5; i++) {
      expect((await post(h, "verify-code", { email: "a@example.com", code: wrong })).status).toBe(
        400,
      );
    }
    const locked = await post(h, "verify-code", { email: "a@example.com", code: real });
    expect(locked.status).toBe(429);
    expect(locked.headers.get("set-cookie")).toBeNull();
    await post(h, "send-code", { email: "a@example.com" });
    expect(
      (await post(h, "verify-code", { email: "a@example.com", code: lastCode(h) })).status,
    ).toBe(200);
  });

  it("refuses an expired code", async () => {
    const h = makeServeHarness();
    await seedSite(h, { access: "gated" });
    await post(h, "send-code", { email: "a@example.com" });
    await h.db.update(gateCodes).set({ expiresAt: new Date(Date.now() - 1000) });
    expect(
      (await post(h, "verify-code", { email: "a@example.com", code: lastCode(h) })).status,
    ).toBe(400);
  });

  it("limits codes per email", async () => {
    const h = makeServeHarness();
    await seedSite(h, { access: "gated" });
    const statuses: number[] = [];
    for (let i = 0; i < 7; i++) {
      statuses.push((await post(h, "send-code", { email: "a@example.com" })).status);
    }
    expect(statuses.slice(0, 5)).toEqual([200, 200, 200, 200, 200]);
    expect(statuses[6]).toBe(429);
    expect(h.sent).toHaveLength(5);
  });

  it("limits codes per IP", async () => {
    const h = makeServeHarness();
    await seedSite(h, { access: "gated" });
    let limited = 0;
    for (let i = 0; i < 35; i++) {
      if ((await post(h, "send-code", { email: `u${i}@example.com` })).status === 429) limited++;
    }
    expect(limited).toBe(5);
  });

  it("checks the request shape: JSON only, same origin, valid email and code", async () => {
    const h = makeServeHarness();
    await seedSite(h, { access: "gated" });
    expect(
      (await post(h, "send-code", { email: "a@example.com" }, { origin: "https://evil.example" }))
        .status,
    ).toBe(403);
    const form = await fetchHost(h, HOST, "/__ap/gate/send-code", {
      method: "POST",
      body: "email=a@example.com",
      headers: { "content-type": "application/x-www-form-urlencoded", origin: `https://${HOST}` },
    });
    expect(form.status).toBeGreaterThanOrEqual(400);
    expect((await post(h, "send-code", { email: "nope" })).status).toBe(400);
    expect((await post(h, "verify-code", { email: "a@example.com", code: "12" })).status).toBe(400);
    expect((await fetchHost(h, HOST, "/__ap/gate/send-code")).status).toBe(405);
    expect(h.sent).toHaveLength(0);
  });

  it("signs a viewer out everywhere when viewerEpoch is bumped", async () => {
    const h = makeServeHarness();
    const { site } = await seedSite(h, { access: "gated" });
    const cookie = cookieOf(await signIn(h, "a@example.com"));
    expect((await fetchHost(h, HOST, "/", { headers: { cookie } })).status).toBe(200);
    await h.db.update(sites).set({ viewerEpoch: 2 }).where(eq(sites.id, site.id));
    expect(
      (await fetchHost(h, HOST, "/", { headers: { cookie, accept: "text/html" } })).status,
    ).toBe(401);
  });

  it("rejects a forged, expired or other-site cookie", async () => {
    const h = makeServeHarness();
    await seedSite(h, { access: "gated" });
    await seedSite(h, { access: "gated", subdomain: "other" });
    const real = cookieOf(await signIn(h, "a@example.com"));
    const forged = `${real.slice(0, -2)}xx`;
    expect((await fetchHost(h, HOST, "/", { headers: { cookie: forged } })).status).toBe(401);
    expect(
      (await fetchHost(h, "other.agenticpages.test", "/", { headers: { cookie: real } })).status,
    ).toBe(401);
    expect(
      (await fetchHost(h, HOST, "/", { headers: { cookie: `ap_viewer=${real.split("=")[1]}` } }))
        .status,
    ).toBe(401);
  });

  it("logs out by clearing the cookie", async () => {
    const h = makeServeHarness();
    await seedSite(h, { access: "gated" });
    const out = await post(h, "logout", {});
    expect(out.headers.get("set-cookie")).toMatch(/^__Host-ap_viewer=;.*Max-Age=0/);
  });

  it("does not turn on a gate for a public site", async () => {
    const h = makeServeHarness();
    await seedSite(h);
    expect((await post(h, "send-code", { email: "a@example.com" })).status).toBe(400);
    expect(h.sent).toHaveLength(0);
  });

  it("is unavailable, not open, when the signing key is missing", async () => {
    const h = makeServeHarness({ TOKEN_ENCRYPTION_KEY: undefined });
    await seedSite(h, { access: "gated" });
    const r = await fetchHost(h, HOST, "/", { headers: { accept: "text/html" } });
    expect(r.status).toBe(500);
    expect(r.text).not.toContain("hello");
  });
});

describe("private site", () => {
  it("lets listed emails and the owner in; sends no mail to anyone else, with the same reply", async () => {
    const h = makeServeHarness();
    await seedSite(h, {
      access: "private",
      shares: ["Friend@Example.com"],
      ownerEmail: "owner@example.com",
    });
    const stranger = await post(h, "send-code", { email: "stranger@example.com" });
    const friend = await post(h, "send-code", { email: "friend@example.com" });
    expect(stranger.status).toBe(200);
    expect(stranger.text).toBe(friend.text);
    expect(h.sent.map((m) => m.to)).toEqual(["friend@example.com"]);
    const ok = await post(h, "verify-code", { email: "friend@example.com", code: lastCode(h) });
    expect((await fetchHost(h, HOST, "/", { headers: { cookie: cookieOf(ok) } })).text).toContain(
      "hello",
    );
    const owner = await signIn(h, "owner@example.com");
    expect(owner.status).toBe(200);
  });

  it("refuses a stranger's code and shows 403 to a viewer removed from the list", async () => {
    const h = makeServeHarness();
    await seedSite(h, { access: "private", shares: ["friend@example.com"] });
    expect(
      (await post(h, "verify-code", { email: "stranger@example.com", code: "123456" })).status,
    ).toBe(400);

    const cookie = cookieOf(await signIn(h, "friend@example.com"));
    expect((await fetchHost(h, HOST, "/", { headers: { cookie } })).status).toBe(200);
    const { siteShares } = await import("../../db/schema");
    await h.db.delete(siteShares);
    const gone = await fetchHost(h, HOST, "/", { headers: { cookie, accept: "text/html" } });
    expect(gone.status).toBe(403);
    expect(gone.text).not.toContain("hello");
  });

  it("never lets a gated-only code open a private site for an unlisted email", async () => {
    const h = makeServeHarness();
    const { site } = await seedSite(h, { access: "gated" });
    await post(h, "send-code", { email: "x@example.com" });
    const code = lastCode(h);
    await h.db.update(sites).set({ accessLevel: "private" }).where(eq(sites.id, site.id));
    expect((await post(h, "verify-code", { email: "x@example.com", code })).status).toBe(400);
  });
});
