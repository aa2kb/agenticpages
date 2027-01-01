import { eq } from "drizzle-orm";
import { expect, it } from "vitest";

import { sites, workspaceMembers, workspaces } from "../../../db/schema";
import type { TestUser } from "../../support/harness";
import type { Fields } from "../../support/read-response";
import type { Fetched, ServeHarness } from "../../support/testkit";
import { fetchHost } from "../../support/testkit";
import { createWorkspaceViewerFixture } from "../../support/workspace-viewer-fixture";

const app = "https://app.agenticpages.test";
const source = "table.source.agenticpages.test";
const frame = { "sec-fetch-dest": "iframe", "sec-fetch-mode": "navigate", referer: `${app}/` };
const top = { "sec-fetch-dest": "document", "sec-fetch-mode": "navigate" };

async function grantReader(
  harness: ServeHarness,
  visitor: TestUser,
  { ws, accessLevel }: { ws: Fields["workspace"]; accessLevel: "domain" | "workspace" },
): Promise<void> {
  if (accessLevel === "workspace") {
    await harness.db.insert(workspaceMembers).values({
      id: "test-member",
      workspaceId: ws.id,
      userId: visitor.user.id,
      email: visitor.user.email,
      status: "active",
      role: "member",
    });
  } else {
    await harness.db
      .update(workspaces)
      .set({ domain: "accepted.example", domainVerifiedAt: new Date(), domainSharing: true })
      .where(eq(workspaces.id, ws.id));
  }
}
it.each(["domain", "workspace"] as const)(
  "rechecks %s access on the viewer, source and nested assets after revocation",
  async (accessLevel) => {
    const { h: harness, site, view, ws } = await createWorkspaceViewerFixture("private");
    const visitor = await harness.user("viewer@accepted.example");
    await harness.db.update(sites).set({ accessLevel }).where(eq(sites.id, site.id));
    expect((await view()).field("access")).toBe("sign_in");
    expect((await view(visitor.key)).field("access")).toBe("forbidden");
    await grantReader(harness, visitor, { ws, accessLevel });
    const allowed = await view(visitor.key);
    expect(allowed.field("access")).toBe("allow");
    const url = new URL(allowed.field("frameUrl"));
    const grant = await fetchHost(harness, source, {
      path: url.pathname + url.search,
      headers: frame,
    });
    expect(grant.status).toBe(303);
    const cookie = grant.headers.get("set-cookie")!.split(";")[0]!;
    const readResource = (): Promise<Fetched> =>
      fetchHost(harness, source, { path: "/nested/", headers: { ...frame, cookie } });
    const image = (): Promise<Fetched> =>
      fetchHost(harness, source, {
        path: "/img/photo.png",
        headers: {
          "sec-fetch-dest": "image",
          "sec-fetch-mode": "no-cors",
          referer: `https://${source}/nested/`,
          cookie,
        },
      });
    expect((await readResource()).text).toContain("inner");
    expect((await image()).text).toBe("bytes");
    expect(
      (await fetchHost(harness, source, { path: "/nested/", headers: { ...top, cookie } })).status,
    ).toBe(404);
    if (accessLevel === "workspace") {
      await harness.db.delete(workspaceMembers).where(eq(workspaceMembers.id, "test-member"));
    } else {
      await harness.db
        .update(workspaces)
        .set({ domainSharing: false })
        .where(eq(workspaces.id, ws.id));
    }
    expect((await view(visitor.key)).field("access")).toBe("forbidden");
    expect((await readResource()).status).toBe(404);
    expect((await image()).status).toBe(404);
  },
);
