import { it, expect } from "vitest";

import { cliFixture } from "../support/cli-fixture";
import { output } from "../support/cli-output";
import { writeSiteFolder } from "../support/write-site-folder";

it("publishes and resolves the correct page under a shared workspace origin", async () => {
  const { server, cli } = await cliFixture();
  server.env.WORKSPACE_VIEWER = "1";
  const auth = await server.user();
  await cli(
    ["workspaces", "update", "--subdomain", "sprinklr", "--confirm-subdomain", "sprinklr"],
    auth,
  );
  const dir = await writeSiteFolder({ "index.html": "Example" });
  const root = "https://sprinklr.agenticpages.test/table";
  const published = await cli(["publish", dir, "--site", "table", "--activate", "--json"], auth);
  expect(published.json(output.publish).url).toBe(root);
  await cli(["sites", "create", "Other"], auth);
  for (const ref of ["table", root, `${root}/slides?first#next`]) {
    const site = (await cli(["sites", "get", ref, "--json"], auth)).json(output.site).site;
    expect(site.viewerUrl).toBe(root);
    expect(site.id).toBe(published.json(output.publish).site.id);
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
