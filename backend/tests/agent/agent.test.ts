import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { COMPOSITE_TOOLS } from "../../lib/agent/composite/composite-tools";
import { buildInstallScript } from "../../lib/agent/install";
import { buildSkill } from "../../lib/agent/skill";
import type { ApiRequest, ApiResult } from "../../lib/agent/tool-types";
import { listOperations } from "../../lib/helpers/list-operations";
import { makeHarness } from "../support/helpers";
import { required } from "../support/required";
import { toolText, toolOutput } from "./tool-output";

const APEX = "agenticpages.test";
const APP = "app.agenticpages.test";

const rpc = (method: string, params?: unknown, id: number | string = 1) => ({
  jsonrpc: "2.0",
  id,
  method,
  ...(params === undefined ? {} : { params }),
});

async function mcp(h: ReturnType<typeof makeHarness>, body: unknown, key?: string, host = APP) {
  return h.post("/mcp", { key, json: body, host });
}

/** Error bodies carry a per-request id; compare everything else. */
function withoutRequestId(input: unknown): Record<string, unknown> {
  const body = toolOutput.failure.parse(input);
  return { ...body, error: { ...body.error, requestId: undefined } };
}

describe("llms.txt", () => {
  it("serves the llmstxt.org layout with the real links", async () => {
    const h = makeHarness();
    const res = await h.get("/llms.txt", { host: APEX });
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("text/plain");
    expect(res.headers.get("cache-control")).toBe("public, max-age=300");
    const text = res.body("text");
    expect(text.startsWith("# AgenticPages")).toBe(true);
    for (const link of [
      "https://agenticpages.test/docs",
      "https://agenticpages.test/docs/api-reference",
      "https://agenticpages.test/skill.md",
      "https://agenticpages.test/api/openapi.json",
      "https://agenticpages.test/mcp",
      "https://agenticpages.test/install.sh",
      "https://app.agenticpages.test/keys",
    ]) {
      expect(text).toContain(link);
    }
    expect(text).toContain("agenticpages login");
    expect(text).toContain("curl");
  });

  it("is served on the app host too", async () => {
    const h = makeHarness();
    expect((await h.get("/llms.txt", { host: APP })).status).toBe(200);
  });

  it("llms-full.txt lists every operation with its CLI command", async () => {
    const h = makeHarness();
    const res = await h.get("/llms-full.txt", { host: APEX });
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("public, max-age=300");
    const text = res.body("text");
    expect(text).toContain("POST /api/sites");
    expect(text).toContain("sites create");
    expect(text).toContain("GET /api/sites/{id}");
    // Every user operation is in there.
    for (const op of listOperations(h.api).filter((o) => o.access === "user")) {
      expect(text).toContain(`${op.method.toUpperCase()} ${op.path}`);
    }
  });
});

describe("skill", () => {
  it("has the frontmatter an agent runtime reads", async () => {
    const h = makeHarness();
    for (const path of ["/skill.md", "/.well-known/skill.md"]) {
      const res = await h.get(path, { host: APEX });
      expect(res.status).toBe(200);
      expect(res.headers.get("content-type")).toContain("text/markdown");
      const text = res.body("text");
      const match = /^---\nname: agenticpages\ndescription: (.+)\n---\n/.exec(text);
      expect(match, path).not.toBeNull();
      expect(match![1]!.length).toBeGreaterThan(40);
      expect(text).toContain("agenticpages publish");
      expect(text).toContain("rollback");
      expect(text).toContain("https://app.agenticpages.test/keys");
    }
  });

  it("is a pure builder: the same text without any Worker", () => {
    expect(buildSkill()).toContain("name: agenticpages");
    expect(
      buildSkill({
        publicUrl: "https://x.example",
        appUrl: "https://app.x.example",
        baseDomain: "x.example",
      }),
    ).toContain("https://x.example/install.sh");
  });
});

describe("CLI install files", () => {
  it("install.sh is valid POSIX shell and never uses sudo", () => {
    const script = buildInstallScript();
    expect(script.startsWith("#!/bin/sh")).toBe(true);
    expect(script).not.toMatch(/^\s*sudo\b/m);
    const dir = mkdtempSync(join(tmpdir(), "ap-install-"));
    const file = join(dir, "install.sh");
    writeFileSync(file, script);
    expect(() => execFileSync("sh", ["-n", file])).not.toThrow();
    expect(script).toContain("20");
    expect(script).toContain("agenticpages.mjs");
  });

  it("serves install.sh from the built-in copy when the assets have none", async () => {
    const h = makeHarness();
    const res = await h.get("/install.sh", { host: APEX });
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("text/x-shellscript");
    expect(res.headers.get("cache-control")).toBe("public, max-age=300");
    expect(res.data).toContain("#!/bin/sh");
  });

  it("serves the files from ASSETS with the right headers", async () => {
    const seen: string[] = [];
    const ASSETS = {
      fetch: async (req: Request) => {
        const path = new URL(req.url).pathname;
        seen.push(path);
        if (path === "/_cli/install.sh") {
          return new Response("#!/bin/sh\necho from-assets\n", {
            headers: { "content-type": "application/octet-stream" },
          });
        }
        if (path === "/_cli/agenticpages.mjs") {
          return new Response("console.log('cli')", {
            headers: { "content-type": "application/octet-stream" },
          });
        }
        return new Response("nope", { status: 404 });
      },
    } as unknown as Fetcher;
    const h = makeHarness({ ASSETS });
    const sh = await h.get("/install.sh", { host: APEX });
    expect(sh.data).toContain("from-assets");
    expect(sh.headers.get("content-type")).toBe("text/x-shellscript; charset=utf-8");
    const js = await h.get("/cli/agenticpages.mjs", { host: APEX });
    expect(js.status).toBe(200);
    expect(js.headers.get("content-type")).toBe("text/javascript; charset=utf-8");
    expect(js.data).toBe("console.log('cli')");
    expect(seen).toContain("/_cli/agenticpages.mjs");
    const list = await h.get("/cli/", { host: APEX });
    expect(list.status).toBe(200);
    expect(list.field("install")).toBe("curl -fsSL https://agenticpages.test/install.sh | sh");
    expect(list.body("cli").files.every((f) => f.available)).toBe(true);
  });

  it("answers a clear 404 when the CLI bundle is missing, also when assets answer with a page", async () => {
    for (const ASSETS of [
      undefined,
      {
        fetch: async () =>
          new Response("<html></html>", { headers: { "content-type": "text/html" } }),
      } as unknown as Fetcher,
    ]) {
      const h = makeHarness(ASSETS ? { ASSETS } : {});
      const res = await h.get("/cli/agenticpages.mjs", { host: APEX });
      expect(res.status).toBe(404);
      expect(res.data).toMatchObject({ error: { code: "cli_not_available" } });
      const list = await h.get("/cli", { host: APEX });
      const bundle = list.body("cli").files.find((f) => f.name === "agenticpages.mjs");
      expect(bundle?.available).toBe(false);
    }
  });
});

describe("MCP protocol", () => {
  it("initialize negotiates the protocol version and needs no key", async () => {
    const h = makeHarness();
    for (const version of ["2025-06-18", "2025-03-26"]) {
      const res = await mcp(
        h,
        rpc("initialize", {
          protocolVersion: version,
          capabilities: {},
          clientInfo: { name: "t", version: "1" },
        }),
      );
      expect(res.status).toBe(200);
      expect(res.data).toMatchObject({
        jsonrpc: "2.0",
        id: 1,
        result: {
          protocolVersion: version,
          serverInfo: { name: "agenticpages" },
          capabilities: { tools: {} },
        },
      });
    }
    const unknown = await mcp(h, rpc("initialize", { protocolVersion: "1999-01-01" }));
    expect(unknown.body("protocol").result.protocolVersion).toBe("2025-06-18");
  });

  it("answers ping and returns 202 for notifications", async () => {
    const h = makeHarness();
    expect((await mcp(h, rpc("ping"))).data).toEqual({ jsonrpc: "2.0", id: 1, result: {} });
    const note = await mcp(h, { jsonrpc: "2.0", method: "notifications/initialized" });
    expect(note.status).toBe(202);
    expect(note.data).toBe("");
  });

  it("handles a batch and drops the notifications from it", async () => {
    const h = makeHarness();
    const res = await mcp(h, [
      rpc("ping", undefined, 1),
      { jsonrpc: "2.0", method: "notifications/initialized" },
      rpc("ping", undefined, "b"),
    ]);
    expect(res.status).toBe(200);
    expect(res.body("batch").map((r) => r.id)).toEqual([1, "b"]);
  });

  it("rejects invalid JSON and invalid JSON-RPC", async () => {
    const h = makeHarness();
    const bad = await h.post("/mcp", {
      body: "{not json",
      headers: { "content-type": "application/json" },
    });
    expect(bad.status).toBe(400);
    expect(bad.body("rpcError").error.code).toBe(-32_700);
    const notRpc = await mcp(h, { hello: "world" });
    expect(notRpc.body("rpcError").error.code).toBe(-32_600);
    const noMethod = await mcp(h, rpc("does/not/exist"));
    expect(noMethod.body("rpcError").error.code).toBe(-32_601);
    const empty = await mcp(h, []);
    expect(empty.status).toBe(400);
    const wrongVersion = await h.post("/mcp", {
      json: rpc("ping"),
      headers: { "mcp-protocol-version": "2020-01-01" },
    });
    expect(wrongVersion.status).toBe(400);
  });

  it("GET and DELETE are 405 with an Allow header; preflight works", async () => {
    const h = makeHarness();
    for (const method of ["GET", "DELETE"]) {
      const res = await h.call(method, "/mcp", { host: APEX });
      expect(res.status).toBe(405);
      expect(res.headers.get("allow")).toBe("POST, OPTIONS");
    }
    const pre = await h.call("OPTIONS", "/mcp", {
      headers: {
        origin: "https://client.example",
        "access-control-request-method": "POST",
        "access-control-request-headers": "authorization,content-type",
      },
    });
    expect(pre.status).toBe(204);
    expect(pre.headers.get("access-control-allow-origin")).toBe("*");
    expect(pre.headers.get("access-control-allow-headers")?.toLowerCase()).toContain(
      "authorization",
    );
  });
});

describe("MCP tools", () => {
  it("lists tools without a key: composites first, generated ones as snake_case, no secrets", async () => {
    const h = makeHarness();
    const res = await mcp(h, rpc("tools/list"));
    const { tools } = toolOutput.tools.parse(res.data).result;
    const names = tools.map((t) => t.name);
    for (const t of COMPOSITE_TOOLS) expect(names).toContain(t.name);
    expect(new Set(names).size).toBe(names.length);
    expect(names).toContain("create_site");
    expect(names).toContain("update_site");
    for (const hidden of [
      "create_api_key",
      "approve_device_connect",
      "receive_clerk_webhook",
      "exchange_session",
    ]) {
      expect(names).not.toContain(hidden);
    }
    for (const t of tools) {
      expect(t.inputSchema.type).toBe("object");
      expect(t.description.length).toBeGreaterThan(0);
      expect(JSON.stringify(t.inputSchema)).not.toContain("$ref");
    }
    const create = tools.find((t) => t.name === "create_site")!;
    expect(Object.keys(required(create.inputSchema.properties))).toEqual(
      expect.arrayContaining(["name", "subdomain", "description"]),
    );
  });

  it("tools/call without a key is an MCP error that says how to get one", async () => {
    const h = makeHarness();
    const res = await mcp(h, rpc("tools/call", { name: "list_sites", arguments: {} }));
    expect(res.status).toBe(200);
    expect(res.body("rpcError").error.code).toBe(-32_001);
    expect(res.body("rpcError").error.message).toContain("agenticpages login");
    expect(res.body("rpcError").error.message).toContain("https://app.agenticpages.test/keys");
  });

  it("a key that is not valid gets 401 with WWW-Authenticate, even for tools/list", async () => {
    const h = makeHarness();
    for (const key of [`ap_${"0".repeat(40)}`, "not-a-key"]) {
      const res = await mcp(h, rpc("tools/list"), key);
      expect(res.status).toBe(401);
      expect(res.headers.get("www-authenticate")).toMatch(/^Bearer/);
    }
  });

  it("an unknown tool is an invalid-params error", async () => {
    const h = makeHarness();
    const { key } = await h.user();
    const res = await mcp(h, rpc("tools/call", { name: "nope", arguments: {} }), key);
    expect(res.body("rpcError").error.code).toBe(-32_602);
  });

  it("creates and lists a site with a real key; the REST API sees the same site", async () => {
    const h = makeHarness();
    const { key, user } = await h.user();
    const made = await mcp(
      h,
      rpc("tools/call", {
        name: "create_site",
        arguments: { name: "Agent Made", description: "from mcp" },
      }),
      key,
    );
    expect(made.body("rpc").result.isError).toBe(false);
    const site = toolOutput.site.parse(toolText(made)).site;
    expect(site).toMatchObject({ name: "Agent Made", subdomain: "agent-made", ownerId: user.id });
    expect(toolOutput.structured.parse(made.data).result.structuredContent.site.id).toBe(site.id);

    const list = toolText(
      await mcp(h, rpc("tools/call", { name: "list_sites", arguments: {} }), key),
    );
    expect(toolOutput.sites.parse(list).sites.map((s) => s.id)).toEqual([site.id]);
    const rest = await h.get(`/api/sites/${site.id}`, { key });
    expect(rest.field("site").id).toBe(site.id);
  });

  it("get_site finds a site by name, address or id", async () => {
    const h = makeHarness();
    const { key } = await h.user();
    const site = (await h.post("/api/sites", { key, json: { name: "Find Me" } })).field("site");
    for (const ref of [site.id, "find-me", "Find Me"]) {
      const res = await mcp(
        h,
        rpc("tools/call", { name: "get_site", arguments: { site: ref } }),
        key,
      );
      expect(res.body("rpc").result.isError).toBe(false);
      expect(toolOutput.site.parse(toolText(res)).site.id).toBe(site.id);
      expect(toolOutput.versions.parse(toolText(res)).versions.map((v) => v.version)).toEqual([0]);
    }
    const missing = await mcp(
      h,
      rpc("tools/call", { name: "get_site", arguments: { site: "nothing-here" } }),
      key,
    );
    expect(missing.body("rpc").result.isError).toBe(true);
    expect(toolOutput.failure.parse(toolText(missing)).error.code).toBe("not_found");
  });

  it("a permission failure through MCP is the REST failure", async () => {
    const h = makeHarness();
    const owner = await h.user("owner@example.com");
    const other = await h.user("other@example.com");
    const site = (await h.post("/api/sites", { key: owner.key, json: { name: "Mine" } })).field(
      "site",
    );

    const rest = await h.patch(`/api/sites/${site.id}`, {
      key: other.key,
      json: { name: "Taken over" },
    });
    expect(rest.status).toBeGreaterThanOrEqual(403);
    const viaMcp = await mcp(
      h,
      rpc("tools/call", { name: "update_site", arguments: { id: site.id, name: "Taken over" } }),
      other.key,
    );
    expect(viaMcp.body("rpc").result.isError).toBe(true);
    expect(withoutRequestId(toolText(viaMcp))).toEqual(withoutRequestId(rest.data));

    // An admin-only listing is refused the same way.
    const restAll = await h.get("/api/sites?all=true", { key: other.key });
    const mcpAll = await mcp(
      h,
      rpc("tools/call", { name: "list_sites", arguments: {} }),
      other.key,
    );
    expect(restAll.status).toBe(403);
    expect(mcpAll.body("rpc").result.isError).toBe(false); // list_sites never asks for `all`

    // Validation errors are the REST ones, too.
    const badRest = await h.post("/api/sites", {
      key: owner.key,
      json: { subdomain: "www" },
    });
    const badMcp = await mcp(
      h,
      rpc("tools/call", { name: "create_site", arguments: { subdomain: "www" } }),
      owner.key,
    );
    expect(badMcp.body("rpc").result.isError).toBe(true);
    expect(withoutRequestId(toolText(badMcp))).toEqual(withoutRequestId(badRest.data));
  });

  it("changes access through set_site_access", async () => {
    const h = makeHarness();
    const { key } = await h.user();
    const site = (await h.post("/api/sites", { key, json: { name: "Gate" } })).field("site");
    const res = await mcp(
      h,
      rpc("tools/call", {
        name: "set_site_access",
        arguments: { site: "gate", accessLevel: "gated" },
      }),
      key,
    );
    expect(res.body("rpc").result.isError).toBe(false);
    expect(toolOutput.site.parse(toolText(res)).site.accessLevel).toBe("gated");
    expect((await h.get(`/api/sites/${site.id}`, { key })).field("site").accessLevel).toBe("gated");
  });
});

describe("publish_site on the real API", () => {
  const publish = (h: ReturnType<typeof makeHarness>, key: string, args: object) =>
    mcp(h, rpc("tools/call", { name: "publish_site", arguments: args }), key);

  it("creates a site, stores the files, makes them live; rollback goes back", async () => {
    const h = makeHarness();
    const { key } = await h.user();
    const first = await publish(h, key, {
      site: "launch",
      description: "Made by an agent",
      files: [
        { path: "index.html", content: "<h1>One</h1>" },
        { path: "css/site.css", content: "body{}" },
        { path: "logo.bin", content: btoa("\u0001\u0002"), encoding: "base64" },
      ],
    });
    expect(first.body("rpc").result.isError, JSON.stringify(first.data)).toBe(false);
    const out = toolText(first);
    const published = toolOutput.site.parse(out).site;
    expect(out).toMatchObject({
      created: true,
      version: 1,
      files: 3,
      active: true,
      url: "https://launch.agenticpages.test",
    });

    const site = (await h.get(`/api/sites/${published.id}`, { key })).field("site");
    expect(site).toMatchObject({
      subdomain: "launch",
      activeVersion: 1,
      description: "Made by an agent",
    });
    const files = (await h.get(`/api/sites/${published.id}/versions/1/files`, { key })).body(
      "files",
    );
    expect(files.files.map((f) => f.path).sort()).toEqual([
      "css/site.css",
      "index.html",
      "logo.bin",
    ]);
    expect(files.version.defaultPage).toBe("index.html");

    // A second publish makes version 2 with only the new files, then rollback returns to version 1.
    const second = toolText(
      await publish(h, key, {
        site: "launch",
        files: [{ path: "index.html", content: "<h1>Two</h1>" }],
      }),
    );
    expect(second).toMatchObject({ created: false, version: 2, files: 1, active: true });
    expect(
      (await h.get(`/api/sites/${published.id}/versions/2/files`, { key })).field("files"),
    ).toHaveLength(1);
    const back = await mcp(
      h,
      rpc("tools/call", { name: "rollback_site", arguments: { site: "launch" } }),
      key,
    );
    expect(toolOutput.rollback.parse(toolText(back)).activeVersion).toBe(1);
    expect((await h.get(`/api/sites/${published.id}`, { key })).field("site").activeVersion).toBe(
      1,
    );
    const none = await mcp(
      h,
      rpc("tools/call", { name: "rollback_site", arguments: { site: "launch", version: 0 } }),
      key,
    );
    expect(toolOutput.rollback.parse(toolText(none)).activeVersion).toBe(0);
    const nothingOlder = await mcp(
      h,
      rpc("tools/call", { name: "rollback_site", arguments: { site: "launch" } }),
      key,
    );
    expect(nothingOlder.body("rpc").result.isError).toBe(true);
    expect(toolOutput.failure.parse(toolText(nothingOlder)).error.code).toBe("no_older_version");
  });

  it("refuses to publish to someone else's site with the REST error", async () => {
    const h = makeHarness();
    const owner = await h.user("owner@example.com");
    const other = await h.user("other@example.com");
    const site = (
      await h.post("/api/sites", { key: owner.key, json: { name: "Private Work" } })
    ).field("site");
    const rest = await h.post(`/api/sites/${site.id}/versions`, { key: other.key });
    const res = await publish(h, other.key, {
      site: site.id,
      files: [{ path: "index.html", content: "x" }],
    });
    expect(res.body("rpc").result.isError).toBe(true);
    expect(withoutRequestId(toolText(res))).toEqual(withoutRequestId(rest.data));
  });

  it("adds a platform name through add_domain and checks its arguments", async () => {
    const h = makeHarness();
    const { key } = await h.user("admin@example.com");
    await h.post("/api/sites", { key, json: { name: "Dom" } });
    const bad = await mcp(
      h,
      rpc("tools/call", { name: "add_domain", arguments: { site: "dom" } }),
      key,
    );
    expect(toolOutput.failure.parse(toolText(bad)).error.code).toBe("invalid_request");
    const ok = await mcp(
      h,
      rpc("tools/call", { name: "add_domain", arguments: { site: "dom", name: "extra" } }),
      key,
    );
    expect(ok.body("rpc").result.isError, JSON.stringify(ok.data)).toBe(false);
    expect(toolOutput.domain.parse(toolText(ok)).domain).toMatchObject({
      hostname: "extra.agenticpages.test",
      type: "organization",
    });
  });
});

// The publish flow, against a scripted API that follows docs/specs/2026-12-18-v1.md.
describe("publish_site flow", () => {
  function fakeApi() {
    const requests: (ApiRequest & { bodyText: string | undefined })[] = [];
    let version = 0;
    const call = async (req: ApiRequest): Promise<ApiResult> => {
      requests.push({
        ...req,
        bodyText: req.body
          ? new TextDecoder().decode(req.body as unknown as Uint8Array)
          : undefined,
      });
      const { method, path } = req;
      if (method === "GET" && path === "/api/sites") {
        return {
          status: 200,
          data: { sites: [], page: { total: 0, page: 1, limit: 100, pages: 1 } },
        };
      }
      if (method === "POST" && path === "/api/sites") {
        return {
          status: 201,
          data: {
            site: {
              id: "st_1",
              name: "demo",
              subdomain: "demo",
              host: "demo.agenticpages.test",
              url: "https://demo.agenticpages.test",
            },
          },
        };
      }
      if (method === "POST" && path === "/api/sites/st_1/versions") {
        return { status: 201, data: { version: { version: ++version, fileCount: 0 } } };
      }
      if (method === "PUT" && path.includes("/files/")) return { status: 200, data: { ok: true } };
      if (method === "PUT" && path === "/api/sites/st_1/active-version") {
        return { status: 200, data: { site: { id: "st_1" } } };
      }
      if (method === "GET" && path === "/api/sites/st_1") {
        return {
          status: 200,
          data: {
            site: {
              id: "st_1",
              name: "demo",
              url: "https://demo.agenticpages.test",
              host: "demo.agenticpages.test",
            },
          },
        };
      }
      return { status: 404, data: { error: { code: "not_found", message: path } } };
    };
    return { call, requests };
  }
  const publish = COMPOSITE_TOOLS.find((t) => t.name === "publish_site")!;

  it("creates the site, uploads utf8 and base64 files and makes the version live", async () => {
    const { call, requests } = fakeApi();
    const out = await publish.run(
      {
        site: "demo",
        files: [
          { path: "index.html", content: "<h1>Hi</h1>" },
          { path: "img/dot.png", content: btoa("PNG!"), encoding: "base64" },
        ],
      },
      call,
    );
    expect(out.data).toMatchObject({
      created: true,
      version: 1,
      files: 2,
      active: true,
      url: "https://demo.agenticpages.test",
    });
    const puts = requests.filter((r) => r.method === "PUT" && r.path.includes("/files/"));
    expect(puts.map((p) => p.path)).toEqual([
      "/api/sites/st_1/versions/1/files/index.html",
      "/api/sites/st_1/versions/1/files/img/dot.png",
    ]);
    expect(puts[0]!.bodyText).toBe("<h1>Hi</h1>");
    expect(puts[1]!.bodyText).toBe("PNG!");
    expect(requests.find((r) => r.path === "/api/sites/st_1/versions")?.query).toEqual({
      empty: "true",
    });
    expect(
      requests.some(
        (r) =>
          r.path === "/api/sites/st_1/active-version" && JSON.stringify(r.json) === '{"version":1}',
      ),
    ).toBe(true);
  });

  it("does not create a site when create is false, and does not activate when asked not to", async () => {
    const { call } = fakeApi();
    await expect(
      publish.run({ site: "demo", create: false, files: [{ path: "a.html", content: "x" }] }, call),
    ).rejects.toMatchObject({ result: { status: 404 } });
    const { call: call2, requests } = fakeApi();
    const out = await publish.run(
      { site: "demo", activate: false, files: [{ path: "a.html", content: "x" }] },
      call2,
    );
    expect(out.data).toMatchObject({ active: false });
    expect(requests.some((r) => r.path.endsWith("/active-version"))).toBe(false);
  });

  it("refuses bad input before calling the API", async () => {
    const { call, requests } = fakeApi();
    for (const files of [
      [],
      "x",
      [{ path: "a" }],
      [{ path: "a", content: "!!!", encoding: "base64" }],
      [{ path: "a", content: "x", encoding: "latin1" }],
    ]) {
      await expect(publish.run({ site: "demo", files }, call)).rejects.toMatchObject({
        result: { status: 400 },
      });
    }
    expect(requests).toHaveLength(0);
  });
});
