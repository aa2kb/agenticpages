/** A new page follows the same workspace policy as a change of an existing page's audience. */
import { expect, it } from "vitest";

import { sites, workspaces } from "../../../db/schema";
import { team } from "../../support/team-fixture";

it("refuses an audience that the workspace has turned off, before anything is stored", async () => {
  const { h: harness, ws, owner, mia, page } = await team();
  const existing = new Map([
    [owner, await page(owner.key, { name: "Owner page" })],
    [mia, await page(mia.key, { name: "Member page" })],
  ]);
  await harness.db.update(workspaces).set({ clientAccess: false });
  const before = (await harness.db.select().from(sites)).length;
  for (const [{ key }, site] of existing) {
    for (const accessLevel of ["public", "gated", "domain"]) {
      const created = await harness.post("/api/sites", {
        key,
        json: { name: "New page", workspaceId: ws.id, accessLevel },
      });
      const changed = await harness.patch(`/api/sites/${site.id}/access`, {
        key,
        json: { accessLevel },
      });
      expect(created.status).toBe(accessLevel === "domain" ? 400 : 403);
      const { code, message } = changed.field("error");
      expect([created.status, created.field("error")]).toEqual([
        changed.status,
        expect.objectContaining({ code, message }),
      ]);
    }
  }
  expect(await harness.db.select().from(sites)).toHaveLength(before);
  await page(mia.key, { name: "Team page", accessLevel: "workspace" });
});

it("refuses the same audiences when an agent publishes", async () => {
  const { h: harness, ws, mia } = await team();
  await harness.db.update(workspaces).set({ clientAccess: false });
  const answer = await harness.post("/mcp", {
    key: mia.key,
    headers: { accept: "application/json, text/event-stream" },
    json: {
      jsonrpc: "2.0",
      id: 1,
      method: "tools/call",
      params: {
        name: "create_site",
        arguments: { name: "Agent page", workspaceId: ws.id, accessLevel: "public" },
      },
    },
  });
  expect(JSON.stringify(answer.data)).toContain("Client access is off");
  expect(await harness.db.select().from(sites)).toEqual([]);
});
