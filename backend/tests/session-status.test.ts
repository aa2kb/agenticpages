import { describe, expect, it } from "vitest";

import { sessions } from "../db/schema";
import { sha256Hex } from "../lib/helpers/hash";
import { makeHarness } from "./support/harness";
import type { Harness } from "./support/harness";

const LANDING = "https://agenticpages.test";
const PATH = "/api/session/status";

/** A console session cookie for a fresh user, stored the way /api/session/exchange stores it. */
async function sessionCookie(h: Harness, expiresInMs = 86_400_000) {
  const { user } = await h.user();
  const value = `test-session-${Math.random().toString(36).slice(2)}`;
  await h.db.insert(sessions).values({
    id: await sha256Hex(value),
    userId: user.id,
    expiresAt: new Date(Date.now() + expiresInMs),
  });
  return `__Host-ap_session=${value}`;
}

describe("GET /api/session/status", () => {
  it("says signed in only for a valid console session on the app host", async () => {
    const h = makeHarness();
    const cookie = await sessionCookie(h);
    const r = await h.call("GET", PATH, { headers: { cookie, origin: LANDING } });
    expect(r.status).toBe(200);
    expect(r.data).toEqual({ signedIn: true });
    expect(r.headers.get("cache-control")).toBe("no-store");
    expect(r.headers.get("set-cookie")).toBeNull();
  });

  it("says signed out without a cookie, with an unknown or expired one, and on other hosts", async () => {
    const h = makeHarness();
    expect((await h.call("GET", PATH, { headers: { origin: LANDING } })).data).toEqual({
      signedIn: false,
    });
    expect(
      (await h.call("GET", PATH, { headers: { cookie: "__Host-ap_session=nope" } })).data,
    ).toEqual({ signedIn: false });
    const expired = await sessionCookie(h, -1000);
    expect((await h.call("GET", PATH, { headers: { cookie: expired } })).data).toEqual({
      signedIn: false,
    });
    const cookie = await sessionCookie(h);
    expect(
      (await h.call("GET", PATH, { headers: { cookie }, host: "agenticpages.test" })).data,
    ).toEqual({ signedIn: false });
  });

  it("an API key is not a console session", async () => {
    const h = makeHarness();
    const { key } = await h.user();
    expect((await h.call("GET", PATH, { key })).data).toEqual({ signedIn: false });
  });

  it("lets only the exact landing origin read it with credentials", async () => {
    const h = makeHarness();
    const cookie = await sessionCookie(h);
    const ok = await h.call("GET", PATH, { headers: { cookie, origin: LANDING } });
    expect(ok.headers.get("access-control-allow-origin")).toBe(LANDING);
    expect(ok.headers.get("access-control-allow-credentials")).toBe("true");
    expect(ok.headers.get("vary")).toContain("Origin");
    for (const origin of [
      "https://evil.example",
      "https://mysite.agenticpages.test",
      "https://app.agenticpages.test",
      "http://agenticpages.test",
      "null",
    ]) {
      const r = await h.call("GET", PATH, { headers: { cookie, origin } });
      expect(r.headers.get("access-control-allow-origin"), origin).toBeNull();
    }
  });

  it("is read-only: other methods are refused and other API paths keep the any-origin, no-credentials CORS", async () => {
    const h = makeHarness();
    expect((await h.call("POST", PATH, { headers: { origin: LANDING } })).status).toBe(405);
    const other = await h.call("GET", "/api/health", { headers: { origin: LANDING } });
    expect(other.headers.get("access-control-allow-origin")).toBe("*");
    expect(other.headers.get("access-control-allow-credentials")).toBeNull();
  });
});
