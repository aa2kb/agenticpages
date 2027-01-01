import { eq } from "drizzle-orm";
import { afterEach, expect, it, vi } from "vitest";

import type { Workspace, WorkspaceMember } from "../../db/schema";
import { apiKeys, sessions, users, workspaces, workspaceMembers } from "../../db/schema";
import { sha256Hex } from "../../lib/helpers/hash";
import { issueKey } from "../../lib/routes/keys";
import { applyEvent } from "../../lib/services/clerk-sync";
import { makeHarness } from "../support/harness";

const anyDate: unknown = expect.any(Date);

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

async function disable(
  harness: ReturnType<typeof makeHarness>,
  id: string,
  status: string,
): Promise<"deleted" | "ignored" | "absent" | "applied"> {
  const at = Date.now();
  harness.env.CLERK_SECRET_KEY = "fixture";
  if (status === "deleted") {
    return applyEvent(harness.db, harness.env, {
      type: "user.deleted",
      data: { id },
      timestamp: at,
    });
  }
  const data = {
    id,
    primary_email_address_id: "main",
    email_addresses: [{ id: "main", email_address: "person1@example.com" }],
    first_name: "One",
    last_name: "Example",
    image_url: null,
    updated_at: at,
    locked: false,
    banned: true,
  };
  return applyEvent(harness.db, harness.env, { type: "user.updated", data, timestamp: at });
}

const mcp = { jsonrpc: "2.0", method: "ping", id: 1 };

it.each(["deleted", "banned"])(
  "stops personal, app, CLI, MCP and session access after a Clerk account is %s",
  async (status) => {
    const harness = makeHarness({ CLERK_SECRET_KEY: "fixture" });
    const { user, key } = await harness.user();
    const other = await harness.user();
    const cli = await issueKey(harness.db, user.id, { name: "CLI", kind: "device" });
    const app = await issueKey(harness.db, user.id, { name: "App", kind: "app" });
    const headers = { cookie: "__Host-ap_session=local" };
    await harness.db.insert(sessions).values({
      id: await sha256Hex("local"),
      userId: user.id,
      expiresAt: new Date(Date.now() + 600_000),
    });
    const teams = async (): Promise<Workspace[]> =>
      harness.db.select().from(workspaces).orderBy(workspaces.id);
    const members = async (): Promise<WorkspaceMember[]> =>
      harness.db.select().from(workspaceMembers).orderBy(workspaceMembers.id);
    const before = [await teams(), await members()];
    expect(before[0]?.length).toBeGreaterThan(0);
    const lookup = vi.fn().mockRejectedValue(new Error("provider offline"));
    vi.stubGlobal("fetch", lookup);
    expect((await harness.call("GET", "/api/me", { key: "ap_wrong" })).status).toBe(401);
    expect((await harness.call("GET", "/api/me", { key })).status).toBe(200);
    expect((await harness.call("GET", "/api/me", { headers })).status).toBe(200);
    expect((await harness.call("POST", "/mcp", { key: cli.secret, json: mcp })).status).toBe(200);
    await disable(harness, user.clerkId, status);
    expect((await harness.call("POST", "/mcp", { key: cli.secret, json: mcp })).status).toBe(401);
    for (const token of [key, cli.secret, app.secret]) {
      expect((await harness.call("GET", "/api/me", { key: token })).status).toBe(401);
    }
    expect((await harness.call("GET", "/api/me", { headers: { "x-api-key": key } })).status).toBe(
      401,
    );
    expect((await harness.call("GET", "/api/me", { headers })).status).toBe(401);
    expect((await harness.call("GET", "/api/me", { key: other.key })).status).toBe(200);
    expect(lookup).not.toHaveBeenCalled();
    const keys = await harness.db.select().from(apiKeys).where(eq(apiKeys.userId, user.id));
    expect(keys).toHaveLength(3);
    expect(keys.every((k) => k.revokedAt)).toBe(true);
    expect(await harness.db.select().from(sessions)).toHaveLength(1);
    expect(await harness.db.select().from(users).where(eq(users.id, user.id))).toMatchObject([
      { deletedAt: status === "deleted" ? anyDate : null, banned: status === "banned" },
    ]);
    expect([await teams(), await members()]).toEqual(before);
  },
);
it("checks an outstanding authorization code before issuing a new key", async () => {
  const harness = makeHarness();
  const admin = await harness.user("admin@example.com");
  const data = await harness.call("POST", "/api/apps", {
    key: admin.key,
    json: { name: "Tool", callbackUrl: "https://tool.example/cb" },
  });
  const { key, user } = await harness.user();
  const appId = data.field("app").appId;
  const auth = await harness.call("POST", "/api/connect/authorize", { key, json: { appId } });
  expect(auth.status).toBe(200);
  await disable(harness, user.clerkId, "deleted");
  const result = await harness.call("POST", "/api/connect/exchange", {
    json: { appId, appSecret: data.field("appSecret"), code: auth.field("code") },
  });
  expect(result.field("error").code).toBe("invalid_code");
  expect(result.data).not.toHaveProperty("apiKey");
  expect(await harness.db.select().from(apiKeys)).toHaveLength(2);
});

it("denies an already approved device before handing out its key", async () => {
  const harness = makeHarness();
  const { key, user } = await harness.user();
  const data = await harness.call("POST", "/api/connect/device", { json: { clientName: "CLI" } });
  expect(
    (
      await harness.call("POST", "/api/connect/device/approve", {
        key,
        json: { userCode: data.field("userCode") },
      })
    ).status,
  ).toBe(200);
  await disable(harness, user.clerkId, "banned");
  const result = await harness.call("POST", "/api/connect/device/poll", {
    json: { deviceCode: data.field("deviceCode") },
  });
  expect(result.data).toEqual({ status: "denied" });
  expect((await harness.call("GET", "/api/me", { key })).status).toBe(401);
});

it("checks the local account on each read even when an unrevoked key remains", async () => {
  const harness = makeHarness({ CLERK_SECRET_KEY: "fixture" });
  const { key, user } = await harness.user();
  const lookup = vi.fn().mockRejectedValue(new Error("provider offline"));
  vi.stubGlobal("fetch", lookup);
  harness.env.AP_READ_ONLY = "1";
  expect((await harness.call("GET", "/api/me", { key })).status).toBe(200);
  await harness.db.update(users).set({ banned: true }).where(eq(users.id, user.id));
  expect((await harness.call("GET", "/api/me", { key })).status).toBe(401);
  expect(await harness.db.select().from(apiKeys)).toMatchObject([
    { revokedAt: null, lastUsedAt: null },
  ]);
  expect(lookup).not.toHaveBeenCalled();
});
