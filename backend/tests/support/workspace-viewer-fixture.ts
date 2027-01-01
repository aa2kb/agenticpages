import { eq } from "drizzle-orm";
import { expect } from "vitest";

import type { Site } from "../../db/schema";
import { sites, workspaces } from "../../db/schema";
import type { TestResponse } from "./harness";
import { viewerProofIn } from "./harness";
import type { Fields } from "./read-response";
import type { ServeHarness } from "./testkit";
import { fetchHost, makeServeHarness, seedSite } from "./testkit";

const host = "sprinklr.agenticpages.test";
const top = { "sec-fetch-dest": "document", "sec-fetch-mode": "navigate" };

/** Build isolated test data and scoped requests for workspace viewer. */
export async function createWorkspaceViewerFixture(
  access: "public" | "gated" | "private" = "public",
): Promise<{
  h: ServeHarness;
  site: Site;
  key: string;
  ws: Fields["workspace"];
  view: (token?: string) => Promise<TestResponse>;
}> {
  const harness = makeServeHarness({ WORKSPACE_VIEWER: "1" });
  const { site, owner } = await seedSite(harness, {
    subdomain: "table",
    access,
    files: {
      "index.html": "<p>File contents</p>",
      "img/photo.png": "bytes",
      "nested/index.html": "inner",
    },
  });
  const { key } = await harness.user(owner.email);
  const ws = (
    await harness.patch("/api/workspaces/current", {
      key,
      json: { workspaceSubdomain: "sprinklr", confirmSubdomain: "sprinklr" },
    })
  ).field("workspace");
  await harness.db
    .update(sites)
    .set({ workspaceId: ws.id, siteSubdomain: "table" })
    .where(eq(sites.id, site.id));
  await harness.db
    .insert(workspaces)
    .values({ id: "other", ownerId: owner.id, name: "Other", workspaceSubdomain: "another" });
  const shell = await fetchHost(harness, host, { path: "/table/nested/?slide=2", headers: top });
  expect(shell.status).toBe(200);
  expect(shell.text).toContain("/viewer/table");
  expect(shell.text).toContain('const prefix="/table"');
  expect(shell.text).not.toContain("File contents");

  const view = (token?: string): Promise<TestResponse> =>
    harness.get("/api/view/table?track=false&path=/nested/%3Fslide%3D2%23chart", {
      key: token,
      headers: { "X-AP-Viewer-Proof": viewerProofIn(shell.text) },
    });
  return { h: harness, site, key, ws, view };
}
