import { tmpdir } from "node:os";

import { expect, it } from "vitest";

import { parseJson } from "../../../backend/lib/helpers/parse-json";
import { check } from "../../src/replies/check";
import { directoryReplies } from "../../src/replies/directory";
import { readReply } from "../../src/replies/read-reply";
import { runCli } from "../../src/run";
import { createTestIo } from "../support/create-test-io";

async function statusOutput(
  response: Response,
): Promise<{ code: number; stdout: unknown; stderr: string }> {
  const io = createTestIo({ home: tmpdir(), serverFetch: async () => response });
  const code = await runCli(["status", "--json"], io);
  return { code, stdout: parseJson(io.out.join("")), stderr: io.err.join("") };
}

it("preserves additional JSON fields", async () => {
  const answer = { status: "ok", database: true, detail: { extra: true } };
  const result = await statusOutput(Response.json(answer));
  expect(result.code).toBe(0);
  expect(result.stdout).toMatchObject(answer);
  expect(result.stderr).toBe("");
});

it.each(["null", "[]", "{}", '{"status":"ok","database":"private-value"}', "invalid", ""])(
  "rejects invalid success payload %s without printing it",
  async (text) => {
    const result = await statusOutput(new Response(text));
    expect(result.code).toBe(1);
    expect(result.stdout).toMatchObject({ error: { code: "unexpected_response", status: 200 } });
    expect(result.stderr).toContain("unexpected_response");
    expect(JSON.stringify(result)).not.toContain("private-value");
  },
);

it("keeps structured server failures and exit codes", async () => {
  const error = { code: "forbidden", message: "Permission denied" };
  const result = await statusOutput(Response.json({ error }, { status: 403 }));
  expect(result.code).toBe(3);
  expect(result.stdout).toMatchObject({
    error: { code: error.code, message: "Not allowed: Permission denied", status: 403 },
  });
});

it("validates all entries, including the last page row", () => {
  const row = { id: "a", name: "A", role: "view", updatedAt: "today" };
  const page = { page: 1, pages: 1 };
  expect(directoryReplies.pagesRows({ pages: [row], page })).toBe(true);
  expect(directoryReplies.pagesRows({ pages: [row, { ...row, id: 4 }], page })).toBe(false);
});

it("accepts empty acknowledgements and requires binary content for downloads", async () => {
  const host = "https://api.test";
  const options = { check: check.bytes, binary: true };
  await expect(
    readReply(new Response(null, { status: 204 }), { check: check.record }, host),
  ).resolves.toEqual({});
  await expect(readReply(Response.json({}), options, host)).rejects.toMatchObject({
    code: "unexpected_response",
  });
  const bytes = new Uint8Array([0, 255, 1]);
  const response = new Response(bytes, { headers: { "content-type": "application/octet-stream" } });
  await expect(readReply(response, options, host)).resolves.toEqual(bytes);
});
