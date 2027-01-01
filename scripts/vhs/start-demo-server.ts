import { spawn } from "node:child_process";
import type { ChildProcess } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as pause } from "node:timers/promises";

import { build } from "esbuild";

const tries = 50;
const waitMs = 200;

/** Bundles and starts the demo server. It is ready once it has written its API key. */
export async function startDemoServer(
  work: string,
  port: string,
  watch: (server: ChildProcess) => void,
): Promise<string> {
  const script = join(work, "demo-server.mjs");
  const keyFile = join(work, "key");
  // The test environment reads the migrations relative to __dirname.
  const testFolder = join(import.meta.dirname, "../../backend/tests/support");
  await build({
    bundle: true,
    define: { __dirname: JSON.stringify(testFolder) },
    entryPoints: [join(import.meta.dirname, "demo-server.ts")],
    format: "esm",
    logLevel: "error",
    outfile: script,
    platform: "node",
    target: "node24",
  });
  watch(spawn("node", [script, port, keyFile], { stdio: "inherit" }));
  for (let attempt = 0; attempt < tries; attempt++) {
    const key = existsSync(keyFile) ? readFileSync(keyFile, "utf8") : "";
    if (key !== "") return key;
    await pause(waitMs);
  }
  throw new Error("demo server did not start");
}
