import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { expect, it } from "vitest";

import { buildInstallScript } from "../../../lib/agent/install";
import { makeHarness } from "../../support/harness";

const APEX = "agenticpages.test";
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
  const harness = makeHarness();
  const res = await harness.get("/install.sh", { host: APEX });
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
  const harness = makeHarness({ ASSETS });
  const sh = await harness.get("/install.sh", { host: APEX });
  expect(sh.data).toContain("from-assets");
  expect(sh.headers.get("content-type")).toBe("text/x-shellscript; charset=utf-8");
  const js = await harness.get("/cli/agenticpages.mjs", { host: APEX });
  expect(js.status).toBe(200);
  expect(js.headers.get("content-type")).toBe("text/javascript; charset=utf-8");
  expect(js.data).toBe("console.log('cli')");
  expect(seen).toContain("/_cli/agenticpages.mjs");
  const list = await harness.get("/cli/", { host: APEX });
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
    const harness = makeHarness(ASSETS ? { ASSETS } : {});
    const res = await harness.get("/cli/agenticpages.mjs", { host: APEX });
    expect(res.status).toBe(404);
    expect(res.data).toMatchObject({ error: { code: "cli_not_available" } });
    const list = await harness.get("/cli", { host: APEX });
    const bundle = list.body("cli").files.find((f) => f.name === "agenticpages.mjs");
    expect(bundle?.available).toBe(false);
  }
});
