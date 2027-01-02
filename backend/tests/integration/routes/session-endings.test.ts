import { eq } from "drizzle-orm";
import { expect, it } from "vitest";

import { sites, workspaces } from "../../../db/schema";
import type { Harness } from "../../support/harness";
import { required } from "../../support/required";
import { team } from "../../support/team-fixture";

const EDITED = new Date("2026-12-01T10:00:00Z");
type PageState = { viewerEpoch: number; updatedAt: Date };

/** Give every page a past edit time, so any write that touches it shows. */
const setEditTime = (harness: Harness): Promise<unknown> =>
  harness.db.update(sites).set({ updatedAt: EDITED, viewerEpoch: 1 });

async function pageState(harness: Harness, id: string): Promise<PageState> {
  const [row] = await harness.db
    .select({ viewerEpoch: sites.viewerEpoch, updatedAt: sites.updatedAt })
    .from(sites)
    .where(eq(sites.id, id));
  return required(row);
}

const UNTOUCHED: PageState = { viewerEpoch: 1, updatedAt: EDITED };
const SESSIONS_ENDED: PageState = { viewerEpoch: 2, updatedAt: EDITED };

it("ends sessions on a drive's pages when a member is removed, without changing their edit time", async () => {
  const { h: harness, ws, owner, page } = await team();
  const { key } = owner;
  const created = await harness.post(`/api/workspaces/${ws.id}/folders`, {
    key,
    json: { name: "Sales", kind: "drive" },
  });
  const drive = created.field("folder");
  const inside = await page(key, { name: "Pitch", folderId: drive.id });
  const outside = await page(key, { name: "Notes" });
  const added = await harness.post(`/api/folders/${drive.id}/members`, {
    key,
    json: { email: "mia@acme.com", role: "viewer" },
  });
  await setEditTime(harness);

  const removed = await harness.delete(
    `/api/folders/${drive.id}/members/${added.field("member").id}`,
    { key },
  );

  expect(removed.status).toBe(200);
  expect(await pageState(harness, inside.id)).toEqual(SESSIONS_ENDED);
  expect(await pageState(harness, outside.id)).toEqual(UNTOUCHED);
});

it("ends sessions on a page when an invited person is removed, without changing its edit time", async () => {
  const { h: harness, owner, page } = await team();
  const { key } = owner;
  const shared = await page(key, { name: "Shared" });
  const other = await page(key, { name: "Other" });
  const added = await harness.post(`/api/sites/${shared.id}/shares`, {
    key,
    json: { email: "friend@example.com" },
  });
  await setEditTime(harness);

  const removed = await harness.delete(
    `/api/sites/${shared.id}/shares/${added.field("share").id}`,
    { key },
  );

  expect(removed.status).toBe(200);
  expect(await pageState(harness, shared.id)).toEqual(SESSIONS_ENDED);
  expect(await pageState(harness, other.id)).toEqual(UNTOUCHED);
});

it.each([{ clientAccess: false }, { domainSharing: false }])(
  "ends sessions on the workspace's pages when its access rules change to %o, without changing their edit time",
  async (json) => {
    const { h: harness, ws, owner, outsider, page } = await team();
    const inside = await page(owner.key);
    const elsewhere = await harness.post("/api/sites", { key: outsider.key, json: {} });
    await setEditTime(harness);

    const changed = await harness.patch(`/api/workspaces/${ws.id}`, { key: owner.key, json });

    expect(changed.status).toBe(200);
    expect(await pageState(harness, inside.id)).toEqual(SESSIONS_ENDED);
    expect(await pageState(harness, elsewhere.field("site").id)).toEqual(UNTOUCHED);
  },
);

it("ends sessions on the workspace's pages when its email domain is removed, without changing their edit time", async () => {
  const { h: harness, ws, owner, outsider, page } = await team();
  const inside = await page(owner.key);
  const elsewhere = await harness.post("/api/sites", { key: outsider.key, json: {} });
  await harness.db
    .update(workspaces)
    .set({ domain: "acme.com", domainVerifiedAt: new Date() })
    .where(eq(workspaces.id, ws.id));
  await setEditTime(harness);

  const removed = await harness.delete(`/api/workspaces/${ws.id}/domain`, { key: owner.key });

  expect(removed.status).toBe(200);
  expect(await pageState(harness, inside.id)).toEqual(SESSIONS_ENDED);
  expect(await pageState(harness, elsewhere.field("site").id)).toEqual(UNTOUCHED);
});
