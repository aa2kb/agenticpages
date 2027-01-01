/**
 * Renders .github/assets/demo.gif from demo.tape with VHS (https://github.com/charmbracelet/vhs).
 *
 * The demo runs the real CLI against a throwaway local server (demo-server.ts: the real API with in-memory test
 * storage). Nothing is sent to a live deployment and no email is sent. The API key it uses is created by that
 * server, lives in a temp file and is never shown on screen.
 *
 * Needs: vhs, ttyd and ffmpeg (brew install vhs), and the private main repo checkout this folder sits in
 * (for node_modules and the CLI build). Run from anywhere:  node core/scripts/vhs/render.ts
 */
import { spawnSync } from "node:child_process";
import type { ChildProcess } from "node:child_process";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { startDemoServer } from "./start-demo-server.ts";
import { writeDemoFiles } from "./write-demo-files.ts";

const core = join(import.meta.dirname, "../..");
const root = join(core, "..");
const gif = join(core, ".github/assets/demo.gif");
const { DEMO_PORT: port = "4799", PATH: path = "" } = process.env;

function checkTools(): void {
  for (const tool of ["vhs", "ttyd", "ffmpeg"]) {
    if (!path.split(":").some((folder) => existsSync(join(folder, tool)))) {
      throw new Error(`missing: ${tool}`);
    }
  }
  if (!existsSync(join(root, "node_modules"))) {
    throw new Error(`run pnpm install in ${root} first (the private main repo)`);
  }
}

function buildCli(): void {
  const args = ["--silent", "build:cli"];
  const { status } = spawnSync("pnpm", args, { cwd: root, stdio: ["ignore", "ignore", "inherit"] });
  if (status !== 0) throw new Error("the CLI build failed");
}

/** VHS passes this environment to the recorded shell; the key never appears on screen. */
function record(work: string, key: string): void {
  const env = {
    ...process.env,
    AGENTICPAGES_API_KEY: key,
    AGENTICPAGES_API_URL: `http://127.0.0.1:${port}`,
    AGENTICPAGES_NO_BROWSER: "1",
    DEMO_DIR: join(work, "demo"),
    PATH: `${join(work, "bin")}:${path}`,
    XDG_CONFIG_HOME: join(work, "home"),
  };
  const tape = join(import.meta.dirname, "demo.tape");
  const { status } = spawnSync("vhs", [tape, "-o", gif], { env, stdio: "inherit" });
  if (status !== 0) throw new Error("vhs could not record the demo");
}

async function renderDemo(): Promise<void> {
  checkTools();
  const work = mkdtempSync(join(tmpdir(), "demo-"));
  const servers: ChildProcess[] = [];
  const cleanUp = (): void => {
    for (const server of servers) server.kill();
    rmSync(work, { force: true, recursive: true });
  };
  for (const signal of ["SIGHUP", "SIGINT", "SIGTERM"]) {
    process.once(signal, () => {
      cleanUp();
      process.exit(1);
    });
  }
  try {
    buildCli();
    const key = await startDemoServer(work, port, (server) => {
      servers.push(server);
    });
    writeDemoFiles(work, join(core, "backend/public/_cli/agenticpages.mjs"));
    record(work, key);
  } finally {
    cleanUp();
  }
  console.log(`wrote ${gif}`);
}

try {
  await renderDemo();
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
}
