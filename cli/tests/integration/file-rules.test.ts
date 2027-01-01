import { describe, expect, it } from "vitest";

import {
  detectDefaultPage as serverDefaultPage,
  isHiddenEntry as serverHidden,
} from "../../../backend/lib/helpers/paths";
import {
  MAX_FILES_PER_REQUEST as S_FILES,
  MAX_FILES_PER_VERSION as S_VERSION,
  MAX_FILE_BYTES as S_BYTES,
  MAX_REQUEST_BYTES as S_REQUEST,
} from "../../../backend/lib/services/files";
import { batchUploads } from "../../src/commands/batch-uploads";
import {
  MAX_FILES_PER_REQUEST,
  MAX_FILES_PER_VERSION,
  MAX_FILE_BYTES,
  MAX_REQUEST_BYTES,
  detectDefaultPage,
  isHiddenEntry,
  pool,
} from "../../src/files";

describe("file rules match the server", () => {
  it("hides the same entries", () => {
    for (const path of [
      "index.html",
      ".env",
      "a/.git/config",
      ".well-known/security.txt",
      "__MACOSX/x",
      "a/b/.DS_Store",
      "docs/.hidden/x.html",
    ]) {
      expect(isHiddenEntry(path)).toBe(serverHidden(path));
    }
  });
  it("picks the same default page", () => {
    for (const set of [
      ["b.html", "index.html"],
      ["z.pdf", "a.htm"],
      ["deck.pptx", "a.pdf"],
      ["x.png"],
      ["Docs/Index.html", "about.html"],
    ]) {
      expect(detectDefaultPage(set)).toBe(serverDefaultPage(set));
    }
  });
  it("uses the same limits", () => {
    expect([
      MAX_FILES_PER_REQUEST,
      MAX_FILE_BYTES,
      MAX_REQUEST_BYTES,
      MAX_FILES_PER_VERSION,
    ]).toEqual([S_FILES, S_BYTES, S_REQUEST, S_VERSION]);
  });
});
it("batches uploads by count and size, and sends a lone zip alone", () => {
  const many = Array.from({ length: 250 }, (_, i) => ({ name: `f${i}.txt`, size: 1 }));
  expect(batchUploads(many).map((b) => b.length)).toEqual([100, 100, 50]);
  const big = Array.from({ length: 3 }, (_, i) => ({ name: `b${i}`, size: 30 * 1024 * 1024 }));
  expect(batchUploads(big).map((b) => b.length)).toEqual([2, 1]);
  expect(batchUploads([{ name: "site.zip", size: 1 }])).toHaveLength(1);
});
it("runs a pool with bounded concurrency", async () => {
  let active = 0;
  let peak = 0;
  await pool(
    Array.from({ length: 20 }, (_, i) => i),
    6,
    async () => {
      peak = Math.max(peak, ++active);
      await new Promise<void>((resolve) => {
        setTimeout(resolve, 2);
      });
      active--;
    },
  );
  expect(peak).toBe(6);
});
