import { zipSync, strToU8 } from "fflate";
import { expect, it } from "vitest";

import { MAX_FILE_BYTES } from "../../../lib/services/files";
import { createFilesFixture } from "../../support/files-fixture";
import { sortedCopy } from "../../support/sorted-copy";

it("unpacks a zip, skips hidden entries and removes a shared top folder", async () => {
  const { owner, upload } = await createFilesFixture();
  const zip = zipSync({
    "site/index.html": strToU8("<p>x</p>"),
    "site/img/a.png": new Uint8Array([1, 2, 3]),
    "site/.env": strToU8("SECRET=1"),
    "__MACOSX/site/._index.html": strToU8("junk"),
  });
  const res = await upload(owner.key, [["site.zip", zip, "application/zip"]]);
  expect(res.status).toBe(200);
  expect(sortedCopy(res.field("files").map((f) => f.path))).toEqual(["img/a.png", "index.html"]);
  expect(sortedCopy(res.field("skipped"))).toEqual(["__MACOSX/site/._index.html", "site/.env"]);
  expect(res.field("version").defaultPage).toBe("index.html");
});

it("keeps the folder when the zip has files at the root", async () => {
  const { owner, upload } = await createFilesFixture();
  const res = await upload(owner.key, [
    ["s.zip", zipSync({ "index.html": strToU8("a"), "docs/a.html": strToU8("b") })],
  ]);
  expect(sortedCopy(res.field("files").map((f) => f.path))).toEqual(["docs/a.html", "index.html"]);
});

it("rejects a broken zip, no files, hidden-only uploads and unsafe paths", async () => {
  const { h: harness, owner, site, upload } = await createFilesFixture();
  expect((await upload(owner.key, [["bad.zip", "not a zip"]])).field("error").code).toBe(
    "invalid_zip",
  );
  expect((await upload(owner.key, [[".env", "x"]])).field("error").code).toBe("no_files");
  expect((await upload(owner.key, [["../evil.html", "x"]])).status).toBe(400);
  const empty = await harness.post(`/api/sites/${site.id}/versions/0/upload`, {
    key: owner.key,
    body: new FormData(),
  });
  expect(empty.status).toBe(400);
  expect(
    (
      await harness.post(`/api/sites/${site.id}/versions/0/upload`, {
        key: owner.key,
        json: {},
      })
    ).status,
  ).toBe(400);
});

it("enforces the 100 files and 50 MB limits with 413", async () => {
  const { owner, upload } = await createFilesFixture();
  const many = Array.from({ length: 101 }, (_, i) => [`f${i}.txt`, "x"] as [string, string]);
  const res = await upload(owner.key, many);
  expect(res.status).toBe(413);
  expect(res.field("error").code).toBe("too_many_files");
  const big = await upload(owner.key, [["big.bin", new Uint8Array(MAX_FILE_BYTES + 1)]]);
  expect(big.status).toBe(413);
  expect(big.field("error").code).toBe("file_too_large");
  const hundred = await upload(owner.key, many.slice(0, 100));
  expect(hundred.status).toBe(200);
  expect(hundred.field("version").fileCount).toBe(100);
});

it("is off limits to other users and to missing versions", async () => {
  const { owner, other, admin, upload } = await createFilesFixture();
  expect((await upload(other.key, [["a.html", "x"]])).status).toBe(404);
  expect((await upload(owner.key, [["a.html", "x"]], 9)).status).toBe(404);
  expect((await upload(admin.key, [["a.html", "x"]])).status).toBe(200);
});
