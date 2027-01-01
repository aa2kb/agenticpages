import { mkdtemp, readFile, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import {
  detectDefaultPage as serverDefaultPage,
  isHiddenEntry as serverHidden,
} from "../../backend/lib/helpers/paths";
import {
  MAX_FILES_PER_REQUEST as S_FILES,
  MAX_FILES_PER_VERSION as S_VERSION,
  MAX_FILE_BYTES as S_BYTES,
  MAX_REQUEST_BYTES as S_REQUEST,
} from "../../backend/lib/services/files";
import { GLOBAL_FLAGS, bindArgs, parseArgv, splitCommand } from "../src/args";
import { COMMANDS, batchUploads } from "../src/commands";
import { credentialsPath, forgetKey, normalizeApiUrl, resolveConfig, saveKey } from "../src/config";
import {
  MAX_FILES_PER_REQUEST,
  MAX_FILES_PER_VERSION,
  MAX_FILE_BYTES,
  MAX_REQUEST_BYTES,
  detectDefaultPage,
  isHiddenEntry,
  pool,
} from "../src/files";
import { bytes, details, makeStyle, table } from "../src/output";
import { PAGES, pageOf } from "../src/reference";
import { UsageError } from "../src/types";
import type { FlagSpec, Io } from "../src/types";

const paths = COMMANDS.map((c) => c.path);
const plain = makeStyle(false);

describe("splitCommand", () => {
  it("matches the longest command path and leaves the rest", () => {
    expect(splitCommand(["sites", "get", "st_1", "--json"], paths)).toEqual({
      words: ["sites", "get"],
      rest: ["st_1", "--json"],
    });
    expect(splitCommand(["connect", "device", "approve", "BCDF-GH23"], paths)).toEqual({
      words: ["connect", "device", "approve"],
      rest: ["BCDF-GH23"],
    });
  });
  it("lets global flags come first, including ones that take a value", () => {
    expect(splitCommand(["--api-url", "http://localhost:5173", "--json", "whoami"], paths)).toEqual(
      { words: ["whoami"], rest: ["--api-url", "http://localhost:5173", "--json"] },
    );
  });
  it("stops at the first word that is not part of a command", () => {
    expect(splitCommand(["publish", "sites"], paths)).toEqual({
      words: ["publish"],
      rest: ["sites"],
    });
    expect(splitCommand(["nope"], paths)).toEqual({ words: [], rest: ["nope"] });
  });
});

describe("parseArgv", () => {
  const specs: FlagSpec[] = [
    { name: "name", type: "string", description: "" },
    { name: "limit", type: "number", description: "" },
    { name: "analytics", type: "boolean", negatable: true, description: "" },
    ...GLOBAL_FLAGS,
  ];
  it("reads values, numbers, switches, negations and aliases", () => {
    const p = parseArgv(
      ["a", "--name", "My site", "--limit=5", "--no-analytics", "-y", "b"],
      specs,
    );
    expect(p).toEqual({
      positionals: ["a", "b"],
      flags: { name: "My site", limit: 5, analytics: false, yes: true },
    });
  });
  it("treats everything after -- as positionals", () => {
    expect(parseArgv(["--", "--name"], specs).positionals).toEqual(["--name"]);
  });
  it("rejects unknown flags, missing values and bad numbers as usage errors", () => {
    expect(() => parseArgv(["--nope"], specs)).toThrow(UsageError);
    expect(() => parseArgv(["--name"], specs)).toThrow(/needs a value/);
    expect(() => parseArgv(["--name", "--json"], specs)).toThrow(/needs a value/);
    expect(() => parseArgv(["--limit", "ten"], specs)).toThrow(/needs a number/);
    expect(() => parseArgv(["--no-name"], specs)).toThrow(/Unknown option/);
    expect(() => parseArgv(["--json=maybe"], specs)).toThrow(/takes no value/);
  });
  it("accepts negative numbers as values, not flags", () => {
    expect(parseArgv(["-5"], specs).positionals).toEqual(["-5"]);
  });
});

describe("bindArgs", () => {
  it("binds required, optional and variadic arguments", () => {
    const specs = [
      { name: "site", required: true, description: "" },
      { name: "version", required: true, description: "" },
      { name: "paths", required: true, variadic: true, description: "" },
    ];
    expect(bindArgs(specs, ["s", "1", "a", "b"], "")).toEqual({
      site: "s",
      version: "1",
      paths: ["a", "b"],
    });
    expect(() => bindArgs(specs, ["s", "1"], "")).toThrow(/Missing <paths...>/);
    expect(bindArgs([{ name: "name", description: "" }], [], "")).toEqual({});
    expect(() => bindArgs([], ["extra"], "")).toThrow(/Unexpected argument/);
  });
});

describe("output", () => {
  it("aligns table columns and trims trailing spaces", () => {
    expect(
      table(
        ["ID", "NAME"],
        [
          ["st_1", "a"],
          ["st_22", "bb"],
        ],
        plain,
      ),
    ).toBe("ID     NAME\nst_1   a\nst_22  bb");
  });
  it("prints details with aligned labels and dashes for empty values", () => {
    expect(
      details(
        [
          ["id", "x"],
          ["description", null],
          ["skip", undefined],
        ],
        plain,
      ),
    ).toBe("id:          x\ndescription: -");
  });
  it("formats sizes", () => {
    expect([bytes(10), bytes(2048), bytes(5 * 1024 * 1024)]).toEqual(["10 B", "2.0 KB", "5.0 MB"]);
  });
});

describe("file rules match the server", () => {
  it("hides the same entries", () => {
    for (const p of [
      "index.html",
      ".env",
      "a/.git/config",
      ".well-known/security.txt",
      "__MACOSX/x",
      "a/b/.DS_Store",
      "docs/.hidden/x.html",
    ]) {
      expect(isHiddenEntry(p)).toBe(serverHidden(p));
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
        await new Promise((r) => setTimeout(r, 2));
        active--;
      },
    );
    expect(peak).toBe(6);
  });
});

describe("credentials", () => {
  const io = async (env: Record<string, string> = {}) =>
    ({ env, home: await mkdtemp(join(tmpdir(), "ap-cli-")) }) as unknown as Io;

  it("saves the key with mode 0600 per API address and forgets it", async () => {
    const i = await io();
    const file = await saveKey(i, "https://agenticpages.dev", "ap_secret_one", "a@example.com");
    expect(file).toBe(join(i.home, ".config", "agenticpages", "credentials.json"));
    expect((await stat(file)).mode & 0o777).toBe(0o600);
    expect(
      JSON.parse(await readFile(file, "utf8")).profiles["https://agenticpages.dev"].apiKey,
    ).toBe("ap_secret_one");
    expect(await resolveConfig(i, {})).toEqual({
      apiUrl: "https://agenticpages.dev",
      key: "ap_secret_one",
      keySource: "file",
    });
    // A saved key is never sent to another address.
    expect((await resolveConfig(i, { "api-url": "http://localhost:5173" })).key).toBeNull();
    expect(await forgetKey(i, "https://agenticpages.dev")).toBe(true);
    expect((await resolveConfig(i, {})).key).toBeNull();
  });

  it("prefers --key, then AGENTICPAGES_API_KEY, and honours XDG_CONFIG_HOME", async () => {
    const i = await io({
      AGENTICPAGES_API_KEY: "ap_env",
      AGENTICPAGES_API_URL: "https://example.test/",
    });
    expect(await resolveConfig(i, {})).toEqual({
      apiUrl: "https://example.test",
      key: "ap_env",
      keySource: "env",
    });
    expect((await resolveConfig(i, { key: "ap_flag" })).keySource).toBe("flag");
    expect(credentialsPath({ env: { XDG_CONFIG_HOME: "/x/cfg" }, home: "/h" })).toBe(
      "/x/cfg/agenticpages/credentials.json",
    );
  });

  it("rejects addresses that are not http(s)", () => {
    expect(() => normalizeApiUrl("ftp://x")).toThrow(/https/);
    expect(() => normalizeApiUrl("not a url")).toThrow(/valid address/);
  });
});

describe("CLI reference pages", () => {
  it("puts every command on a page and leaves no page empty", () => {
    const slugs = new Set(PAGES.map((p) => p.slug));
    for (const c of COMMANDS) expect(slugs.has(pageOf(c)), c.path).toBe(true);
    for (const p of PAGES.filter((x) => x.slug !== "index")) {
      expect(
        COMMANDS.some((c) => pageOf(c) === p.slug),
        p.slug,
      ).toBe(true);
    }
  });
});
