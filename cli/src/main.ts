/** Entry point of the bundled CLI (`agenticpages`, alias `ap`). Wires the real machine into `runCli`. */
import { spawn } from "node:child_process";
import { homedir, hostname } from "node:os";
import { createInterface } from "node:readline/promises";
import { buffer } from "node:stream/consumers";

import { errorMessage } from "./error-message";
import { isSystemError } from "./is-system-error";
import { runCli } from "./run";
import type { Io } from "./types";

function browserCommand(url: string): [string, string[]] {
  if (process.platform === "darwin") return ["open", [url]];
  if (process.platform === "win32") return ["cmd", ["/c", "start", "", url]];
  return ["xdg-open", [url]];
}
function interactive(stream: { isTTY?: boolean }): boolean {
  return stream.isTTY === true;
}
async function openUrl(url: string): Promise<void> {
  return new Promise((resolve) => {
    const env = process.env;
    if (
      env.CI ||
      env.AGENTICPAGES_NO_BROWSER ||
      (process.platform === "linux" && !env.DISPLAY && !env.WAYLAND_DISPLAY)
    ) {
      resolve();
      return;
    }
    const [cmd, args] = browserCommand(url);
    try {
      const child = spawn(cmd, args, { stdio: "ignore", detached: true });
      child.on("error", () => resolve());
      child.unref();
      resolve();
    } catch (error) {
      // Without a browser the person opens the printed link.
      if (!isSystemError(error)) throw error;
      resolve();
    }
  });
}

async function readStdin(): Promise<string> {
  const input = await buffer(process.stdin);
  return input.toString("utf8");
}

async function confirm(question: string): Promise<boolean> {
  const rl = createInterface({ input: process.stdin, output: process.stderr });
  try {
    const reply = await rl.question(question);
    return /^y(es)?$/i.test(reply.trim());
  } finally {
    rl.close();
  }
}

const major = Number(process.versions.node.split(".")[0]);
const minimumMajor = 20;
if (major < minimumMajor) {
  process.stderr.write(
    `error: the AgenticPages CLI needs Node.js 20 or newer (found ${process.versions.node})\n`,
  );
  process.exit(1);
}

process.stdout.on("error", (error: NodeJS.ErrnoException) => {
  if (error.code === "EPIPE") process.exit(0);
});

const io: Io = {
  env: process.env,
  stdout: (t) => void process.stdout.write(t),
  stderr: (t) => void process.stderr.write(t),
  fetch: globalThis.fetch.bind(globalThis),
  cwd: process.cwd(),
  home: homedir(),
  stdinTTY: interactive(process.stdin),
  stdoutTTY: interactive(process.stdout),
  stderrTTY: interactive(process.stderr),
  now: () => Date.now(),
  nodeVersion: process.versions.node,
  sleep: async (ms) =>
    new Promise((resolve) => {
      setTimeout(resolve, ms);
    }),
  openUrl,
  confirm,
  readStdin,
  hostname: hostname(),
};

try {
  process.exitCode = await runCli(process.argv.slice(2), io);
} catch (error) {
  process.stderr.write(`error: ${errorMessage(error)}\n`);
  process.exitCode = 1;
}
