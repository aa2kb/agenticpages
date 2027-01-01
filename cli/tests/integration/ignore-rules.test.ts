import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { expect, it } from "vitest";

import { compileIgnore, walk } from "../../src/files";

it("follows .gitignore rules", () => {
  const ignored = compileIgnore(
    [
      "# comment",
      "*.log",
      "!keep.log",
      "drafts/",
      "/root-only.txt",
      "**/cache",
      "src/*.map",
      String.raw`\#hash.txt`,
      "file?.tmp",
      "[ab].bak",
      "",
    ].join("\n"),
  );

  expect(ignored("debug.log", false)).toBe(true);
  expect(ignored("deep/x/debug.log", false)).toBe(true);
  expect(ignored("keep.log", false)).toBe(false);
  expect(ignored("drafts", true)).toBe(true);
  expect(ignored("drafts", false)).toBe(false); // a file named drafts is not a folder
  expect(ignored("blog/drafts", true)).toBe(true);
  expect(ignored("root-only.txt", false)).toBe(true);
  expect(ignored("sub/root-only.txt", false)).toBe(false);
  expect(ignored("cache", true)).toBe(true);
  expect(ignored("a/b/cache", true)).toBe(true);
  expect(ignored("src/app.map", false)).toBe(true);
  expect(ignored("src/deep/app.map", false)).toBe(false);
  expect(ignored("#hash.txt", false)).toBe(true);
  expect(ignored("file1.tmp", false)).toBe(true);
  expect(ignored("file10.tmp", false)).toBe(false);
  expect(ignored("a.bak", false)).toBe(true);
  expect(ignored("c.bak", false)).toBe(false);
  expect(ignored("index.html", false)).toBe(false);
});

it("is applied by walk, which skips ignored folders without entering them", async () => {
  const root = await mkdtemp(join(tmpdir(), "ap-ignore-"));
  for (const [path, body] of Object.entries({
    ".agenticpagesignore": "drafts/\n*.psd\n",
    "index.html": "x",
    "art.psd": "x",
    "drafts/a.html": "x",
    "img/b.png": "x",
  })) {
    await mkdir(join(root, path, ".."), { recursive: true });
    await writeFile(join(root, path), body);
  }
  const result = await walk(root);
  expect(result.files.map((f) => f.path)).toEqual(["img/b.png", "index.html"]);
  expect(result.ignored).toEqual(["art.psd", "drafts/"]);
  expect(result.ignoreFile).toBe(true);
  expect(result.skipped).toBe(1); // the ignore file itself is hidden
});
