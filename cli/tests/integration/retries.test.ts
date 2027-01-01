import { it, expect } from "vitest";

import { fetchHost } from "../../../backend/tests/support/testkit";
import { cliFixture } from "../support/cli-fixture";
import { output } from "../support/cli-output";
import { createBrokenUpload } from "../support/create-broken-upload";
import { writeSiteFolder } from "../support/write-site-folder";

it("drains the queue after an early failure and reuses the successful files on rerun", async () => {
  const { server, serverFetch, cli } = await cliFixture();
  const { key } = await server.user();
  const files: Record<string, string> = { "index.html": "<p>home</p>" };
  for (let i = 0; i < 16; i++) files[`z${i}.txt`] = `z${i}`;
  files["app.js"] = "the one that fails";
  const dir = await writeSiteFolder(files);
  const broken = createBrokenUpload(serverFetch, "app.js");
  const first = await cli(["publish", dir, "--subdomain", "rerun", "--access", "public"], {
    key,
    io: { fetch: broken.fetch },
  });
  expect(first.code).toBe(1);
  expect(first.stderr).toContain("Uploading app.js failed");
  expect(first.stderr).toMatch(/--site st_/);
  expect(broken.uploads).toHaveLength(18);
  expect((await fetchHost(server, "rerun.agenticpages.test", { path: "/" })).status).not.toBe(200);

  const again = await cli(["publish", dir, "--site", "rerun", "--json"], { key });
  expect(again.code).toBe(0);
  expect(again.json(output.record)).toMatchObject({
    created: false,
    files: 18,
    uploaded: 1,
    reused: 17,
    activated: true,
  });
  expect((await fetchHost(server, "rerun.agenticpages.test", { path: "/app.js" })).text).toBe(
    "the one that fails",
  );
});

it("retries app.js three times without resending successful files or publishing early", async () => {
  const { server, serverFetch, cli } = await cliFixture();
  const { key } = await server.user();
  const dir = await writeSiteFolder({
    "app.js": "app()",
    "index.html": "home",
    "site.css": "body{}",
  });
  let attempts = 0;
  let otherPuts = 0;
  let activatedAt = 0;
  const flaky: typeof fetch = async (input, init) => {
    const path = new URL(input instanceof Request ? input.url : input).pathname;
    if (init?.method === "PUT" && path.includes("/files/")) {
      if (path.endsWith("/app.js")) {
        if (++attempts <= 3) return new Response(null, { status: 503 });
      } else otherPuts++;
    }
    if (path.endsWith("/active-version")) activatedAt = attempts;
    return serverFetch(input, init);
  };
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
  const { server, serverFetch, cli } = await cliFixture();
  const { key } = await server.user();
  const waits: number[] = [];
  let limited = 0;
  const busy: typeof fetch = async (input, init) => {
    if (limited < 2) {
      limited++;
      return new Response("{}", {
        status: 429,
        headers: { "retry-after": "3", "content-type": "application/json" },
      });
    }
    return serverFetch(input, init);
  };
  const response = await cli(["sites", "list", "--json"], {
    key,
    io: { fetch: busy, sleep: async (ms) => void waits.push(ms) },
  });
  expect(response.code).toBe(0);
  expect(waits).toEqual([3000, 3000]);
  expect(response.stderr).toContain("Rate limited; retrying in 3.0 s");
});
