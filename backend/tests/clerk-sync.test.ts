import { randomBytes, createHmac } from "node:crypto";

import { eq } from "drizzle-orm";
import { afterEach, describe, expect, it, vi } from "vitest";

import { users, sessions, apiKeys, workspaceMembers, workspaces } from "../db/schema";
import { issueKey } from "../lib/routes/keys";
import { catchUp } from "../lib/services/clerk-sync";
import { makeHarness } from "./support/helpers";

const session = vi.hoisted(() => vi.fn());
vi.mock("@clerk/backend", () => ({ verifyToken: session }));
const key = randomBytes(32);
const instance = "ins_synthetic";
const path = "/api/webhooks/clerk";
const now = Date.now();
const missing = () => Response.json({ errors: [{ code: "resource_not_found" }] }, { status: 404 });
const profile = (id: string, at = now) => ({
  id,
  primary_email_address_id: "main",
  email_addresses: [{ id: "main", email_address: "person1@example.com" }],
  first_name: "One",
  last_name: "Example",
  image_url: null,
  updated_at: at,
  locked: false,
  banned: false,
});

function setup() {
  const h = makeHarness({
    CLERK_INSTANCE_ID: instance,
    CLERK_SECRET_KEY: "fixture",
    CLERK_WEBHOOK_SIGNING_SECRET: `whsec_${key.toString("base64")}`,
  });
  const send = async (
    type: string,
    data: object,
    at = now,
    options: { stale?: boolean; changed?: boolean; instance?: string } = {},
  ) => {
    const body = JSON.stringify({
      object: "event",
      instance_id: options.instance ?? instance,
      timestamp: at,
      type,
      data,
    });
    const ts = String(Math.floor(Date.now() / 1000) - (options.stale ? 360 : 0));
    const mac = createHmac("sha256", key).update(`msg_fixture.${ts}.${body}`).digest("base64");
    const headers = {
      "svix-id": "msg_fixture",
      "svix-timestamp": ts,
      "svix-signature": `v1,${mac}`,
      "content-type": "application/json",
    };
    const response = await h.call("POST", path, {
      headers,
      body: body + (options.changed ? " " : ""),
    });
    if (response.status === 200) {
      expect(response.headers.get("x-clerk-sync")).toBe(
        "id" in data && data.id === "absent" ? "absent" : null,
      );
    }
    return response.status;
  };
  const read = () => h.db.select().from(users);
  const exchange = () =>
    h.call("POST", "/api/session/exchange", { json: { token: "verified-test-session" } });
  return { ...h, send, read, exchange };
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe("Clerk signed account lifecycle", () => {
  it("returns 200, 401, 401 for both cookie and key across deletion and a delayed update", async () => {
    const h = setup();
    const { user, key } = await h.user();
    const id = user.clerkId;
    const cli = await issueKey(h.db, user.id, "CLI", "device");
    session.mockResolvedValue({ sub: id });
    vi.stubGlobal("fetch", async () => Response.json(profile(id)));
    const login = await h.exchange();
    expect(login.status).toBe(200);
    const cookie = login.headers.get("set-cookie")!.split(";")[0]!;
    const read = () =>
      Promise.all(
        [{ headers: { cookie } }, { key }].map(
          async (opts) => (await h.call("GET", "/api/me", opts)).status,
        ),
      );
    expect(await read()).toEqual([200, 200]);
    const teams = await h.db.select().from(workspaces);
    const members = await h.db.select().from(workspaceMembers);
    expect(await h.send("user.deleted", { id }, now - 1)).toBe(200);
    expect(await read()).toEqual([200, 200]);
    expect(await h.send("user.deleted", { id }, now + 1)).toBe(200);
    expect(await read()).toEqual([401, 401]);
    await expect(issueKey(h.db, user.id, "In-flight approval", "device")).rejects.toMatchObject({
      status: 401,
    });
    expect(await h.send("user.deleted", { id }, now + 2)).toBe(200);
    expect(await h.send("user.updated", profile(id, now - 2))).toBe(200);
    expect(await h.send("user.created", profile(id, now + 3))).toBe(200);
    expect((await h.exchange()).status).toBe(401);
    expect(await read()).toEqual([401, 401]);
    expect(
      (
        await h.call("POST", "/mcp", {
          key: cli.secret,
          json: { jsonrpc: "2.0", id: 1, method: "ping" },
        })
      ).status,
    ).toBe(401);
    expect(await h.read()).toMatchObject([{ deletedAt: new Date(now + 1), legacyDeleted: true }]);
    expect(await h.db.select().from(apiKeys)).toMatchObject([
      { revokedAt: expect.any(Date) },
      { revokedAt: expect.any(Date) },
    ]);
    const rows = await h.db.select().from(sessions);
    expect(rows).toHaveLength(1);
    expect(rows[0]!.expiresAt.getTime()).toBeLessThanOrEqual(Date.now());
    expect(await h.db.select().from(workspaces)).toEqual(teams);
    expect(await h.db.select().from(workspaceMembers)).toEqual(members);
    const fresh = await h.user(user.email.toUpperCase());
    expect(fresh.user.id).not.toEqual(user.id);
    expect(fresh.user.currentWorkspaceId).not.toBe(user.currentWorkspaceId);
  });

  it("reads unknown profiles first, stores the authoritative primary email and ignores duplicates and stale updates", async () => {
    const h = setup();
    const id = "user_new";
    const lookup = vi
      .fn()
      .mockResolvedValueOnce(missing())
      .mockResolvedValueOnce(Response.json(profile(id)));
    vi.stubGlobal("fetch", lookup);
    expect(await h.send("user.created", { id: "absent" })).toBe(200);
    expect(await h.read()).toEqual([]);
    expect(await h.send("user.created", { id })).toBe(200);
    expect(await h.read()).toMatchObject([
      { clerkId: id, email: "person1@example.com", firstName: "One" },
    ]);
    const updated = {
      ...profile(id, now + 10),
      first_name: "New",
      locked: true,
      image_url: "https://example.test/avatar",
    };
    expect(await h.send("user.updated", updated)).toBe(200);
    expect(await h.send("user.updated", { ...updated, first_name: "Repeated" })).toBe(200);
    expect(await h.send("user.updated", profile(id))).toBe(200);
    expect(await h.read()).toMatchObject([
      {
        firstName: "New",
        locked: true,
        profileImageUrl: updated.image_url,
        clerkUpdatedAt: new Date(now + 10),
      },
    ]);
    expect(lookup).toHaveBeenCalledTimes(2);
  });

  it("stores a lock without denying access and a ban permanently revokes the previous credentials", async () => {
    const h = setup();
    const { user, key } = await h.user();
    const id = user.clerkId;
    vi.stubGlobal("fetch", async () => Response.json(profile(id)));
    expect(await h.send("user.updated", { ...profile(id), locked: true })).toBe(200);
    expect((await h.call("GET", "/api/me", { key })).status).toBe(200);
    expect(await h.send("user.updated", { ...profile(id, now + 1), banned: true })).toBe(200);
    expect((await h.call("GET", "/api/me", { key })).status).toBe(401);
    expect(await h.read()).toMatchObject([{ banned: true, deletedAt: null }]);
    expect(await h.send("user.updated", profile(id, now + 2))).toBe(200);
    expect(await h.read()).toMatchObject([{ banned: false }]);
    expect((await h.call("GET", "/api/me", { key })).status).toBe(401);
  });

  it("rejects unsigned, altered, expired, oversized and wrong-instance deliveries and fails closed without a secret", async () => {
    const h = setup();
    const data = profile("unknown");
    const lookup = vi.fn();
    vi.stubGlobal("fetch", lookup);
    expect((await h.call("POST", path, { json: {} })).status).toBe(400);
    for (const options of [{ changed: true }, { stale: true }, { instance: "ins_other" }]) {
      expect(await h.send("user.updated", data, now, options)).toBe(400);
    }
    expect(await h.send("user.created", { ...data, payload: "a".repeat(262_144) })).toBe(413);
    delete h.env.CLERK_WEBHOOK_SIGNING_SECRET;
    expect(await h.send("user.created", data)).toBe(503);
    expect(lookup).not.toHaveBeenCalled();
    expect(await h.read()).toEqual([]);
  });

  it("ignores unrelated cookies and keys before signature verification", async () => {
    const h = setup();
    const { key } = await h.user();
    const lookup = vi.fn();
    vi.stubGlobal("fetch", lookup);
    const response = await h.call("POST", path, {
      key,
      json: {},
      headers: { "idempotency-key": "delivery" },
    });
    expect(response.status).toBe(400);
    expect(lookup).not.toHaveBeenCalled();
    expect(await h.db.select().from(apiKeys)).toMatchObject([{ lastUsedAt: null }]);
    const wrongHost = await h.call("POST", path, { host: "agenticpages.test", json: {} });
    expect(wrongHost.data.error.code).toBe("invalid_destination");
  });

  it("refuses redirects without sending the provider key to another destination", async () => {
    const h = setup();
    const lookup = vi.fn().mockResolvedValue(Response.redirect("https://example.test/other", 307));
    vi.stubGlobal("fetch", lookup);
    expect(await h.send("user.created", { id: "absent" })).toBe(503);
    expect(lookup).toHaveBeenCalledExactlyOnceWith(
      "https://api.clerk.com/v1/users/absent",
      expect.objectContaining({ redirect: "manual" }),
    );
    expect(await h.read()).toEqual([]);
  });

  it("returns 5xx for an unavailable provider or failed write, without acknowledging partial state", async () => {
    const h = setup();
    vi.stubGlobal("fetch", async () => new Response(null, { status: 429 }));
    expect(await h.send("user.created", { id: "unknown" })).toBe(503);
    const a = await h.user();
    const b = await h.user();
    expect(await h.send("user.updated", profile(b.user.clerkId))).toBe(503);
    expect((await h.read()).map((u) => u.email).sort()).toEqual([a.user.email, b.user.email]);
  });

  it("does not clear a deletion recorded by the old Worker", async () => {
    const h = setup();
    const { user } = await h.user();
    await h.db.update(users).set({ legacyDeleted: true }).where(eq(users.id, user.id));
    await h.db
      .update(users)
      .set({ legacyDeleted: false, deletedAt: null })
      .where(eq(users.id, user.id));
    expect(await h.read()).toMatchObject([{ deletedAt: expect.any(Date), legacyDeleted: true }]);
  });
});

describe("daily Clerk catch-up", () => {
  const list = (profiles: object[], total = profiles.length) =>
    vi.fn(async (url: string) => {
      if (url.endsWith("/instance")) return Response.json({ id: instance });
      if (url.endsWith("/count")) return Response.json({ total_count: total });
      if (url.includes("users?")) return Response.json(profiles);
      const found = profiles.find((p) => "id" in p && url.endsWith(`/users/${p.id}`));
      if (found) return Response.json(found);
      return missing();
    });
  it("fills existing and missed profiles and confirms individual absences", async () => {
    const h = setup();
    const a = await h.user();
    const b = await h.user();
    const fresh = {
      ...profile("fresh"),
      email_addresses: [{ id: "main", email_address: "new@example.test" }],
    };
    vi.stubGlobal("fetch", list([profile(a.user.clerkId), fresh]));
    expect(await catchUp(h.db, h.env)).toBe("complete");
    const all = await h.read();
    expect(all).toHaveLength(3);
    expect(all.find((u) => u.clerkId === a.user.clerkId)?.clerkUpdatedAt).toEqual(new Date(now));
    expect(all.find((u) => u.clerkId === b.user.clerkId)?.deletedAt).toBeTruthy();
    expect((await h.call("GET", "/api/me", { key: b.key })).status).toBe(401);
  });
  it("returns 200, 401, 401 for a session and key after a missed deletion and delayed update", async () => {
    const h = setup();
    const { user, key } = await h.user();
    const id = user.clerkId;
    session.mockResolvedValue({ sub: id });
    vi.stubGlobal("fetch", async () => Response.json(profile(id)));
    const login = await h.exchange();
    const cookie = login.headers.get("set-cookie")!.split(";")[0]!;
    const access = () =>
      Promise.all(
        [{ headers: { cookie } }, { key }].map(
          async (opt) => (await h.call("GET", "/api/me", opt)).status,
        ),
      );
    expect(await access()).toEqual([200, 200]);
    vi.stubGlobal("fetch", list([]));
    expect(await catchUp(h.db, h.env)).toBe("complete");
    expect(await access()).toEqual([401, 401]);
    expect(await h.send("user.updated", profile(id, now + 10_000))).toBe(200);
    expect(await access()).toEqual([401, 401]);
    expect((await h.read())[0]?.deletedAt).toBeInstanceOf(Date);
    expect((await h.db.select().from(sessions))[0]?.expiresAt.getTime()).toBeLessThanOrEqual(
      Date.now(),
    );
    expect((await h.db.select().from(apiKeys))[0]?.revokedAt).toBeInstanceOf(Date);
  });

  it("does not write after a partial list, timeout, non-specific 404 or mass deletion", async () => {
    const h = setup();
    await h.user();
    await h.user();
    for (const failed of [
      list([], 1),
      vi.fn().mockRejectedValue(new Error("timeout")),
      list([]).mockResolvedValue(new Response(null, { status: 429 })),
      list([])
        .mockResolvedValueOnce(Response.json({ id: instance }))
        .mockResolvedValueOnce(Response.json({ total_count: 0 }))
        .mockResolvedValueOnce(new Response(null, { status: 404 })),
    ]) {
      vi.stubGlobal("fetch", failed);
      await expect(catchUp(h.db, h.env)).rejects.toThrow();
    }
    vi.stubGlobal("fetch", list([]));
    expect(await catchUp(h.db, h.env)).toBe("stopped");
    expect(await h.read()).toMatchObject([{ deletedAt: null }, { deletedAt: null }]);
    expect(await h.db.select().from(apiKeys)).toMatchObject([
      { revokedAt: null },
      { revokedAt: null },
    ]);
  });
});
