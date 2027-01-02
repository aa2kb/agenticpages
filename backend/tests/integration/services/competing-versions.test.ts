import { readFileSync } from "node:fs";

import { expect, it, vi } from "vitest";

import { sites } from "../../../db/schema";
import { syncRoutes } from "../../../lib/hosting/sync";
import type { TestResponse, Harness } from "../../support/harness";
import { makeHarness } from "../../support/harness";
import { createHostingFixture } from "../../support/hosting-fixture";
import { required } from "../../support/required";
import { sortedCopy } from "../../support/sorted-copy";

async function stagePublication({ router }: { router: boolean }): Promise<{
  context: ReturnType<typeof createHostingFixture>;
  harness: Harness;
  key: string;
  path: string;
}> {
  const context = createHostingFixture();
  const harness = makeHarness(
    router ? { PUBLISHED_SITES: context.env.SITES, ROUTES: context.env.ROUTES } : {},
  );
  if (router) {
    await harness.env.DB.query(
      readFileSync(new URL("../../../lib/hosting/staging.sql", import.meta.url), "utf8"),
    );
  }
  const { key } = await harness.user();
  const created = await harness.post("/api/sites", {
    key,
    json: { subdomain: "edit-demo", accessLevel: "public" },
  });
  const path = `/api/sites/${created.field("site").id}`;
  return { context, harness, key, path };
}
it.each([false, true])(
  "publishes an edit from the live copy, rejecting concurrent stale edits (router %s)",
  async (router) => {
    const { context, harness, key, path } = await stagePublication({ router });
    const upload = async (version: number, html: string): Promise<void> => {
      const body = new FormData();
      body.append("files", new File([html], "index.html"));
      body.append("files", new File(["body{}"], "assets/main.12345678.css"));
      expect((await harness.post(`${path}/versions/${version}/upload`, { key, body })).status).toBe(
        200,
      );
    };
    const activate = (version: number, expectedActive?: number): Promise<TestResponse> =>
      harness.put(`${path}/active-version`, { key, json: { version, expectedActive } });
    const copy = (baseVersion: number): Promise<TestResponse> =>
      harness.post(`${path}/versions?baseVersion=${baseVersion}`, { key });
    await upload(0, "old");
    expect((await activate(0)).status).toBe(200);
    if (router) await syncRoutes(harness.env);
    expect((await copy(0)).status).toBe(201);
    await upload(1, "first");
    expect((await copy(0)).status).toBe(201);
    await upload(2, "second");
    const results = await Promise.all([activate(1, 0), activate(2, 0)]);
    expect(
      sortedCopy(results.map((r) => r.status)),
      JSON.stringify(results.map((r) => (r.status >= 400 ? r.field("error").message : undefined))),
    ).toEqual([200, 409]);
    const winner = results[0].status === 200 ? 1 : 2;
    expect((await copy(0)).status).toBe(409);
    expect((await copy(winner)).status).toBe(201);
    const removed = await harness.delete(`${path}/versions/3/files`, {
      key,
      json: { path: "assets/main.12345678.css" },
    });
    expect(removed.status).toBe(200);
    expect((await activate(3, winner)).status).toBe(200);
    const list = await harness.get(`${path}/versions/3/files`, { key });
    expect(list.field("files").map((item) => item.path)).toEqual(["index.html"]);
    if (router) {
      expect(await (await context.request("/", "edit-demo.agenticpages.test")).text()).toBe(
        winner === 1 ? "first" : "second",
      );
      await syncRoutes(harness.env, Date.now() + 2000);
      expect(context.kv.put).toHaveBeenCalledTimes(1);
    }
  },
);

const EDITED = new Date("2026-12-01T10:00:00Z");
type Publication = Awaited<ReturnType<typeof stagePublication>> & {
  activate: (version: number) => Promise<TestResponse>;
  editTime: () => Promise<number>;
};
/** A public page with version 0 live, version 1 ready and its last edit in the past. */
async function stageTwoVersions(): Promise<Publication> {
  const staged = await stagePublication({ router: true });
  const { harness, key, path } = staged;
  const activate = (version: number): Promise<TestResponse> =>
    harness.put(`${path}/active-version`, { key, json: { version } });
  const upload = async (version: number): Promise<void> => {
    const body = new FormData();
    body.append("files", new File([`version ${version}`], "index.html"));
    const sent = await harness.post(`${path}/versions/${version}/upload`, { key, body });
    expect(sent.status).toBe(200);
  };
  const editTime = async (): Promise<number> => {
    const [page] = await harness.db.select({ updatedAt: sites.updatedAt }).from(sites);
    return required(page).updatedAt.getTime();
  };
  await upload(0);
  expect((await activate(0)).status).toBe(200);
  expect((await harness.post(`${path}/versions?baseVersion=0`, { key })).status).toBe(201);
  await upload(1);
  await harness.db.update(sites).set({ updatedAt: EDITED });
  return { ...staged, activate, editTime };
}

it("moves the edit time of a public page when a version is published or rolled back", async () => {
  const { harness, activate, editTime } = await stageTwoVersions();
  for (const version of [1, 0]) {
    await harness.db.update(sites).set({ updatedAt: EDITED });
    const before = Date.now();
    expect((await activate(version)).status).toBe(200);
    expect(await editTime()).toBeGreaterThanOrEqual(before);
  }
});

it("keeps the edit time of a public page when publishing meets a conflict", async () => {
  const { context, harness, activate, editTime } = await stageTwoVersions();
  const put = context.storage.put.bind(context.storage);
  // Another publish wins while this one is still copying its files.
  vi.spyOn(context.storage, "put").mockImplementationOnce(async (...file) => {
    await harness.db.update(sites).set({ activeVersion: 7, updatedAt: EDITED });
    return put(...file);
  });
  expect((await activate(1)).status).toBe(409);
  expect(await editTime()).toBe(EDITED.getTime());
});
