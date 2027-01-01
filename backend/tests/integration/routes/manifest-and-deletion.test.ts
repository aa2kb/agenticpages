import { eq } from "drizzle-orm";
import { expect, it } from "vitest";

import type { FileRow } from "../../../db/schema";
import { files, versions } from "../../../db/schema";
import { sha256Hex } from "../../../lib/helpers/hash";
import { blobKey } from "../../../lib/services/sites";
import { createFilesFixture } from "../../support/files-fixture";
import { required } from "../../support/required";
import { sortedCopy } from "../../support/sorted-copy";

it("registers known blobs and reports the missing ones", async () => {
  const { h: harness, owner, site, upload } = await createFilesFixture();
  await upload(owner.key, [
    ["index.html", "<p>kept</p>"],
    ["a.css", "a{}"],
  ]);
  await harness.post(`/api/sites/${site.id}/versions?empty=true`, { key: owner.key });
  const known = await sha256Hex("<p>kept</p>");
  const fresh = await sha256Hex("brand new");
  const res = await harness.post(`/api/sites/${site.id}/versions/1/manifest`, {
    key: owner.key,
    json: {
      files: [
        { path: "home.html", sha256: known, size: 11 },
        { path: "new.js", sha256: fresh, size: 9 },
        { path: "wrong-size.html", sha256: known, size: 1 },
      ],
    },
  });
  expect(res.status).toBe(200);
  expect(res.field("registered")).toEqual(["home.html"]);
  expect(sortedCopy(res.field("missing").map((m) => m.path))).toEqual([
    "new.js",
    "wrong-size.html",
  ]);
  expect(res.field("version")).toMatchObject({
    version: 1,
    fileCount: 1,
    totalSize: 11,
    defaultPage: "home.html",
  });
  const put = await harness.put(`/api/sites/${site.id}/versions/1/files/new.js`, {
    key: owner.key,
    body: "brand new",
    headers: { "x-content-sha256": fresh },
  });
  expect(put.field("version").fileCount).toBe(2);
});

it("validates hashes and stays private to the owner", async () => {
  const { h: harness, owner, other, site } = await createFilesFixture();
  expect(
    (
      await harness.post(`/api/sites/${site.id}/versions/0/manifest`, {
        key: owner.key,
        json: { files: [{ path: "a", sha256: "XYZ", size: 1 }] },
      })
    ).status,
  ).toBe(400);
  expect(
    (
      await harness.post(`/api/sites/${site.id}/versions/0/manifest`, {
        key: other.key,
        json: { files: [] },
      })
    ).status,
  ).toBe(404);
});

it("never reuses blobs from another site", async () => {
  const { h: harness, owner, other, upload } = await createFilesFixture();
  await upload(owner.key, [["index.html", "secret page"]]);
  const theirs = (
    await harness.post("/api/sites", { key: other.key, json: { subdomain: "their-site" } })
  ).field("site");
  const res = await harness.post(`/api/sites/${theirs.id}/versions/0/manifest`, {
    key: other.key,
    json: { files: [{ path: "x.html", sha256: await sha256Hex("secret page"), size: 11 }] },
  });
  expect(res.field("registered")).toEqual([]);
  expect(res.field("missing")).toHaveLength(1);
});
it("removes the file, fixes the totals and re-picks the default page", async () => {
  const { h: harness, owner, site, upload } = await createFilesFixture();
  await upload(owner.key, [
    ["index.html", "home"],
    ["about.html", "about!"],
  ]);
  const res = await harness.delete(`/api/sites/${site.id}/versions/0/files`, {
    key: owner.key,
    json: { path: "index.html" },
  });
  expect(res.status).toBe(200);
  expect(res.field("version")).toMatchObject({
    fileCount: 1,
    totalSize: 6,
    defaultPage: "about.html",
  });
  expect(
    (
      await harness.delete(`/api/sites/${site.id}/versions/0/files`, {
        key: owner.key,
        json: { path: "index.html" },
      })
    ).status,
  ).toBe(404);
});

it("keeps bytes that another version still uses and drops unused ones", async () => {
  const { h: harness, owner, site, upload } = await createFilesFixture();
  const up = await upload(owner.key, [["index.html", "shared bytes"]]);
  const key = blobKey(site.id, required(up.field("files")[0]).hash);
  await harness.post(`/api/sites/${site.id}/versions`, { key: owner.key });
  await harness.delete(`/api/sites/${site.id}/versions/1/files`, {
    key: owner.key,
    json: { path: "index.html" },
  });
  expect(await harness.env.SITES.head(key)).not.toBeNull();
  await harness.delete(`/api/sites/${site.id}/versions/0/files`, {
    key: owner.key,
    json: { path: "index.html" },
  });
  expect(await harness.env.SITES.head(key)).toBeNull();
});

it("changes only the chosen version and keeps rows consistent after a copy", async () => {
  const {
    h: harness,
    owner,
    site,
    upload,
    h: { db },
  } = await createFilesFixture();
  await upload(owner.key, [
    ["index.html", "v0"],
    ["a.txt", "aaa"],
  ]);
  await harness.post(`/api/sites/${site.id}/versions`, { key: owner.key });
  await upload(owner.key, [["a.txt", "changed!"]], 1);
  const rows = async (count: number): Promise<FileRow[]> => {
    const [version] = await db.select().from(versions).where(eq(versions.version, count));
    return db.select().from(files).where(eq(files.versionId, version!.id));
  };
  expect((await rows(0)).find((f) => f.path === "a.txt")!.size).toBe(3);
  expect((await rows(1)).find((f) => f.path === "a.txt")!.size).toBe(8);
  expect(sortedCopy((await rows(1)).map((f) => f.path))).toEqual(["a.txt", "index.html"]);
});
