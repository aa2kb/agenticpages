/** Entry point of the bundled CLI (`agenticpages`, alias `ap`). Wires the real machine into `runCli`. */
import { spawn } from "node:child_process";
import { homedir, hostname } from "node:os";
import { createInterface } from "node:readline/promises";
import { buffer } from "node:stream/consumers";

import { errorMessage } from "./error-message";
import { isSystemError } from "./is-system-error";
import { runCli } from "./run";
import type { Io } from "./types";

function openUrl(url: string): Promise<void> {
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
    const [cmd, args] =
      process.platform === "darwin"
        ? ["open", [url]]
        : process.platform === "win32"
          ? ["cmd", ["/c", "start", "", url]]
          : ["xdg-open", [url]];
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
    return /^y(es)?$/i.test((await rl.question(question)).trim());
  } finally {
    rl.close();
  }
}

const major = Number(process.versions.node.split(".")[0]);
if (major < 20) {
  process.stderr.write(
    `error: the AgenticPages CLI needs Node.js 20 or newer (found ${process.versions.node})\n`,
  );
  process.exit(1);
}

process.stdout.on("error", (e: NodeJS.ErrnoException) => {
  if (e.code === "EPIPE") process.exit(0);
});

const io: Io = {
  env: process.env,
  stdout: (t) => void process.stdout.write(t),
  stderr: (t) => void process.stderr.write(t),
  fetch: globalThis.fetch.bind(globalThis),
  cwd: process.cwd(),
  home: homedir(),
  stdinTTY: Boolean(process.stdin.isTTY),
  stdoutTTY: Boolean(process.stdout.isTTY),
  stderrTTY: Boolean(process.stderr.isTTY),
  now: () => Date.now(),
  nodeVersion: process.versions.node,
  sleep: (ms) =>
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
