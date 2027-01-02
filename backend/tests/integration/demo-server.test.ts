import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, readdirSync, rmSync, statSync } from "node:fs";
import { createServer } from "node:http";
import { connect } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { text } from "node:stream/consumers";
import { pathToFileURL } from "node:url";

import { describe, expect, it, onTestFinished, vi } from "vitest";

import { withDemo } from "../../../scripts/vhs/with-demo";

const helper = join(import.meta.dirname, "../../../scripts/vhs/with-cleanup.ts");
const endlessWork = `
  import { withCleanup } from "${pathToFileURL(helper).href}";
  const cleanUp = async () => console.log("cleaned up");
  await withCleanup(cleanUp, async () => {
    console.log("working");
    await new Promise((resolve) => setTimeout(resolve, 60_000));
  });`;
const port = 5487;
const databasePort = port + 1;
const ownerOnly = 0o600;
const permissions = 0o777;

/** Fails when nothing listens on this port. */
async function reachPort(target: number): Promise<void> {
  const socket = connect(target, "127.0.0.1");
  await once(socket, "connect");
  socket.destroy();
}

/** Gives this test its own temp folder, so that it sees everything the demo leaves there. */
function useEmptyTempFolder(): string {
  const folder = mkdtempSync(join(tmpdir(), "demo-test-"));
  vi.stubEnv("TMPDIR", folder);
  onTestFinished(() => {
    vi.unstubAllEnvs();
    rmSync(folder, { force: true, recursive: true });
  });
  return folder;
}

describe("the server of the README demo", () => {
  it("serves the API to its own key, and a failed recording leaves nothing behind", async () => {
    const tempFolder = useEmptyTempFolder();
    const recording = withDemo(port, async ({ folder, key }) => {
      const keyFile = join(folder, "key");
      expect(statSync(keyFile).mode & permissions).toBe(ownerOnly);
      const headers = { authorization: `Bearer ${key}` };
      const reply = await fetch(`http://127.0.0.1:${port}/api/sites`, { headers });
      expect(reply.status).toBe(200);
      await reachPort(databasePort);
      expect(readdirSync(tempFolder)).toHaveLength(2);
      throw new Error("the recording failed");
    });
    await expect(recording).rejects.toThrow("the recording failed");
    await expect(reachPort(port)).rejects.toThrow("ECONNREFUSED");
    await expect(reachPort(databasePort)).rejects.toThrow("ECONNREFUSED");
    expect(readdirSync(tempFolder)).toEqual([]);
  });

  it("hands out no key when its port is taken, and stops the database", async () => {
    const other = createServer().listen(port, "127.0.0.1");
    onTestFinished(() => {
      other.close();
    });
    await once(other, "listening");
    const tempFolder = useEmptyTempFolder();
    const recording = withDemo(port, async ({ key }) => {
      expect(key).toBeUndefined();
    });
    await expect(recording).rejects.toThrow("demo server did not start");
    await expect(reachPort(databasePort)).rejects.toThrow("ECONNREFUSED");
    expect(readdirSync(tempFolder)).toEqual([]);
  });

  it("cleans up once when Ctrl-C stops it", async () => {
    const program = spawn("node", ["--input-type=module", "--eval", endlessWork]);
    const ended = once(program, "exit");
    program.stdout.once("data", () => {
      program.kill("SIGINT");
    });
    expect(await text(program.stdout)).toBe("working\ncleaned up\n");
    await ended;
    expect(program.exitCode).toBe(1);
  });
});
