/** Retries, exit codes, quiet output, the progress line, ignore rules and shell completion. No server needed. */
import { execFileSync, spawnSync } from "node:child_process";
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { GLOBAL_FLAGS } from "../src/args";
import { MAX_RETRIES, backoff, createApi, parseRetryAfter, retryable } from "../src/client";
import { COMMANDS } from "../src/commands";
import { completionScript } from "../src/completion";
import { checkClock, checkNode } from "../src/doctor";
import { compileIgnore, walk } from "../src/files";
import { makeOut } from "../src/output";
import { CliError, EXIT, UsageError, exitForStatus } from "../src/types";
import type { Io } from "../src/types";

const has = (bin: string) => spawnSync("sh", ["-c", `command -v ${bin}`]).status === 0;

describe("exit codes", () => {
  it("maps HTTP statuses to stable codes", () => {
    expect(EXIT).toEqual({ ok: 0, error: 1, usage: 2, auth: 3, notFound: 4 });
    expect([401, 403, 404, 409, 500, null].map(exitForStatus)).toEqual([3, 3, 4, 1, 1, 1]);
    expect(new CliError("x", { status: 403 }).exit).toBe(3);
    expect(new CliError("x", { status: 404 }).exit).toBe(4);
    expect(new CliError("x", { status: 404, exit: 1 }).exit).toBe(1);
    expect(new UsageError("x").exit).toBe(2);
  });
});

describe("retries", () => {
  it("decides what may be sent again", () => {
    expect(retryable("POST", false, 429)).toBe(true);
    expect(retryable("POST", false, 503)).toBe(false);
    expect(retryable("POST", false, null)).toBe(false);
    expect(retryable("POST", true, 503)).toBe(true);
    expect(retryable("GET", false, 502)).toBe(true);
    expect(retryable("PUT", false, null)).toBe(true);
    expect(retryable("DELETE", false, 500)).toBe(true);
    expect(retryable("GET", false, 404)).toBe(false);
    expect(retryable("GET", false, 400)).toBe(false);
  });

  it("reads Retry-After as seconds or a date, and backs off exponentially", () => {
    expect(parseRetryAfter("7", 0)).toBe(7000);
    expect(parseRetryAfter(new Date(10_000).toUTCString(), 4000)).toBe(6000);
    expect(parseRetryAfter("soon", 0)).toBeNull();
    expect(parseRetryAfter(null, 0)).toBeNull();
    expect([0, 1, 2, 3].map((n) => backoff(n, () => 0.5))).toEqual([500, 1000, 2000, 4000]);
    expect(backoff(0, () => 0)).toBe(375);
    expect(backoff(0, () => 1)).toBe(625);
  });

  type Reply = number | "network" | { status: number; headers?: Record<string, string> };
  function fake(replies: Reply[]) {
    const calls: string[] = [];
    const waits: number[] = [];
    const notes: string[] = [];
    const io = {
      fetch: (async (url: string | URL | Request, init?: RequestInit) => {
        calls.push(`${init?.method ?? "GET"} ${String(url)}`);
        const r = replies.shift() ?? 200;
        if (r === "network") throw new TypeError("fetch failed", { cause: { code: "ECONNRESET" } });
        const { status, headers = {} } = typeof r === "number" ? { status: r } : r;
        return new Response(
          JSON.stringify(
            status < 400
              ? { ok: true }
              : { error: { code: `e${status}`, message: `failed ${status}` } },
          ),
          { status, headers: { "content-type": "application/json", ...headers } },
        );
      }) as typeof fetch,
      sleep: async (ms: number) => void waits.push(ms),
      now: () => 0,
    };
    const api = createApi(io, "https://api.test", "ap_k", {
      onRetry: (t) => notes.push(t),
      random: () => 0.5,
    });
    return { api, calls, waits, notes };
  }

  it("immediately reports maintenance even on idempotent writes", async () => {
    let calls = 0;
    const message = "AgenticPages is temporarily read-only for maintenance.";
    const api = createApi(
      {
        now: Date.now,
        sleep: async () => {
          throw new Error("Unexpected retry");
        },
        fetch: async () => {
          calls++;
          return Response.json(
            { error: { code: "read_only", message } },
            { status: 503, headers: { "Retry-After": "60" } },
          );
        },
      },
      "https://api.test",
      "ap_k",
    );
    await expect(api.request("POST", "/api/api-keys", { json: {} })).rejects.toMatchObject({
      status: 503,
      message,
      code: "read_only",
    });
    expect(calls).toBe(1);
  });

  it("retries 429 on any method and honours Retry-After", async () => {
    const f = fake([{ status: 429, headers: { "retry-after": "2" } }, 200]);
    expect(await f.api.request("POST", "/api/sites", { json: {} })).toEqual({ ok: true });
    expect(f.calls).toHaveLength(2);
    expect(f.waits).toEqual([2000]);
    expect(f.notes[0]).toContain("Rate limited; retrying in 2.0 s (1/4)");
  });

  it("does not wait for a Retry-After over a minute: the error says when to try again", async () => {
    const f = fake([{ status: 429, headers: { "retry-after": "120" } }]);
    const err = await f.api.request("GET", "/api/sites").catch((error: CliError) => error);
    expect(err).toBeInstanceOf(CliError);
    expect((err as CliError).hint).toContain("Try again in 120 s");
    expect(f.waits).toEqual([]);
  });

  it("retries 5xx and network errors only when sending twice is safe", async () => {
    const post = fake([503]);
    await expect(
      post.api.request("POST", "/api/sites/st_1/shares", { json: {} }),
    ).rejects.toMatchObject({ status: 503, exit: 1 });
    expect(post.calls).toHaveLength(1);

    const marked = fake([503, 200]);
    await marked.api.request("POST", "/x/presign", { json: {}, idempotent: true });
    expect(marked.calls).toHaveLength(2);

    const get = fake(["network", 502, 200]);
    expect(await get.api.request("GET", "/api/sites")).toEqual({ ok: true });
    expect(get.waits).toEqual([500, 1000]);

    const down = fake([500, 500, 500, 500, 500, 500]);
    await expect(down.api.request("GET", "/api/sites")).rejects.toMatchObject({ status: 500 });
    expect(down.calls).toHaveLength(MAX_RETRIES + 1);
  });

  it("does not retry client errors", async () => {
    const f = fake([404]);
    await expect(f.api.request("GET", "/api/sites/st_1")).rejects.toMatchObject({
      status: 404,
      exit: 4,
    });
    expect(f.calls).toHaveLength(1);
  });

  it("retries uploads to signed links too", async () => {
    const f = fake([503, 200]);
    const res = await f.api.external("https://files.test/put", { method: "PUT", body: "x" });
    expect(res.status).toBe(200);
    expect(f.calls).toEqual(["PUT https://files.test/put", "PUT https://files.test/put"]);
  });
});

describe("output", () => {
  function io(over: Partial<Io> = {}) {
    const out: string[] = [];
    const err: string[] = [];
    let t = 0;
    const base = {
      env: {},
      stdout: (s: string) => void out.push(s),
      stderr: (s: string) => void err.push(s),
      stderrTTY: true,
      now: () => (t += 50),
      ...over,
    } as unknown as Io;
    return { io: base, out, err };
  }

  it("prints only the brief value with --quiet, and nothing for plain actions", () => {
    const x = io();
    const o = makeOut(x.io, { json: false, color: false, quiet: true });
    o.info("status line");
    o.data(
      { id: "st_1" },
      () => "Created st_1",
      () => "st_1",
    );
    o.data({}, () => "Done.");
    expect(x.out).toEqual(["st_1\n"]);
    expect(x.err).toEqual([]);
  });

  it("draws the progress line on a terminal only, throttled, and clears it before results", () => {
    const x = io();
    const o = makeOut(x.io, { json: false, color: false });
    o.progress("1/3");
    o.progress("2/3"); // 50 ms later: skipped
    o.progress("3/3"); // 100 ms after the first: drawn
    o.data({}, () => "done");
    expect(x.err).toEqual(["\r\u001B[2K1/3", "\r\u001B[2K3/3", "\r\u001B[2K"]);
    expect(x.out).toEqual(["done\n"]);

    const piped = io({ stderrTTY: false });
    makeOut(piped.io, { json: false, color: false }).progress("1/3");
    expect(piped.err).toEqual([]);
  });
});

describe(".agenticpagesignore", () => {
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
    const check = (p: string, dir = false) => ignored(p, dir);
    expect(check("debug.log")).toBe(true);
    expect(check("deep/x/debug.log")).toBe(true);
    expect(check("keep.log")).toBe(false);
    expect(check("drafts", true)).toBe(true);
    expect(check("drafts")).toBe(false); // a file named drafts is not a folder
    expect(check("blog/drafts", true)).toBe(true);
    expect(check("root-only.txt")).toBe(true);
    expect(check("sub/root-only.txt")).toBe(false);
    expect(check("cache", true)).toBe(true);
    expect(check("a/b/cache", true)).toBe(true);
    expect(check("src/app.map")).toBe(true);
    expect(check("src/deep/app.map")).toBe(false);
    expect(check("#hash.txt")).toBe(true);
    expect(check("file1.tmp")).toBe(true);
    expect(check("file10.tmp")).toBe(false);
    expect(check("a.bak")).toBe(true);
    expect(check("c.bak")).toBe(false);
    expect(check("index.html")).toBe(false);
  });

  it("is applied by walk, which skips ignored folders without entering them", async () => {
    const root = await mkdtemp(join(tmpdir(), "ap-ignore-"));
    for (const [p, body] of Object.entries({
      ".agenticpagesignore": "drafts/\n*.psd\n",
      "index.html": "x",
      "art.psd": "x",
      "drafts/a.html": "x",
      "img/b.png": "x",
    })) {
      await mkdir(join(root, p, ".."), { recursive: true });
      await writeFile(join(root, p), body);
    }
    const r = await walk(root);
    expect(r.files.map((f) => f.path)).toEqual(["img/b.png", "index.html"]);
    expect(r.ignored).toEqual(["art.psd", "drafts/"]);
    expect(r.ignoreFile).toBe(true);
    expect(r.skipped).toBe(1); // the ignore file itself is hidden
  });
});

describe("doctor checks", () => {
  it("needs Node.js 20 or newer", () => {
    expect(checkNode("20.0.0").status).toBe("ok");
    expect(checkNode("v26.1.0").status).toBe("ok");
    expect(checkNode("18.19.0").status).toBe("fail");
  });
  it("grades clock skew", () => {
    expect(checkClock(500).status).toBe("ok");
    expect(checkClock(-45_000)).toMatchObject({ status: "warn", detail: "45 s behind the server" });
    expect(checkClock(600_000).status).toBe("fail");
    expect(checkClock(null).status).toBe("warn");
  });
});

describe("shell completion", () => {
  const script = (shell: "bash" | "zsh" | "fish") =>
    completionScript(shell, COMMANDS, GLOBAL_FLAGS);

  it("covers every command in every shell", () => {
    for (const shell of ["bash", "zsh", "fish"] as const) {
      const s = script(shell);
      for (const c of COMMANDS) {
        expect(s, `${shell}: ${c.path}`).toContain(c.path.split(" ").at(-1)!);
      }
    }
  });

  it("is valid bash and completes commands, subcommands and flags", () => {
    const dir = spawnSync("mktemp", ["-d"]).stdout.toString().trim();
    const file = join(dir, "c.bash");
    execFileSync("sh", ["-c", `cat > "${file}"`], { input: script("bash") });
    expect(spawnSync("bash", ["-n", file]).status).toBe(0);
    const complete = (words: string[]) =>
      execFileSync("bash", [
        "-c",
        `source "$1"; COMP_WORDS=(${words.map((w) => `'${w}'`).join(" ")}); COMP_CWORD=${words.length - 1}; _agenticpages; printf '%s\\n' "\${COMPREPLY[@]}"`,
        "x",
        file,
      ])
        .toString()
        .trim()
        .split("\n")
        .filter(Boolean);
    expect(complete(["agenticpages", "si"])).toEqual(["sites"]);
    expect(complete(["ap", "sites", "cr"])).toEqual(["create"]);
    expect(complete(["agenticpages", "connect", "device", ""]).sort()).toEqual(["approve", "show"]);
    expect(complete(["agenticpages", "sites", "create", "--sub"])).toEqual(["--subdomain"]);
    expect(complete(["agenticpages", "publish", "--dry"])).toEqual(["--dry-run"]);
    expect(complete(["agenticpages", "publish", "--no-act"])).toEqual(["--no-activate"]);
    // A flag's value is not taken for a command word.
    expect(complete(["agenticpages", "--api-url", "sites", "sites", "l"]).sort()).toEqual([
      "links",
      "list",
    ]);
    // After a flag that takes a value, nothing is offered.
    expect(complete(["agenticpages", "publish", "./dist", "--site", ""])).toEqual([]);
  });

  it.skipIf(!has("zsh"))("is valid zsh and registers for both names", () => {
    const dir = spawnSync("mktemp", ["-d"]).stdout.toString().trim();
    const file = join(dir, "_agenticpages");
    execFileSync("sh", ["-c", `cat > "${file}"`], { input: script("zsh") });
    expect(spawnSync("zsh", ["-n", file]).status).toBe(0);
    const out = execFileSync(
      "zsh",
      [
        "-f",
        "-c",
        `autoload -U compinit; compinit -D -u; source "$1"; print -r -- "$_comps[agenticpages] $_comps[ap]"`,
        "x",
        file,
      ],
      { env: { ...process.env, ZDOTDIR: dir, HOME: dir } },
    )
      .toString()
      .trim();
    expect(out).toBe("_agenticpages _agenticpages");
  });

  it.skipIf(!has("fish"))("is valid fish", () => {
    const res = spawnSync("fish", ["--no-execute"], { input: script("fish") });
    expect(res.status).toBe(0);
  });
});

describe("idempotent creates", () => {
  it("matches exactly the server's Idempotency-Key operations", async () => {
    const { IDEMPOTENT_CREATES } = await import("../src/client");
    const { IDEMPOTENT_OPERATIONS } = await import("../../backend/lib/middleware/idempotency");
    expect(IDEMPOTENT_CREATES.map(String).sort()).toEqual(
      IDEMPOTENT_OPERATIONS.map((o) => String(o.pattern)).sort(),
    );
  });

  it("retries a create after a 503 with the same Idempotency-Key", async () => {
    const { createApi } = await import("../src/client");
    const seen: (string | null)[] = [];
    let n = 0;
    const io = {
      fetch: async (_u: string | URL | Request, init?: RequestInit) => {
        seen.push(new Headers(init?.headers).get("idempotency-key"));
        return ++n === 1
          ? new Response("{}", { status: 503 })
          : new Response(JSON.stringify({ site: { id: "st_1" } }), { status: 201 });
      },
      sleep: async () => {},
      now: () => 0,
    };
    const api = createApi(io, "https://example.test", "ap_x");
    const out = await api.request<{ site: { id: string } }>("POST", "/api/sites", {
      json: { name: "a" },
    });
    expect(out.site.id).toBe("st_1");
    expect(seen).toHaveLength(2);
    expect(seen[0]).toMatch(/^[0-9a-f-]{36}$/);
    expect(seen[1]).toBe(seen[0]);
  });
});
