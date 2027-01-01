import { describe, it, expect } from "vitest";

import { cliFixture } from "../support/cli-fixture";

describe("help, version and usage", () => {
  it("prints help and the version without a key", async () => {
    const { cli } = await cliFixture();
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
    const { cli } = await cliFixture();
    expect((await cli(["nope"])).code).toBe(2);
    expect((await cli(["sites"])).code).toBe(2);
    const missing = await cli(["sites", "get"], { key: "ap_x" });
    expect(missing.code).toBe(2);
    expect(missing.stderr).toContain("error: Missing <site>");
    expect((await cli(["sites", "list", "--bogus"])).code).toBe(2);
    expect((await cli(["sites", "list", "--limit", "x"])).code).toBe(2);
  });
});
