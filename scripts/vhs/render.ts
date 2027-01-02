/**
 * Renders .github/assets/demo.gif from demo.tape with VHS (https://github.com/charmbracelet/vhs).
 *
 * The demo runs the real CLI against a throwaway local server (demo-server.ts: the real API with its own PostgreSQL and
 * in-memory file storage). Nothing is sent to a live deployment and no email is sent. The API key it uses is created by
 * that server, lives in a temp file and is never shown on screen.
 *
 * Needs: vhs, ttyd and ffmpeg (brew install vhs), PostgreSQL 18 (its programs on PATH or their folder in PGBIN), and the
 * private main repo checkout this folder sits in (for node_modules and the CLI build).
 * Run from anywhere:  node core/scripts/vhs/render.ts
 * The server listens on DEMO_PORT (default 4799) and PostgreSQL on the port after it, both on loopback only.
 */
import type { ChildProcess } from "node:child_process";
import { once } from "node:events";
import { copyFileSync, existsSync } from "node:fs";
import { join } from "node:path";

import { withDemo } from "./with-demo.ts";
import type { Demo } from "./with-demo.ts";
import { writeDemoFiles } from "./write-demo-files.ts";

const core = join(import.meta.dirname, "../..");
const root = join(core, "..");
const gif = join(core, ".github/assets/demo.gif");
const { DEMO_PORT: port = "4799", PATH: path = "", PGBIN: postgres } = process.env;

function checkTools(): void {
  const tools = ["vhs", "ttyd", "ffmpeg", ...(postgres === undefined ? ["pg_config"] : [])];
  for (const tool of tools) {
    if (!path.split(":").some((folder) => existsSync(join(folder, tool)))) {
      throw new Error(`missing: ${tool}`);
    }
  }
  if (!existsSync(join(root, "node_modules"))) {
    throw new Error(`run pnpm install in ${root} first (the private main repo)`);
  }
}

async function requireSuccess(program: ChildProcess, failure: string): Promise<void> {
  await once(program, "exit");
  if (program.exitCode !== 0) throw new Error(failure);
}

async function buildCli({ start }: Demo): Promise<void> {
  const args = ["--silent", "build:cli"];
  const build = start("pnpm", args, { cwd: root, stdio: ["ignore", "ignore", "inherit"] });
  await requireSuccess(build, "the CLI build failed");
}

/** VHS passes this environment to the recorded shell; the key never appears on screen. */
async function record({ folder, key, start }: Demo): Promise<void> {
  const env = {
    ...process.env,
    AGENTICPAGES_API_KEY: key,
    AGENTICPAGES_API_URL: `http://127.0.0.1:${port}`,
    AGENTICPAGES_NO_BROWSER: "1",
    DEMO_DIR: join(folder, "demo"),
    PATH: `${join(folder, "bin")}:${path}`,
    XDG_CONFIG_HOME: join(folder, "home"),
  };
  const tape = join(import.meta.dirname, "demo.tape");
  const recording = join(folder, "demo.gif");
  const vhs = start("vhs", [tape, "-o", recording], { env, stdio: "inherit" });
  await requireSuccess(vhs, "vhs could not record the demo");
  copyFileSync(recording, gif);
}

async function renderDemo(): Promise<void> {
  checkTools();
  await withDemo(Number(port), async (demo) => {
    await buildCli(demo);
    writeDemoFiles(demo.folder, join(core, "backend/public/_cli/agenticpages.mjs"));
    await record(demo);
  });
  console.log(`wrote ${gif}`);
}

try {
  await renderDemo();
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
}
