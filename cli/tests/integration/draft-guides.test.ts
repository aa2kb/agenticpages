import { readFile } from "node:fs/promises";
import { join } from "node:path";

import { expect, it } from "vitest";

import { parseJson } from "../../../backend/lib/helpers/parse-json";
import { makeServeHarness } from "../../../backend/tests/support/testkit";
import { runCli } from "../../src/run";
import { createServerFetch, createTestIo } from "../support/create-test-io";
import { writeSiteFolder } from "../support/write-site-folder";

it.each(["versions", "troubleshooting"])("explains draft publishing in %s", async (guide) => {
  const path = join(import.meta.dirname, "../../../docs/content/guides", `${guide}.mdx`);
  const text = await readFile(path, "utf8");
  expect(text).not.toContain("without `--activate`");
  expect(text).toContain("live by default");
  expect(text).toContain("agenticpages publish ./dist --site my-site --no-activate");
  expect(text).toContain("agenticpages versions list my-site");
  expect(text).toContain("agenticpages files list my-site 3");
  expect(text).toContain("agenticpages versions activate my-site 3 --expected-active 2");
});

it("keeps the reviewed draft off the live site until explicit activation", async () => {
  const server = makeServeHarness();
  const { key } = await server.user();
  const home = await writeSiteFolder({ "dist/index.html": "Review this version" });
  const serverFetch = createServerFetch(server);
  async function runExample(command: string): Promise<unknown> {
    const io = createTestIo({ home, serverFetch }, { env: { AGENTICPAGES_API_KEY: key } });
    const code = await runCli([...command.split(" "), "--json"], io);
    expect(code, io.err.join("")).toBe(0);
    return parseJson(io.out.join(""));
  }
  const publish = "publish ./dist --site my-site";
  await runExample(publish);
  expect(await runExample(publish)).toMatchObject({ activated: true, version: { version: 2 } });
  expect(await runExample(`${publish} --no-activate`)).toMatchObject({
    activated: false,
    version: { version: 3 },
  });
  expect(await runExample("versions list my-site")).toMatchObject({ activeVersion: 2 });
  expect(await runExample("files list my-site 3")).toMatchObject({
    files: [{ path: "index.html" }],
  });
  expect(await runExample("versions activate my-site 3 --expected-active 2")).toMatchObject({
    activeVersion: 3,
  });
});
