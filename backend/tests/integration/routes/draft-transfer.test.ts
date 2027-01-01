import { eq } from "drizzle-orm";
import { expect, it } from "vitest";

import { files, versions } from "../../../db/schema";
import { sha256Hex } from "../../../lib/helpers/hash";
import { createDraftFixture } from "../../support/draft-fixture";
import type { Bodies } from "../../support/read-response";
import { required } from "../../support/required";

it("keeps literal folder boundaries, default and content dates on moves, creates distinct duplicates", async () => {
  const { list, transfer, activate, clone } = await createDraftFixture();
  const original = await list(0);
  expect((await list(1)).files).toEqual(original.files);
  const moved = await transfer("a_%/", "📄/guide/");
  expect(moved.data).toMatchObject({
    version: { fileCount: 4, totalSize: 10, defaultPage: "📄/guide/index.html", active: false },
  });
  const copy = await transfer("📄/guide/index.html", "backup.html", { action: "copy" });
  expect(copy.field("version")).toMatchObject({
    fileCount: 5,
    totalSize: 14,
    defaultPage: "📄/guide/index.html",
  });
  const rows = (await list(1)).files;
  expect(rows.map((f) => f.path)).toEqual([
    "aXX/x",
    "backup.html",
    "file",
    "📄/guide/b/c.js",
    "📄/guide/index.html",
  ]);
  const baseline = new Date(1000).toISOString();
  expect(rows[4]).toMatchObject({
    createdAt: baseline,
    modifiedAt: baseline,
    hash: await sha256Hex("home"),
  });
  expect(required(rows[1]).hash).toBe(required(rows[4]).hash);
  expect(required(rows[1]).modifiedAt).toBe(required(rows[1]).createdAt);
  expect(Date.parse(required(rows[1]).createdAt)).toBeGreaterThan(1000);
  expect((await transfer("📄/guide/index.html", "start.html")).field("version").defaultPage).toBe(
    "start.html",
  );
  expect((await list(0)).files).toEqual(original.files);
  const stale = await clone();
  expect((await activate(1, 0)).status).toBe(200);
  expect((await transfer("file", "x", { action: "move", version: stale.version })).status).toBe(
    409,
  );
  expect((await activate(stale.version, 0)).status).toBe(409);
  expect((await activate(0, 1)).status).toBe(200);
  expect((await transfer("file", "x")).status).toBe(409);
  expect((await list(0)).files).toEqual(original.files);
});

it("keeps the implicit root index reachable when a legacy default is missing", async () => {
  const { h: harness, draft, transfer } = await createDraftFixture();
  await transfer("a_%/index.html", "index.html");
  await harness.db.update(versions).set({ defaultPage: null }).where(eq(versions.id, draft.id));
  expect((await transfer("index.html", "home/index.html")).field("version").defaultPage).toBe(
    "home/index.html",
  );
});

function draftRow(
  list: Awaited<ReturnType<typeof createDraftFixture>>["list"],
): (version?: number) => Promise<Bodies["files"]["files"][number]> {
  const row = async (version = 1): Promise<Bodies["files"]["files"][number]> =>
    required((await list(version)).files.find((f) => f.path === "file"));
  return row;
}
it("handles single, batch, manifest and identical writes without resetting creation", async () => {
  const { h: harness, list, key, path, upload, url, activate } = await createDraftFixture();
  const row = draftRow(list);
  const initial = await row();
  expect((await harness.put(`${path(1)}/file`, { key, body: "changed" })).status).toBe(200);
  const updated = await row();
  expect(updated.createdAt).toBe(initial.createdAt);
  expect(Date.parse(updated.modifiedAt)).toBeGreaterThan(Date.parse(initial.modifiedAt));
  await upload(
    key,
    [
      ["file", "changed"],
      ["x", "new"],
    ],
    1,
  );
  expect(await row()).toMatchObject({
    hash: updated.hash,
    createdAt: updated.createdAt,
    modifiedAt: updated.modifiedAt,
  });
  await harness.db
    .update(files)
    .set({ modifiedAt: new Date(2000) })
    .where(eq(files.path, "file"));
  await upload(
    key,
    [
      ["file", "batch"],
      ["x", "new"],
    ],
    1,
  );
  expect(Date.parse((await row()).modifiedAt)).toBeGreaterThan(2000);
  await harness.db
    .update(files)
    .set({ modifiedAt: new Date(3000) })
    .where(eq(files.path, "file"));
  const diff = await harness.post(`${url}/versions/1/manifest`, {
    key,
    json: { files: [{ path: "file", sha256: await sha256Hex("abc"), size: 3 }] },
  });
  expect(diff.field("registered")).toEqual(["file"]);
  const latest = await row();
  expect(latest.createdAt).toBe(initial.createdAt);
  expect(Date.parse(latest.modifiedAt)).toBeGreaterThan(3000);
  await activate(1, 0);
  await harness.post(`${url}/versions?baseVersion=1`, { key });
  expect(await row(2)).toEqual(latest);
});
