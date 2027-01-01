/**
 * Team workspaces end to end: workspaces and invitations, folders and drives, the Pages directory,
 * archive, comments, the viewer with reader sign-in, and the admin insights (docs/features/team-workspaces.md).
 */
import { expect } from "vitest";

import type { TestUser, Harness } from "./harness";
import { makeHarness } from "./harness";
import type { Fields } from "./read-response";

/** Build isolated test data and scoped requests for team. */
export async function team(): Promise<{
  h: Harness;
  ws: Fields["workspace"];
  owner: TestUser;
  mia: TestUser;
  lee: TestUser;
  outsider: TestUser;
  page: (key: string, json?: object) => Promise<Fields["site"]>;
}> {
  const harness = makeHarness();
  const owner = await harness.user("owner@acme.com");
  const ws = (
    await harness.post("/api/workspaces", { key: owner.key, json: { name: "Acme" } })
  ).field("workspace");
  const inv = await harness.post(`/api/workspaces/${ws.id}/members`, {
    key: owner.key,
    json: { emails: ["mia@acme.com", "lee@acme.com"] },
  });
  expect(inv.status).toBe(201);
  const mia = await harness.user("mia@acme.com");
  const lee = await harness.user("lee@acme.com");
  const outsider = await harness.user("sam@other.com");
  const page = async (key: string, json: object = {}): Promise<Fields["site"]> => {
    const res = await harness.post("/api/sites", { key, json: { workspaceId: ws.id, ...json } });
    expect(res.status).toBe(201);
    return res.field("site");
  };
  return { h: harness, ws, owner, mia, lee, outsider, page };
}
