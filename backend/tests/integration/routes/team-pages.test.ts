import { expect, it, vi } from "vitest";

import type { TestResponse, TestUser, Harness } from "../../support/harness";
import type { Fields } from "../../support/read-response";
import { required } from "../../support/required";
import { team } from "../../support/team-fixture";

type CheckMetricsOptions = {
  harness: Harness;
  owner: TestUser;
  mia: TestUser;
  outsider: TestUser;
  ws: Fields["workspace"];
  base: string;
  hidden: Fields["site"];
  shared: Fields["site"];
};
async function checkMetrics({
  harness,
  owner,
  mia,
  outsider,
  ws,
  base,
  hidden,
  shared,
}: CheckMetricsOptions): Promise<void> {
  const metric = (
    key: string,
    name: string,
    ids = [hidden.id, shared.id, shared.id],
  ): Promise<TestResponse> => harness.get(`${base}/metrics/${name}?ids=${ids.join(",")}`, { key });
  expect((await metric(outsider.key, "guests")).status).toBe(404);
  expect((await metric(mia.key, "guests")).field("items")).toEqual([
    { id: shared.id, guestCount: 0 },
  ]);
  expect((await metric(mia.key, "owners")).field("items")).toMatchObject([
    { id: shared.id, owner: { email: "owner@acme.com" } },
  ]);
  for (const name of ["visits", "comments", "clicks", "clicked-views", "daily"]) {
    expect((await metric(mia.key, name)).field("items")).toEqual([]);
  }
  const ids = [shared.id, ...Array.from({ length: 99 }, (_, n) => `st_${n}`)];
  expect((await metric(owner.key, "comments", ids)).field("items")).toEqual([
    { id: shared.id, comments: 0 },
  ]);
  expect((await metric(owner.key, "guests", [...ids, hidden.id])).status).toBe(400);
  expect((await metric(owner.key, "guests", ["", "x"])).status).toBe(400);
  expect((await metric(owner.key, "everything")).status).toBe(400);
  await harness.patch(`/api/workspaces/${ws.id}`, {
    key: owner.key,
    json: { analyticsEnabled: false },
  });
  expect((await metric(owner.key, "daily", [shared.id])).data).toEqual({
    source: "off",
    items: [{ id: shared.id, daily: null }],
  });
}
it("paginates visible rows first and scopes each independent metric", async () => {
  const { h: harness, ws, owner, mia, outsider, page } = await team();
  const hidden = await page(owner.key);
  const shared = await page(owner.key, { accessLevel: "workspace" });
  const base = `/api/workspaces/${ws.id}/pages`;
  const rows = (key: string, query = ""): Promise<TestResponse> =>
    harness.get(`${base}/rows?view=sites${query}`, { key });
  expect((await harness.get(`${base}/rows`)).status).toBe(401);
  expect((await harness.get(`${base}/metrics/daily?ids=st_probe`)).status).toBe(401);
  expect((await rows(outsider.key)).status).toBe(404);
  expect((await rows(owner.key, "&limit=101")).status).toBe(400);
  const queries = vi.spyOn(harness.env.DB, "query");
  const first = (await rows(owner.key, "&limit=1")).body("rows");
  const statements = queries.mock.calls
    .map(([q]) => (typeof q === "string" ? q : (q as { text: string }).text))
    .join(" ");
  expect(statements).toMatch(/from "sites"/i);

  expect(statements).not.toMatch(
    /(?:from|join)\s+"?(?:comments|observations|page_view_days|site_shares|folder_members)\b/i,
  );
  queries.mockRestore();
  const second = (await rows(owner.key, "&limit=1&page=2")).body("rows");
  expect(first.page).toEqual({ total: 2, page: 1, pages: 2, limit: 1 });
  expect(required(first.pages[0]).id).not.toBe(required(second.pages[0]).id);
  const mine = (await rows(mia.key)).body("rows");
  expect(mine.page).toMatchObject({ limit: 25, total: 1 });
  expect(mine.pages).toMatchObject([{ id: shared.id, role: "comment" }]);
  for (const field of [
    "owner",
    "activity",
    "commentCount",
    "openComments",
    "guestCount",
    "folderName",
    "ownerId",
  ]) {
    expect(mine.pages[0]).not.toHaveProperty(field);
  }
  await checkMetrics({ harness, owner, mia, outsider, ws, base, hidden, shared });
});

it("makes new pages private to their owner", async () => {
  const { h: harness, ws, owner, mia, page } = await team();
  const createdPage = await page(owner.key, { name: "Q3 review" });
  expect(createdPage.accessLevel).toBe("private");
  const theirs = await harness.get(`/api/workspaces/${ws.id}/pages`, { key: mia.key });
  expect(theirs.field("pages").map((x) => x.id)).not.toContain(createdPage.id);
  const mine = await harness.get(`/api/workspaces/${ws.id}/pages`, { key: owner.key });
  expect(mine.field("pages").map((x) => x.id)).toContain(createdPage.id);
});

it("shows workspace pages to members only", async () => {
  const { h: harness, ws, owner, mia, outsider, page } = await team();
  const createdPage = await page(owner.key, {
    name: "Roadmap",
    description: "Blue ocean",
    accessLevel: "workspace",
  });
  const theirs = await harness.get(`/api/workspaces/${ws.id}/pages`, { key: mia.key });
  expect(theirs.field("pages").find((x) => x.id === createdPage.id)).toMatchObject({
    role: "comment",
    artwork: { seed: 0, hue: 0, variant: 0, remote: false },
  });
  const mine = await harness.get(`/api/workspaces/${ws.id}/pages`, { key: owner.key });
  const card = required(mine.field("pages").find((x) => x.id === createdPage.id));
  expect(card.artwork).toEqual({ seed: 0, hue: 0, variant: 0, remote: false });
  expect(card).not.toHaveProperty("description");
  expect(
    (await harness.get(`/api/view/${createdPage.subdomain}?track=false`, { key: mia.key })).field(
      "access",
    ),
  ).toBe("allow");
  expect(
    (
      await harness.get(`/api/view/${createdPage.subdomain}?track=false`, { key: outsider.key })
    ).field("access"),
  ).toBe("forbidden");
  expect(
    (await harness.get(`/api/view/${createdPage.subdomain}?track=false`)).field("access"),
  ).toBe("sign_in");
});
