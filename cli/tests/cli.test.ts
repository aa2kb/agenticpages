/**
 * The CLI against the real API, in process: every request (API calls and presigned uploads) goes through
 * the Worker's own entry point, so these tests cover the same routes, permissions and storage as production.
 */
import { mkdir, mkdtemp, readFile, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { beforeEach, describe, expect, it, vi } from "vitest";

import { handleRequest } from "../../backend/lib/handle";
import { applyEvent } from "../../backend/lib/services/clerk-sync";
import { addDomain, fetchHost, makeServeHarness } from "../../backend/tests/support/testkit";
import type { ServeHarness } from "../../backend/tests/support/testkit";
import { runCli } from "../src/run";
import type { Io } from "../src/types";

const API = "https://app.agenticpages.test";

type Run = { code: number; stdout: string; stderr: string; json: () => any };

let h: ServeHarness;
let home: string;

/** Every request goes to the Worker's entry point, in process. */
const serverFetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
  const req = new Request(input, init);
  const ctx = { waitUntil() {}, passThroughOnException() {} };
  const res = await handleRequest(req, h.env, ctx);
  return res ?? new Response("not handled", { status: 404 });
}) as typeof fetch;

function makeIo(
  extra: Partial<Io> = {},
  env: Record<string, string> = {},
): Io & { out: string[]; err: string[] } {
  const out: string[] = [];
  const err: string[] = [];
  const fetchImpl = serverFetch;
  return {
    env: { AGENTICPAGES_API_URL: API, ...env },
    stdout: (t) => void out.push(t),
    stderr: (t) => void err.push(t),
    fetch: fetchImpl,
    cwd: home,
    home,
    stdinTTY: false,
    stdoutTTY: false,
    stderrTTY: false,
    now: () => Date.now(),
    nodeVersion: "22.0.0",
    sleep: async () => {},
    openUrl: async () => {},
    confirm: async () => false,
    readStdin: async () => "",
    hostname: "test-mac",
    ...extra,
    out,
    err,
  };
}

async function cli(
  argv: string[],
  opts: { key?: string; io?: Partial<Io>; env?: Record<string, string> } = {},
): Promise<Run> {
  const env = { ...(opts.key ? { AGENTICPAGES_API_KEY: opts.key } : {}), ...opts.env };
  const io = makeIo(opts.io, env);
  const code = await runCli(argv, io);
  const stdout = io.out.join("");
  return { code, stdout, stderr: io.err.join(""), json: () => JSON.parse(stdout) };
}

async function folder(files: Record<string, string>) {
  const dir = await mkdtemp(join(tmpdir(), "ap-site-"));
  for (const [p, body] of Object.entries(files)) {
    await mkdir(join(dir, p, ".."), { recursive: true });
    await writeFile(join(dir, p), body);
  }
  return dir;
}

beforeEach(async () => {
  h = makeServeHarness();
  home = await mkdtemp(join(tmpdir(), "ap-home-"));
});

describe("help, version and usage", () => {
  it("prints help and the version without a key", async () => {
    const help = await cli([]);
    expect(help.code).toBe(0);
    expect(help.stdout).toContain("publish");
    expect((await cli(["--version"])).stdout.trim()).toMatch(/^\d+\.\d+\.\d+$/);
    const cmd = await cli(["sites", "update", "--help"]);
    expect(cmd.code).toBe(0);
    expect(cmd.stdout).toContain("--no-analytics");
    expect(cmd.stdout).toContain("Examples");
  });

  it("exits 2 on usage errors", async () => {
    expect((await cli(["nope"])).code).toBe(2);
    expect((await cli(["sites"])).code).toBe(2);
    const missing = await cli(["sites", "get"], { key: "ap_x" });
    expect(missing.code).toBe(2);
    expect(missing.stderr).toContain("error: Missing <site>");
    expect((await cli(["sites", "list", "--bogus"])).code).toBe(2);
    expect((await cli(["sites", "list", "--limit", "x"])).code).toBe(2);
  });
});

it("publishes and resolves the correct page under a shared workspace origin", async () => {
  h.env.WORKSPACE_VIEWER = "1";
  const auth = await h.user();
  await cli(
    ["workspaces", "update", "--subdomain", "sprinklr", "--confirm-subdomain", "sprinklr"],
    auth,
  );
  const dir = await folder({ "index.html": "Example" });
  const root = "https://sprinklr.agenticpages.test/table";
  const published = await cli(["publish", dir, "--site", "table", "--activate", "--json"], auth);
  expect(published.json().url).toBe(root);
  await cli(["sites", "create", "Other"], auth);
  for (const ref of ["table", root, `${root}/slides?first#next`]) {
    const site = (await cli(["sites", "get", ref, "--json"], auth)).json().site;
    expect(site.viewerUrl).toBe(root);
    expect(site.id).toBe(published.json().site.id);
  }
  for (const wrong of [
    "table.agenticpages.test",
    "sprinklr.agenticpages.test",
    `${root}-wrong`,
    root.replace("sprinklr", "another"),
  ]) {
    expect((await cli(["sites", "get", wrong], auth)).code).not.toBe(0);
  }
  expect((await cli(["pages", "open", "table", "--quiet"], auth)).stdout.trim()).toBe(root);
});

describe("permissions", () => {
  it("lets admins list and read other Personal Drives without granting writes", async () => {
    const owner = await h.user("pat@example.com");
    const member = await h.user("kim@example.com");
    const ws = (await cli(["workspaces", "create", "Team", "--json"], owner)).json().workspace.id;
    const target = ["--workspace", ws, "--json"];
    expect((await cli(["members", "invite", member.user.email, ...target], owner)).code).toBe(0);
    const site = (await cli(["sites", "create", "Draft", ...target], member)).json().site;
    const drives = (await cli(["drives", "list", ...target], owner)).json().drives;
    expect(drives).toMatchObject([
      { primary: true },
      { id: site.folderId, primary: false, role: "view", owner: { email: member.user.email } },
    ]);
    expect((await cli(["drives", "list", "--workspace", ws], owner)).stdout).toContain(
      member.user.email,
    );
    expect(
      (await cli(["pages", "list", "--folder", site.folderId, ...target], owner)).json().pages,
    ).toMatchObject([{ id: site.id, role: "view" }]);
    const dir = await folder({ "index.html": "<p>Members only draft</p>" });
    expect((await cli(["publish", dir, "--site", site.id], member)).code).toBe(0);
    expect((await cli(["publish", dir, "--site", site.id], owner)).code).not.toBe(0);
    const view = (await cli(["pages", "open", site.subdomain, "--json"], owner)).json();
    expect(view).toMatchObject({ access: "allow", role: "view" });
    const url = new URL(view.frameUrl);
    const frame = await fetchHost(h, url.hostname, url.pathname + url.search);
    expect(frame.status).toBe(302);
    const cookie = frame.headers.get("set-cookie")?.split(";")[0] ?? "";
    expect((await fetchHost(h, url.hostname, "/", { headers: { cookie } })).text).toContain(
      "Members only draft",
    );
    for (const args of [
      ["folders", "rename", site.folderId, "New"],
      ["sites", "update", site.id, "--name", "New"],
    ]) {
      expect((await cli(args, owner)).stderr).toContain("forbidden");
    }
  });

  it("reports Personal Drive protections from the API", async () => {
    const { key } = await h.user();
    const [drive] = (await cli(["drives", "list", "--json"], { key })).json().drives;
    expect(drive).toMatchObject({ personal: true, primary: true, name: "Personal Drive" });
    for (const args of [
      ["folders", "create", "Personal   Drive", "--drive"],
      ["folders", "rename", drive.id, "Changed"],
      ["folders", "delete", drive.id, "--yes"],
      ["folders", "share", drive.id, "member@example.com"],
      ["drives", "join", drive.id],
    ]) {
      const denied = await cli(args, { key });
      expect(denied.code).not.toBe(0);
      expect(denied.stderr).toMatch(/personal_drive|reserved_drive_name|not_found/);
    }
    const created = await cli(["sites", "create", "Example", "--json"], { key });
    expect(created.json().site.folderId).toBe(drive.id);
  });

  it("fails clearly without a key", async () => {
    const r = await cli(["whoami"]);
    expect(r.code).toBe(3);
    expect(r.stderr).toMatch(/error: .+ \(unauthorized\)/);
    expect(r.stderr).toContain("agenticpages login");
  });

  it("fails clearly with a revoked or wrong key", async () => {
    const r = await cli(["sites", "list"], { key: "ap_not_a_real_key" });
    expect(r.code).toBe(3);
    expect(r.stderr).toContain("(unauthorized)");
  });

  it("changes workspace and site labels independently without changing the original lookup", async () => {
    const { key } = await h.user();
    const made = (await cli(["sites", "create", "Handbook", "--json"], { key })).json();
    const ws = await cli(
      ["workspaces", "update", "--subdomain", "acme", "--confirm-subdomain", "acme", "--json"],
      { key },
    );
    expect(ws.json().workspace.workspaceSubdomain).toBe("acme");
    const changed = await cli(
      ["sites", "update", made.site.id, "--subdomain", "guides", "--json"],
      { key },
    );
    expect(changed.json().site.workspaceSiteUrl).toBe("https://guides.acme.agenticpages.test");
    expect(
      (await cli(["sites", "get", "handbook", "--json"], { key })).json().site.siteSubdomain,
    ).toBe("guides");
  });

  it("does not show another user's site", async () => {
    const a = await h.user();
    const b = await h.user();
    const made = (
      await cli(["sites", "create", "Mine", "--subdomain", "mine", "--json"], { key: a.key })
    ).json();
    const r = await cli(["sites", "get", made.site.id], { key: b.key });
    expect(r.code).toBe(4);
    expect(r.stderr).toMatch(/No such site/);
    const json = await cli(["sites", "delete", made.site.id, "--yes", "--json"], { key: b.key });
    expect(json.code).toBe(4);
    expect(json.json().error.status).toBe(404);
  });

  it("refuses admin commands for normal users", async () => {
    const { key } = await h.user();
    const r = await cli(["users", "list"], { key });
    expect(r.code).toBe(3);
    expect(r.stderr).toContain("Not allowed:");
    expect(r.stderr).toContain("admin");
    const admin = await h.user("admin@example.com");
    const ok = await cli(["users", "list", "--json"], { key: admin.key });
    expect(ok.code).toBe(0);
    expect(ok.json().users.length).toBeGreaterThan(0);
  });

  it("asks for --yes before destructive commands when there is no terminal", async () => {
    const { key } = await h.user();
    const made = (await cli(["sites", "create", "Throwaway", "--json"], { key })).json();
    const r = await cli(["sites", "delete", made.site.id], { key });
    expect(r.code).toBe(2);
    expect(r.stderr).toContain("--yes");
    const declined = await cli(["sites", "delete", made.site.id], {
      key,
      io: { stdinTTY: true, confirm: async () => false },
    });
    expect(declined.stderr).toContain("(cancelled)");
    expect((await cli(["sites", "delete", made.site.id, "--yes"], { key })).code).toBe(0);
  });
});

describe("account", () => {
  it("logs in with a key, saves it with mode 0600 and logs out", async () => {
    const { key, user } = await h.user();
    const r = await cli(["login", "--key", key]);
    expect(r.code).toBe(0);
    expect(r.stdout + r.stderr).not.toContain(key);
    const file = join(home, ".config", "agenticpages", "credentials.json");
    expect((await stat(file)).mode & 0o777).toBe(0o600);
    const me = await cli(["whoami", "--json"]);
    expect(me.json().user.email).toBe(user.email);
    expect((await cli(["logout"])).code).toBe(0);
    expect((await cli(["whoami"])).code).toBe(3);
  });

  it("rejects a key that does not work, without saving it", async () => {
    const r = await cli(["login", "--key", "ap_wrong"]);
    expect(r.code).toBe(3);
    await expect(stat(join(home, ".config", "agenticpages", "credentials.json"))).rejects.toThrow();
  });

  it("logs in with the device flow approved from another CLI", async () => {
    const { key, user } = await h.user();
    let approved = false;
    const errLines: string[] = [];
    const io = makeIo({
      stderr: (t) => void errLines.push(t),
      sleep: async () => {
        if (approved) return;
        const code = /\b([A-Z0-9]{4}-[A-Z0-9]{4})\b/.exec(errLines.join(""))?.[1];
        expect(code).toBeTruthy();
        const show = await cli(["connect", "device", "show", code!, "--json"], { key });
        expect(show.json().clientName).toContain("test-mac");
        expect((await cli(["connect", "device", "approve", code!], { key })).code).toBe(0);
        approved = true;
      },
    });
    const code = await runCli(["login"], io);
    expect(code).toBe(0);
    expect(io.out.join("") + errLines.join("")).toContain(user.email);
    expect((await cli(["whoami", "--json"])).json().user.email).toBe(user.email);
    expect((await cli(["connect", "list", "--json"], { key })).json().connections).toHaveLength(1);
    h.env.CLERK_SECRET_KEY = "fixture";
    const clerk = vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("Clerk offline"));
    try {
      expect((await cli(["whoami"])).code).toBe(0);
      const ban = {
        id: user.clerkId,
        updated_at: Date.now(),
        primary_email_address_id: "main",
        email_addresses: [{ id: "main", email_address: user.email }],
        first_name: null,
        last_name: null,
        image_url: null,
        banned: true,
        locked: false,
      };
      expect(await applyEvent(h.db, h.env, "user.updated", ban, ban.updated_at)).toBe("applied");
      expect((await cli(["whoami"])).code).toBe(3);
      expect(clerk).not.toHaveBeenCalled();
    } finally {
      clerk.mockRestore();
    }
  });

  it("reports health with status", async () => {
    const r = await cli(["status", "--json"]);
    expect(r.code).toBe(0);
    expect(r.json().status).toBe("ok");
  });

  it("prints the agent skill", async () => {
    const r = await cli(["skill"]);
    expect(r.code).toBe(0);
    expect(r.stdout).toContain("agenticpages");
  });

  it("creates, lists and revokes keys", async () => {
    const { key } = await h.user();
    const made = (await cli(["keys", "create", "ci", "--json"], { key })).json();
    expect(made.key ?? made.secret ?? made.apiKey).toBeTruthy();
    const list = (await cli(["keys", "list", "--json"], { key })).json();
    const ci = list.keys.find((k: { name: string }) => k.name === "ci");
    expect(ci).toBeTruthy();
    expect((await cli(["keys", "revoke", ci.id, "--yes"], { key })).code).toBe(0);
  });
});

it("confirms workspace changes and reads versioned bytes without overwriting local files", async () => {
  const auth = await h.user();
  const rename = ["workspaces", "update", "--subdomain", "my-team"];
  const rejected = await cli(rename, auth);
  expect(rejected.code).toBe(2);
  expect(rejected.stderr).toContain("24 hours");
  expect((await cli([...rename, "--confirm-subdomain", "another"], auth)).code).toBe(2);
  const logo =
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";
  await writeFile(join(home, "logo.png"), Buffer.from(logo, "base64"));
  const saved = await cli(
    [
      ...rename,
      "--confirm-subdomain",
      "my-team",
      "--header-logo",
      "logo.png",
      "--header-accent",
      "#123abc",
      "--json",
    ],
    auth,
  );
  expect(saved.json().workspace.settings).toMatchObject({
    headerLogo: `data:image/png;base64,${logo}`,
    headerAccent: "#123abc",
  });
  const created = (await cli(["sites", "create", "My deck", "--json"], auth)).json().site;
  const site = created.id;
  const updated = await cli(["sites", "update", site, "--no-header", "--json"], auth);
  expect(updated.json().site).toMatchObject({ role: "manage", headerEnabled: false });
  expect((await cli(["files", "upload", site, "0", "logo.png"], auth)).code).toBe(0);
  const read = ["files", "preview", site, "0", "logo.png", "--output", "saved.png", "--json"];
  expect((await cli(read, auth)).code).toBe(0);
  expect((await readFile(join(home, "saved.png"))).toString("base64")).toBe(logo);
  expect((await cli(read, auth)).code).not.toBe(0);
  expect(
    (
      await cli(
        ["files", "preview", site, "0", "logo.png", "--output", "private.png"],
        await h.user(),
      )
    ).code,
  ).toBe(4);
});

describe("page invitations", () => {
  it("changes comments independently, parses pasted emails, and enforces manager access", async () => {
    const { key } = await h.user();
    const site = (
      await cli(["sites", "create", "Invites", "--access", "private", "--json"], { key })
    ).json().site;
    const changed = await cli(["sites", "access", site.id, "--no-comments", "--json"], { key });
    expect(changed.json().site).toMatchObject({ commentsEnabled: false, accessLevel: "private" });
    const args = [
      "shares",
      "send",
      site.id,
      "a@example.org;b@example.org, a@example.org",
      "c@example.org",
      "--role",
      "view",
      "--json",
    ];
    expect((await cli(args, { key: (await h.user()).key })).code).not.toBe(0);
    const sent = (await cli(args, { key })).json();
    expect(sent.results).toHaveLength(3);
    expect(sent.results[0]).toMatchObject({
      email: "a@example.org",
      status: "sent",
      share: { role: "view" },
    });
  });
});

describe("sites, versions and files", () => {
  it("runs the step-by-step flow and serves the result", async () => {
    const { key } = await h.user();
    const created = await cli(
      ["sites", "create", "Docs", "--subdomain", "handbook", "--access", "public", "--json"],
      { key },
    );
    expect(created.code).toBe(0);
    const siteId = created.json().site.id;

    const listed = await cli(["sites", "list"], { key });
    expect(listed.stdout).toContain("handbook");

    // A site can be named by subdomain instead of id.
    expect((await cli(["sites", "get", "handbook", "--json"], { key })).json().site.id).toBe(
      siteId,
    );
    expect(
      (await cli(["sites", "update", "handbook", "--name", "Docs v2", "--json"], { key })).json()
        .site.name,
    ).toBe("Docs v2");

    expect(
      (await cli(["versions", "create", "handbook", "--json"], { key })).json().version.version,
    ).toBe(1);
    const dir = await folder({ "index.html": "<h1>v1</h1>", "about.html": "about" });
    const up = await cli(
      [
        "files",
        "upload",
        "handbook",
        "1",
        join(dir, "index.html"),
        join(dir, "about.html"),
        "--json",
      ],
      { key },
    );
    expect(up.code).toBe(0);
    const files = (await cli(["files", "list", "handbook", "1", "--json"], { key }))
      .json()
      .files.map((f: { path: string }) => f.path);
    expect(files.sort()).toEqual(["about.html", "index.html"]);
    expect(
      (await cli(["versions", "default-page", "handbook", "1", "about.html"], { key })).code,
    ).toBe(0);
    expect((await cli(["versions", "activate", "handbook", "1"], { key })).code).toBe(0);

    const page = await fetchHost(h, "handbook.agenticpages.test", "/");
    expect(page.status).toBe(200);
    expect(page.text).toContain("about");
    await addDomain(h, siteId, "docs.example.org");
    expect((await cli(["sites", "get", "handbook", "--quiet"], { key })).stdout.trim()).toBe(
      "https://docs.example.org",
    );
    expect((await cli(["sites", "get", "handbook", "--json"], { key })).json().site).toMatchObject({
      activeDomainUrl: "https://docs.example.org",
      hasHomePage: true,
    });

    expect(
      (
        await cli(["versions", "create", "handbook", "--base-version", "1", "--json"], { key })
      ).json().version.version,
    ).toBe(2);
    expect(
      (
        await cli(
          ["files", "transfer", "handbook", "2", "copy", "index.html", "docs/start.html", "--json"],
          { key },
        )
      ).json().version.fileCount,
    ).toBe(3);
    expect(
      (await cli(["files", "transfer", "handbook", "2", "move", "docs/", "pages/"], { key })).code,
    ).toBe(0);
    const listedFiles = await cli(["files", "list", "handbook", "2", "--json"], { key });
    expect(listedFiles.json().files[2]).toMatchObject({
      path: "pages/start.html",
      createdAt: expect.any(String),
      modifiedAt: expect.any(String),
    });
    expect((await cli(["files", "list", "handbook", "2"], { key })).stdout).toContain("MODIFIED");
    expect(
      (await cli(["files", "delete", "handbook", "1", "index.html", "--yes"], { key })).code,
    ).toBe(0);
    expect((await cli(["sites", "access", "handbook", "private"], { key })).code).toBe(0);
    expect((await fetchHost(h, "handbook.agenticpages.test", "/")).status).not.toBe(200);
  });

  it("publishes a folder in one step, reuses unchanged files and rolls back", async () => {
    const { key } = await h.user();
    const files: Record<string, string> = {
      "index.html": "<html><head></head><body>first</body></html>",
      ".env": "SECRET=1",
      "node_modules/x/index.js": "x",
    };
    for (let i = 0; i < 120; i++) files[`assets/file-${i}.txt`] = `file ${i}`;
    const dir = await folder(files);

    const first = await cli(
      ["publish", dir, "--subdomain", "launch", "--access", "public", "--json"],
      { key },
    );
    expect(first.code).toBe(0);
    const r1 = first.json();
    expect(r1).toMatchObject({
      created: true,
      version: { version: 1 },
      files: 121,
      uploaded: 121,
      reused: 0,
      activated: true,
    });
    expect(r1.url).toContain("launch.agenticpages.test");

    const site = await fetchHost(h, "launch.agenticpages.test", "/");
    expect(site.status).toBe(200);
    expect(site.text).toContain("first");
    expect((await fetchHost(h, "launch.agenticpages.test", "/assets/file-119.txt")).text).toBe(
      "file 119",
    );
    expect((await fetchHost(h, "launch.agenticpages.test", "/.env")).status).toBe(404);

    await writeFile(join(dir, "index.html"), "<html><head></head><body>second</body></html>");
    const second = await cli(["publish", dir, "--site", "launch", "--json"], { key });
    expect(second.code).toBe(0);
    expect(second.json()).toMatchObject({
      created: false,
      version: { version: 2 },
      uploaded: 1,
      reused: 120,
    });
    expect((await fetchHost(h, "launch.agenticpages.test", "/")).text).toContain("second");

    const back = await cli(["versions", "rollback", "launch", "--json"], { key });
    expect(back.code).toBe(0);
    expect((await fetchHost(h, "launch.agenticpages.test", "/")).text).toContain("first");

    const versions = (await cli(["versions", "list", "launch", "--json"], { key })).json();
    expect(versions.activeVersion).toBe(1);
    // Version 0 is the placeholder every new site starts with.
    expect(versions.versions.map((v: { version: number }) => v.version)).toEqual([2, 1, 0]);
    const none = await cli(["versions", "rollback", "launch"], { key });
    expect(none.code).toBe(1);
    expect(none.stderr).toContain("(no_earlier_version)");
  });

  it("publishes without activating and stops another user from publishing to the site", async () => {
    const a = await h.user();
    const b = await h.user();
    const dir = await folder({ "index.html": "hi" });
    const r = (
      await cli(["publish", dir, "--subdomain", "quiet", "--no-activate", "--json"], { key: a.key })
    ).json();
    expect(r.activated).toBe(false);
    expect((await fetchHost(h, "quiet.agenticpages.test", "/")).status).not.toBe(200);
    const denied = await cli(["publish", dir, "--site", r.site.id], { key: b.key });
    expect(denied.code).toBe(4);
    expect(denied.stderr).toMatch(/No such site/);
  });

  it("creates the site from --site the first time, then updates it, and never creates from an id", async () => {
    const { key } = await h.user();
    const dir = await folder({ "index.html": "<p>one</p>" });
    const first = (await cli(["publish", dir, "--site", "my-site", "--json"], { key })).json();
    expect(first).toMatchObject({
      created: true,
      version: { version: 1 },
      url: expect.stringContaining("my-site.agenticpages.test"),
    });
    const again = (await cli(["publish", dir, "--site", "my-site", "--json"], { key })).json();
    expect(again).toMatchObject({
      created: false,
      version: { version: 2 },
      uploaded: 0,
      reused: 1,
    });
    expect(again.site.id).toBe(first.site.id);
    expect((await cli(["publish", dir, "--site", "st_doesnotexist0000"], { key })).code).toBe(4);
    expect(
      (await cli(["publish", dir, "--site", "my-site", "--subdomain", "x-y-z"], { key })).code,
    ).toBe(2);
    // Someone else's address is not taken over.
    const other = await h.user();
    const taken = await cli(["publish", dir, "--site", "my-site"], { key: other.key });
    expect(taken.code).toBe(1);
    expect(taken.stderr).toContain("(name_taken)");
  });

  it("updates your site when --name or --subdomain is run again, but never someone else's", async () => {
    const { key } = await h.user();
    const dir = await folder({ "index.html": "<p>one</p>" });
    const first = (await cli(["publish", dir, "--name", "again-site", "--json"], { key })).json();
    expect(first).toMatchObject({ created: true, version: { version: 1 } });
    const again = (await cli(["publish", dir, "--name", "again-site", "--json"], { key })).json();
    expect(again).toMatchObject({ created: false, version: { version: 2 } });
    expect(again.site.id).toBe(first.site.id);
    const sub = (
      await cli(
        [
          "publish",
          dir,
          "--subdomain",
          first.site.url.replace(/^https?:\/\//, "").split(".")[0],
          "--json",
        ],
        { key },
      )
    ).json();
    expect(sub.site.id).toBe(first.site.id);
    const other = await h.user();
    const taken = await cli(["publish", dir, "--name", "again-site"], { key: other.key });
    expect(taken.code).toBe(1);
    expect(taken.stderr).toContain("(name_taken)");
  });

  it("prints human tables by default and JSON with --json", async () => {
    const { key } = await h.user();
    await cli(["sites", "create", "Table", "--subdomain", "table"], { key });
    const human = await cli(["sites", "list"], { key });
    expect(human.stdout).toMatch(/^ID\s+/m);
    expect(human.stdout).not.toContain("\u001B[");
    const json = await cli(["sites", "list", "--json"], { key });
    expect(Array.isArray(json.json().sites)).toBe(true);
  });
});

describe("domains and analytics", () => {
  it("lists domains and reads analytics", async () => {
    const { key } = await h.user();
    await cli(["sites", "create", "Dom", "--subdomain", "dom"], { key });
    expect((await cli(["analytics", "weekly", "dom", "--json"], { key })).code).toBe(0);
    expect((await cli(["domains", "available", "--json"], { key })).code).toBe(0);
    expect((await cli(["domains", "list", "dom", "--json"], { key })).code).toBe(0);
    expect((await cli(["injection", "get", "dom"], { key })).code).toBe(2);
    expect((await cli(["approvals", "list"], { key })).code).toBe(2);
  });
});

describe("scripting: --quiet, confirmations and exit codes", () => {
  it("prints only the essential value with --quiet", async () => {
    const { key } = await h.user();
    const made = await cli(["sites", "create", "Quiet", "--subdomain", "quiet-one", "--quiet"], {
      key,
    });
    expect(made.code).toBe(0);
    expect(made.stdout).toMatch(/^st_[A-Za-z0-9]+\n$/);
    await cli(["sites", "create", "Other", "--subdomain", "quiet-two"], { key });
    const list = await cli(["sites", "list", "-q"], { key });
    expect(list.stdout.trim().split("\n")).toHaveLength(2);
    expect(list.stdout).not.toMatch(/ID|NAME/);
    // Plain actions print nothing at all.
    const updated = await cli(["sites", "update", "quiet-one", "--name", "Renamed", "-q"], { key });
    expect(updated).toMatchObject({ code: 0, stdout: "", stderr: "" });
    // --json wins over --quiet.
    expect(
      (await cli(["sites", "get", "quiet-one", "--json", "--quiet"], { key })).json().site.name,
    ).toBe("Renamed");

    const dir = await folder({ "index.html": "<p>q</p>" });
    const pub = await cli(["publish", dir, "--site", "quiet-three", "--quiet"], { key });
    expect(pub.code).toBe(0);
    expect(pub.stdout.trim()).toMatch(/^https?:\/\/quiet-three\.agenticpages\.test/);
    expect(pub.stderr).toBe("");
  });

  it("never asks on a pipe: every destructive command needs --yes", async () => {
    const { key } = await h.user();
    await cli(["sites", "create", "Conf", "--subdomain", "conf"], { key });
    const dir = await folder({ "index.html": "x" });
    await cli(["publish", dir, "--site", "conf"], { key });
    const asked: string[] = [];
    for (const argv of [
      ["files", "delete", "conf", "1", "index.html"],
      ["sites", "delete", "conf"],
      ["keys", "revoke", "ak_x"],
      ["connect", "remove", "ak_x"],
    ]) {
      const r = await cli(argv, { key, io: { confirm: async (q) => (asked.push(q), true) } });
      expect(r.code, argv.join(" ")).toBe(2);
      expect(r.stderr).toContain("--yes");
    }
    expect(asked).toEqual([]);
    expect(
      (await cli(["files", "list", "conf", "1", "--json"], { key })).json().files,
    ).toHaveLength(1);
    // On a terminal the question is asked, and yes goes ahead.
    const ok = await cli(["files", "delete", "conf", "1", "index.html"], {
      key,
      io: { stdinTTY: true, confirm: async () => true },
    });
    expect(ok.code).toBe(0);
  });

  it("uses exit 3 for auth, 4 for not found, 1 for other errors and 0 for success", async () => {
    const { key } = await h.user();
    expect((await cli(["sites", "list"])).code).toBe(3);
    expect((await cli(["sites", "get", "st_doesnotexist0000"], { key })).code).toBe(4);
    expect((await cli(["sites", "get", "no-such-site"], { key })).code).toBe(4);
    expect((await cli(["users", "list"], { key })).code).toBe(3);
    await cli(["sites", "create", "Dup", "--subdomain", "dup-name"], { key });
    expect((await cli(["sites", "create", "Dup", "--subdomain", "dup-name"], { key })).code).toBe(
      1,
    );
    expect((await cli(["sites", "list"], { key })).code).toBe(0);
  });
});

describe("publish: dry run, ignore file, progress and safe reruns", () => {
  it("shows what would change without changing anything", async () => {
    const { key } = await h.user();
    const dir = await folder({ "index.html": "<p>1</p>", "a.css": "a{}" });
    const planned = await cli(["publish", dir, "--site", "dry", "--dry-run", "--json"], { key });
    expect(planned.code).toBe(0);
    expect(planned.json()).toMatchObject({
      dryRun: true,
      site: null,
      createSite: { name: "dry", subdomain: "dry" },
      files: 2,
      upload: 2,
      unchanged: 0,
      defaultPage: "index.html",
      checkedWithServer: true,
    });
    expect((await cli(["sites", "list", "--json"], { key })).json().sites).toHaveLength(0);

    await cli(["publish", dir, "--site", "dry", "--access", "public"], { key });
    await writeFile(join(dir, "index.html"), "<p>2</p>");
    await writeFile(join(dir, "new.txt"), "new");
    const d = (await cli(["publish", dir, "--site", "dry", "--dry-run", "--json"], { key })).json();
    expect(d).toMatchObject({
      comparedWith: 1,
      files: 3,
      upload: 2,
      unchanged: 1,
      createSite: null,
    });
    expect(
      Object.fromEntries(d.paths.map((p: { path: string; status: string }) => [p.path, p.status])),
    ).toEqual({ "a.css": "unchanged", "index.html": "changed", "new.txt": "new" });
    const versions = (await cli(["versions", "list", "dry", "--json"], { key })).json();
    expect(versions.versions.map((v: { version: number }) => v.version)).toEqual([1, 0]);
    expect((await fetchHost(h, "dry.agenticpages.test", "/")).text).toContain("1");

    const human = await cli(["publish", dir, "--site", "dry", "--dry-run"], { key });
    expect(human.stdout).toContain("Dry run: nothing was changed.");
    expect(human.stdout).toMatch(/changed\s+index\.html/);
    // Without a key only the local checks run.
    const offline = await cli(["publish", dir, "--dry-run", "--json"]);
    expect(offline.code).toBe(0);
    expect(offline.json()).toMatchObject({
      checkedWithServer: false,
      site: null,
      createSite: null,
      upload: 3,
    });
    // A wrong --default-page is a usage error before anything is sent.
    expect(
      (await cli(["publish", dir, "--site", "dry", "--default-page", "missing.html"], { key }))
        .code,
    ).toBe(2);
  });

  it("leaves out what .agenticpagesignore lists", async () => {
    const { key } = await h.user();
    const dir = await folder({
      ".agenticpagesignore": "# build leftovers\n*.log\n!keep.log\ndrafts/\n/secret.txt\n",
      "index.html": "hi",
      "debug.log": "x",
      "keep.log": "kept",
      "drafts/post.html": "draft",
      "secret.txt": "s",
      "docs/secret.txt": "not anchored here",
    });
    const r = (
      await cli(["publish", dir, "--site", "ignored", "--access", "public", "--json"], { key })
    ).json();
    expect(r).toMatchObject({ files: 3, ignored: 3 });
    const paths = (await cli(["files", "list", "ignored", "1", "--json"], { key }))
      .json()
      .files.map((f: { path: string }) => f.path)
      .sort();
    expect(paths).toEqual(["docs/secret.txt", "index.html", "keep.log"]);
    expect((await fetchHost(h, "ignored.agenticpages.test", "/.agenticpagesignore")).status).toBe(
      404,
    );
  });

  it("draws a progress line only when stderr is a terminal", async () => {
    const { key } = await h.user();
    const files: Record<string, string> = {};
    for (let i = 0; i < 10; i++) files[`f${i}.txt`] = `f${i}`;
    const dir = await folder(files);
    const piped = await cli(["publish", dir, "--site", "piped"], { key });
    expect(piped.stderr).not.toContain("\r");
    const tty = await cli(["publish", dir, "--site", "tty-one"], { key, io: { stderrTTY: true } });
    expect(tty.code).toBe(0);
    expect(tty.stderr).toContain("\r\u001B[2KHashing");
    const quiet = await cli(["publish", dir, "--site", "tty-two", "--quiet"], {
      key,
      io: { stderrTTY: true },
    });
    expect(quiet.stderr).toBe("");
  });

  it("drains the queue after an early failure and reuses the successful files on rerun", async () => {
    const { key } = await h.user();
    const files: Record<string, string> = { "index.html": "<p>home</p>" };
    for (let i = 0; i < 16; i++) files[`z${i}.txt`] = `z${i}`;
    files["app.js"] = "the one that fails";
    const dir = await folder(files);
    let puts = 0;
    const flaky = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input instanceof Request ? input.url : input);
      if ((init?.method ?? "GET") === "PUT" && url.includes("/files/")) {
        puts++;
        if (url.includes("app.js")) {
          return new Response(
            JSON.stringify({ error: { code: "bad_request", message: "broken" } }),
            { status: 400, headers: { "content-type": "application/json" } },
          );
        }
      }
      return serverFetch(input, init);
    }) as typeof fetch;
    const first = await cli(["publish", dir, "--subdomain", "rerun", "--access", "public"], {
      key,
      io: { fetch: flaky },
    });
    expect(first.code).toBe(1);
    expect(first.stderr).toContain("Uploading app.js failed");
    expect(first.stderr).toMatch(/--site st_/);
    expect(puts).toBe(18);
    expect((await fetchHost(h, "rerun.agenticpages.test", "/")).status).not.toBe(200);

    const again = await cli(["publish", dir, "--site", "rerun", "--json"], { key });
    expect(again.code).toBe(0);
    expect(again.json()).toMatchObject({
      created: false,
      files: 18,
      uploaded: 1,
      reused: 17,
      activated: true,
    });
    expect((await fetchHost(h, "rerun.agenticpages.test", "/app.js")).text).toBe(
      "the one that fails",
    );
  });

  it("retries app.js three times without resending successful files or publishing early", async () => {
    const { key } = await h.user();
    const dir = await folder({ "app.js": "app()", "index.html": "home", "site.css": "body{}" });
    let attempts = 0;
    let otherPuts = 0;
    let activatedAt = 0;
    const flaky = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const path = new URL(input instanceof Request ? input.url : input).pathname;
      if (init?.method === "PUT" && path.includes("/files/")) {
        if (path.endsWith("/app.js")) {
          if (++attempts <= 3) return new Response(null, { status: 503 });
        } else otherPuts++;
      }
      if (path.endsWith("/active-version")) activatedAt = attempts;
      return serverFetch(input, init);
    }) as typeof fetch;
    const result = await cli(["publish", dir, "--subdomain", "retry-file", "--access", "public"], {
      key,
      io: { fetch: flaky },
    });
    expect(result.code).toBe(0);
    expect({ attempts, otherPuts, activatedAt }).toEqual({
      attempts: 4,
      otherPuts: 2,
      activatedAt: 4,
    });
  });

  it("retries rate-limited requests, waiting as long as Retry-After says", async () => {
    const { key } = await h.user();
    const waits: number[] = [];
    let limited = 0;
    const busy = (async (input: RequestInfo | URL, init?: RequestInit) => {
      if (limited < 2) {
        limited++;
        return new Response("{}", {
          status: 429,
          headers: { "retry-after": "3", "content-type": "application/json" },
        });
      }
      return serverFetch(input, init);
    }) as typeof fetch;
    const r = await cli(["sites", "list", "--json"], {
      key,
      io: { fetch: busy, sleep: async (ms) => void waits.push(ms) },
    });
    expect(r.code).toBe(0);
    expect(waits).toEqual([3000, 3000]);
    expect(r.stderr).toContain("Rate limited; retrying in 3.0 s");
  });
});

describe("doctor and completion", () => {
  /** Adds the Date header a real server sends, `offsetMs` away from the CLI's clock. */
  const dated = (offsetMs: number) =>
    (async (input: RequestInfo | URL, init?: RequestInit) => {
      const res = await serverFetch(input, init);
      const headers = new Headers(res.headers);
      headers.set("date", new Date(Date.now() + offsetMs).toUTCString());
      return new Response(res.body, { status: res.status, headers });
    }) as typeof fetch;

  it("passes on a good setup", async () => {
    const { key, user } = await h.user();
    const r = await cli(["doctor", "--json"], { key, io: { fetch: dated(0) } });
    expect(r.code).toBe(0);
    const d = r.json();
    expect(d.ok).toBe(true);
    expect(
      Object.fromEntries(d.checks.map((c: { name: string; status: string }) => [c.name, c.status])),
    ).toEqual({ node: "ok", api: "ok", clock: "ok", key: "ok" });
    expect(JSON.stringify(d)).toContain(user.email);
    expect(JSON.stringify(d)).not.toContain(key);
  });

  it("fails on an old Node.js, a rejected key or a wrong clock, and prints one JSON document", async () => {
    const r = await cli(["doctor", "--json"], {
      key: "ap_not_a_real_key",
      io: { fetch: dated(-10 * 60_000), nodeVersion: "18.19.0" },
    });
    expect(r.code).toBe(1);
    const d = r.json();
    expect(d.ok).toBe(false);
    const status = Object.fromEntries(
      d.checks.map((c: { name: string; status: string }) => [c.name, c.status]),
    );
    expect(status).toMatchObject({ node: "fail", api: "ok", clock: "fail", key: "fail" });
    const warn = (await cli(["doctor", "--json"], { io: { fetch: dated(60_000) } })).json();
    expect(warn.checks.find((c: { name: string }) => c.name === "clock").status).toBe("warn");
    expect(warn.checks.find((c: { name: string }) => c.name === "key")).toMatchObject({
      status: "warn",
      detail: "Not signed in",
    });
    const human = await cli(["doctor"], { io: { fetch: dated(0) } });
    expect(human.code).toBe(0);
    expect(human.stdout).toContain("agenticpages login");
  });

  it("prints completion scripts and rejects unknown shells", async () => {
    for (const shell of ["bash", "zsh", "fish"]) {
      const r = await cli(["completion", shell]);
      expect(r.code, shell).toBe(0);
      expect(r.stdout).toContain("publish");
    }
    expect((await cli(["completion", "powershell"])).code).toBe(2);
    expect((await cli(["completion", "bash", "--json"])).json().script).toContain(
      "complete -o bashdefault",
    );
  });
});

it("shows dashboard and page devices and paginates visitor activity with the same permissions as the API", async () => {
  const { key } = await h.user();
  const other = await h.user();
  const ws = (await h.call("POST", "/api/workspaces", { key, json: { name: "Studio" } })).data
    .workspace;
  const site = (
    await h.call("POST", "/api/sites", {
      key,
      json: { name: "Proposal", workspaceId: ws.id, accessLevel: "private" },
    })
  ).data.site;
  const email = "reader+studio@example.org";
  await h.call("POST", `/api/sites/${site.id}/shares/send`, {
    key,
    json: { emails: [email] },
  });
  const filters = ["--workspace", ws.id, "--site", site.id, "--days", "7"];
  const timeline = ["visitors", "timeline", email, ...filters, "--limit", "1"];
  const devices = [
    "analytics",
    "devices",
    ...filters,
    "--visitor",
    email,
    "--source",
    "viewer",
    "--kind",
    site.kind,
  ];
  const page = ["sites", "devices", site.id, "--days", "7"];
  const first = await cli([...timeline, "--json"], { key });
  expect(first.code, first.stderr).toBe(0);
  expect(first.json().items[0].type).toBe("email_sent");
  const last = await cli([...timeline, "--cursor", first.json().nextCursor], { key });
  expect(last.stdout).toContain("Invited");
  for (const args of [devices, page]) {
    const result = await cli([...args, "--json"], { key });
    expect(result.code, result.stderr).toBe(0);
    expect(result.json()).toMatchObject({
      days: 7,
      source: "viewer",
      items: expect.arrayContaining([{ device: "Mobile", views: 0, clicks: null, sessions: null }]),
    });
    expect((await cli(args, { key })).stdout).toContain("Desktop");
  }
  for (const args of [devices, page, timeline]) {
    expect((await cli(args, { key: other.key })).code).not.toBe(0);
  }
});

it("gets only the requested site statistics and keeps editor permissions", async () => {
  const { key } = await h.user();
  const other = await h.user();
  const site = (
    await h.call("POST", "/api/sites", { key, json: { name: "Reports", accessLevel: "private" } })
  ).data.site;
  const command = ["sites", "stats", site.id];
  const stats = (...args: string[]) => cli([...command, ...args], { key });
  const traffic = await stats("--section", "traffic", "--days", "7", "--json");
  expect(traffic.code, traffic.stderr).toBe(0);
  expect(traffic.json().daily).toHaveLength(7);
  expect(traffic.json()).not.toHaveProperty("readers");
  const readers = await stats("--section", "readers", "--limit", "2", "--json");
  expect(readers.json()).toEqual({ days: 30, readers: [], nextCursor: null });
  expect((await stats("--section", "readers")).stdout).toContain("No readers");
  expect((await stats("--section", "traffic")).stdout).toContain("views");
  expect((await stats("--json")).json()).toMatchObject({ readers: [], totals: { views: 0 } });
  for (const args of [
    ["--section", "invalid"],
    ["--section", "traffic", "--cursor", "other"],
    ["--section", "readers", "--limit", "26"],
  ]) {
    expect((await stats(...args)).code).toBe(2);
  }
  for (const section of ["readers", "traffic"]) {
    expect((await cli([...command, "--section", section], other)).code).not.toBe(0);
  }
});
