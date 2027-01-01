import { describe, expect, it } from "vitest";

import { buildSkill } from "../../../lib/agent/skill";
import { listOperations } from "../../../lib/helpers/list-operations";
import { makeHarness } from "../../support/harness";

const APEX = "agenticpages.test";
const APP = "app.agenticpages.test";
describe("llms.txt", () => {
  it("serves the llmstxt.org layout with the real links", async () => {
    const harness = makeHarness();
    const res = await harness.get("/llms.txt", { host: APEX });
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
    const harness = makeHarness();
    expect((await harness.get("/llms.txt", { host: APP })).status).toBe(200);
  });

  it("llms-full.txt lists every operation with its CLI command", async () => {
    const harness = makeHarness();
    const res = await harness.get("/llms-full.txt", { host: APEX });
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("public, max-age=300");
    const text = res.body("text");
    expect(text).toContain("POST /api/sites");
    expect(text).toContain("sites create");
    expect(text).toContain("GET /api/sites/{id}");
    // Every user operation is in there.
    for (const op of listOperations(harness.api).filter((o) => o.access === "user")) {
      expect(text).toContain(`${op.method.toUpperCase()} ${op.path}`);
    }
  });
});

describe("skill", () => {
  it("has the frontmatter an agent runtime reads", async () => {
    const harness = makeHarness();
    for (const path of ["/skill.md", "/.well-known/skill.md"]) {
      const res = await harness.get(path, { host: APEX });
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
