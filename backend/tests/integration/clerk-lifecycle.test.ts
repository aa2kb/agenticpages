import { afterEach, expect, it, vi } from "vitest";

import { sessions, apiKeys, workspaceMembers, workspaces } from "../../db/schema";
import { issueKey } from "../../lib/routes/keys";
import { createClerkSyncFixture, now, profile, missing } from "../support/clerk-fixture";

const anyDate: unknown = expect.any(Date);

const session = vi.hoisted(() => vi.fn());
vi.mock("@clerk/backend", () => ({ verifyToken: session }));
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});
async function checkRevocations(
  harness: ReturnType<typeof createClerkSyncFixture>,
  cli: { secret: string },
): Promise<void> {
  expect(
    (
      await harness.post("/mcp", {
        key: cli.secret,
        json: { jsonrpc: "2.0", id: 1, method: "ping" },
      })
    ).status,
  ).toBe(401);
  expect(await harness.read()).toMatchObject([
    { deletedAt: new Date(now + 1), legacyDeleted: true },
  ]);
  expect(await harness.db.select().from(apiKeys)).toMatchObject([
    { revokedAt: anyDate },
    { revokedAt: anyDate },
  ]);
  const rows = await harness.db.select().from(sessions);
  expect(rows).toHaveLength(1);
  expect(rows[0]!.expiresAt.getTime()).toBeLessThanOrEqual(Date.now());
}
it("returns 200, 401, 401 for both cookie and key across deletion and a delayed update", async () => {
  const harness = createClerkSyncFixture();
  const { user, key } = await harness.user();
  const id = user.clerkId;
  const cli = await issueKey(harness.db, user.id, { name: "CLI", kind: "device" });
  session.mockResolvedValue({ sub: id });
  vi.stubGlobal("fetch", async () => Response.json(profile(id)));
  const login = await harness.exchange();
  expect(login.status).toBe(200);
  const cookie = login.headers.get("set-cookie")!.split(";")[0]!;
  const readResource = (): Promise<number[]> =>
    Promise.all(
      [{ headers: { cookie } }, { key }].map(
        async (opts) => (await harness.get("/api/me", opts)).status,
      ),
    );
  expect(await readResource()).toEqual([200, 200]);
  const teams = await harness.db.select().from(workspaces);
  const members = await harness.db.select().from(workspaceMembers);
  expect(await harness.send("user.deleted", { id }, { at: now - 1 })).toBe(200);
  expect(await readResource()).toEqual([200, 200]);
  expect(await harness.send("user.deleted", { id }, { at: now + 1 })).toBe(200);
  expect(await readResource()).toEqual([401, 401]);
  await expect(
    issueKey(harness.db, user.id, { name: "In-flight approval", kind: "device" }),
  ).rejects.toMatchObject({
    status: 401,
  });
  expect(await harness.send("user.deleted", { id }, { at: now + 2 })).toBe(200);
  expect(await harness.send("user.updated", profile(id, now - 2))).toBe(200);
  expect(await harness.send("user.created", profile(id, now + 3))).toBe(200);
  expect((await harness.exchange()).status).toBe(401);
  expect(await readResource()).toEqual([401, 401]);
  await checkRevocations(harness, cli);
  expect(await harness.db.select().from(workspaces)).toEqual(teams);
  expect(await harness.db.select().from(workspaceMembers)).toEqual(members);
  const fresh = await harness.user(user.email.toUpperCase());
  expect(fresh.user.id).not.toEqual(user.id);
  expect(fresh.user.currentWorkspaceId).not.toBe(user.currentWorkspaceId);
});

it("reads unknown profiles first, stores the authoritative primary email and ignores duplicates and stale updates", async () => {
  const harness = createClerkSyncFixture();
  const id = "user_new";
  const lookup = vi
    .fn()
    .mockResolvedValueOnce(missing())
    .mockResolvedValueOnce(Response.json(profile(id)));
  vi.stubGlobal("fetch", lookup);
  expect(await harness.send("user.created", { id: "absent" })).toBe(200);
  expect(await harness.read()).toEqual([]);
  expect(await harness.send("user.created", { id })).toBe(200);
  expect(await harness.read()).toMatchObject([
    { clerkId: id, email: "person1@example.com", firstName: "One" },
  ]);
  const updated = {
    ...profile(id, now + 10),
    first_name: "New",
    locked: true,
    image_url: "https://example.test/avatar",
  };
  expect(await harness.send("user.updated", updated)).toBe(200);
  expect(await harness.send("user.updated", { ...updated, first_name: "Repeated" })).toBe(200);
  expect(await harness.send("user.updated", profile(id))).toBe(200);
  expect(await harness.read()).toMatchObject([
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
  const harness = createClerkSyncFixture();
  const { user, key } = await harness.user();
  const id = user.clerkId;
  vi.stubGlobal("fetch", async () => Response.json(profile(id)));
  expect(await harness.send("user.updated", { ...profile(id), locked: true })).toBe(200);
  expect((await harness.get("/api/me", { key })).status).toBe(200);
  expect(await harness.send("user.updated", { ...profile(id, now + 1), banned: true })).toBe(200);
  expect((await harness.get("/api/me", { key })).status).toBe(401);
  expect(await harness.read()).toMatchObject([{ banned: true, deletedAt: null }]);
  expect(await harness.send("user.updated", profile(id, now + 2))).toBe(200);
  expect(await harness.read()).toMatchObject([{ banned: false }]);
  expect((await harness.get("/api/me", { key })).status).toBe(401);
});
