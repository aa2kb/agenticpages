import type { ChildProcess, SpawnOptions } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as pause } from "node:timers/promises";

import { build } from "esbuild";

/** Starts a program that ends with the demo at the latest. */
export type StartProgram = (
  command: string,
  args: readonly string[],
  options: SpawnOptions,
) => ChildProcess;
type DemoSettings = { databaseUrl: string; folder: string; port: number };

const tries = 50;
const waitMs = 200;
// The bundle is an ES module, and the PostgreSQL driver in it still calls require.
const banner =
  'import { createRequire as requireFrom } from "node:module"; const require = requireFrom(import.meta.url);';

async function bundleDemoServer(script: string): Promise<void> {
  // The test database reads the migrations relative to its own folder, which is not the folder of the bundle.
  const testFolder = join(import.meta.dirname, "../../backend/tests/support");
  const { outputFiles } = await build({
    banner: { js: banner },
    bundle: true,
    define: { "import.meta.dirname": JSON.stringify(testFolder) },
    entryPoints: [join(import.meta.dirname, "demo-server.ts")],
    format: "esm",
    logLevel: "error",
    platform: "node",
    target: "node24",
    // esbuild writes from its own process, which could bring the folder back after the cleanup.
    write: false,
  });
  for (const { contents } of outputFiles) writeFileSync(script, contents);
}

/** Bundles and starts the demo server on a local PostgreSQL. It is ready once it has written its API key. */
export async function startDemoServer(
  { databaseUrl, folder, port }: DemoSettings,
  start: StartProgram,
): Promise<string> {
  const script = join(folder, "demo-server.mjs");
  const keyFile = join(folder, "key");
  await bundleDemoServer(script);
  const env = { ...process.env, PG_TEST_URL: databaseUrl };
  const server = start("node", [script, String(port), keyFile], { env, stdio: "inherit" });
  const isRunning = (): boolean => server.exitCode === null && server.signalCode === null;
  for (let attempt = 0; attempt < tries && isRunning(); attempt++) {
    const key = existsSync(keyFile) ? readFileSync(keyFile, "utf8") : "";
    if (key !== "") return key;
    await pause(waitMs);
  }
  throw new Error("demo server did not start");
}
