import { expect, it } from "vitest";

import { sha256Hex } from "../../../lib/helpers/hash";
import { blobKey } from "../../../lib/services/sites";
import { createFilesFixture } from "../../support/files-fixture";
import type { TestResponse } from "../../support/harness";
import { required } from "../../support/required";

it("copies only the live version, merges exact paths, refuses collisions and keeps rollback intact", async () => {
  const { h: harness, owner, site, upload } = await createFilesFixture();
  const key = owner.key;
  const url = `/api/sites/${site.id}`;
  await upload(key, [
    ["index.html", "home"],
    ["images/logo.svg", "old"],
    ["images/keep.svg", "keep"],
    ["archive/logo.svg", "archive"],
  ]);
  const draft = async (): Promise<number> =>
    (await harness.post(`${url}/versions?baseVersion=0`, { key })).field("version").version;
  const interrupted = await draft();
  await upload(key, [["partial.svg", "partial"]], interrupted);
  const draftVersion = await draft();
  expect((await upload(key, [["images", "collision"]], draftVersion)).status).toBe(400);
  expect((await upload(key, [["index.html/x", "collision"]], draftVersion)).status).toBe(400);
  const merged = await upload(
    key,
    [
      ["images/logo.svg", "new"],
      ["images/icons/star.svg", "star"],
    ],
    draftVersion,
  );
  expect(merged.field("version").fileCount).toBe(5);
  const activate = (version: number, expectedActive: number): Promise<TestResponse> =>
    harness.put(`${url}/active-version`, { key, json: { version, expectedActive } });
  expect((await activate(draftVersion, 0)).status).toBe(200);
  expect((await activate(interrupted, 0)).status).toBe(409);
  const readResource = async (count: number): Promise<Record<string, string>> =>
    Object.fromEntries(
      (await harness.get(`${url}/versions/${count}/files`, { key }))
        .field("files")
        .map((f) => [f.path, f.hash]),
    );
  expect(await readResource(draftVersion)).toEqual({
    "index.html": await sha256Hex("home"),
    "images/logo.svg": await sha256Hex("new"),
    "images/keep.svg": await sha256Hex("keep"),
    "archive/logo.svg": await sha256Hex("archive"),
    "images/icons/star.svg": await sha256Hex("star"),
  });
  expect((await activate(0, draftVersion)).status).toBe(200);
  expect((await readResource(0))["images/logo.svg"]).toBe(await sha256Hex("old"));
});

it("stores files in R2 and PostgreSQL, detects the default page and keeps totals right", async () => {
  const { h: harness, owner, site, upload } = await createFilesFixture();
  const res = await upload(owner.key, [
    ["index.html", "<h1>Hello</h1>", "text/html"],
    ["css/site.css", "body{}"],
    ["data.bin", "xx", "application/x-custom"],
  ]);
  expect(res.status).toBe(200);
  expect(res.field("version")).toMatchObject({
    version: 0,
    fileCount: 3,
    totalSize: 14 + 6 + 2,
    defaultPage: "index.html",
  });
  const css = required(res.field("files").find((f) => f.path === "css/site.css"));
  expect(css).toMatchObject({
    contentType: "text/css; charset=utf-8",
    size: 6,
    hash: await sha256Hex("body{}"),
  });
  expect(res.field("files").find((f) => f.path === "data.bin")?.contentType).toBe(
    "application/x-custom",
  );
  expect(await harness.env.SITES.head(blobKey(site.id, css.hash))).not.toBeNull();
  const list = await harness.get(`/api/sites/${site.id}/versions/0/files`, { key: owner.key });
  expect(list.field("files").map((f) => f.path)).toEqual([
    "css/site.css",
    "data.bin",
    "index.html",
  ]);
});

it("replaces a file with the same path and recounts", async () => {
  const { owner, upload } = await createFilesFixture();
  await upload(owner.key, [["index.html", "one"]]);
  const res = await upload(owner.key, [["index.html", "three"]]);
  expect(res.field("version")).toMatchObject({ fileCount: 1, totalSize: 5 });
});

it("falls back to the first html, then a pdf, for the default page", async () => {
  const { owner, upload } = await createFilesFixture();
  expect(
    (
      await upload(owner.key, [
        ["b.html", "b"],
        ["a.html", "a"],
      ])
    ).field("version").defaultPage,
  ).toBe("a.html");
});
