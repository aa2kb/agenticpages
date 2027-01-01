import { afterEach, expect, it, vi } from "vitest";

import { IDEMPOTENT_OPERATIONS } from "../../lib/middleware/idempotency";
import { getDoc, opDoc } from "../support/contract-helpers";
import { makeHarness } from "../support/harness";
import { apiContract } from "../support/read-contract";
import { required } from "../support/required";
import { sortedCopy } from "../support/sorted-copy";

afterEach(() => vi.restoreAllMocks());
it("publishes the settings fields and binary preview contract", async () => {
  const doc = await getDoc(makeHarness());
  const request = (id: string): Record<string, unknown> =>
    apiContract.requestFields(opDoc(doc, id));
  expect(Object.keys(request("updateWorkspace"))).toEqual(
    expect.arrayContaining([
      "workspaceSubdomain",
      "confirmSubdomain",
      "headerLogo",
      "headerBackground",
      "headerText",
      "headerAccent",
    ]),
  );
  expect(request("updateSite").headerEnabled).toMatchObject({ type: "boolean" });
  const read = opDoc(doc, "previewFile");
  expect(read["x-cli"]).toBe("files preview");
  expect(read.responses[200]?.content?.["application/octet-stream"]?.schema.format).toBe("binary");
});
it("describes the API: version, licence, contact, servers and security schemes", async () => {
  const doc = await getDoc(makeHarness());
  expect(doc.openapi).toBe("3.1.0");
  expect(doc.info).toMatchObject({
    title: "AgenticPages API",
    version: "1.0.0",
    license: { name: "MIT" },
    contact: { url: "https://agenticpages.test" },
  });
  expect(doc.servers).toEqual([{ url: "https://agenticpages.test", description: "Production" }]);
  expect(sortedCopy(Object.keys(doc.components.securitySchemes))).toEqual([
    "apiKey",
    "serviceToken",
    "session",
  ]);
});
it("resolves every $ref and documents Idempotency-Key on the creates", async () => {
  const doc = await getDoc(makeHarness());
  const refs = new Set<string>();
  const collect = (value: unknown): void => {
    if (Array.isArray(value)) {
      for (const item of value) collect(item);
    } else if (value !== null && typeof value === "object") {
      for (const [itemKey, x] of Object.entries(value)) {
        if (itemKey === "$ref") refs.add(String(x));
        else collect(x);
      }
    }
  };
  collect(doc);
  for (const ref of refs) {
    expect(ref.startsWith("#/components/schemas/"), ref).toBe(true);
    expect(doc.components.schemas[required(ref.split("/").pop())], ref).toBeDefined();
  }
  for (const operation of IDEMPOTENT_OPERATIONS) {
    const op = opDoc(doc, operation.operationId);
    expect(
      op.parameters?.some((p) => p.in === "header" && p.name === "Idempotency-Key"),
      operation.operationId,
    ).toBe(true);
    expect(op["x-codeSamples"].find((s) => s.lang === "curl")?.source).toContain("Idempotency-Key");
  }
});

it("gives a curl sample that matches the CLI's base URL and auth", async () => {
  const doc = await getDoc(makeHarness());
  const curl = opDoc(doc, "createSite")["x-codeSamples"].find((s) => s.lang === "curl")?.source;
  expect(curl).toContain("curl -X POST 'https://agenticpages.test/api/sites'");
  expect(curl).toContain('-H "Authorization: Bearer $AGENTICPAGES_API_KEY"');
  expect(curl).toMatch(/-d '\{.*"name":"My portfolio".*\}'/);
});
