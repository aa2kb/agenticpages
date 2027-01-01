import { chmodSync, cpSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const executable = 0o755;
const page = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Hello from an agent</title>
<link rel="stylesheet" href="style.css"></head><body><h1>Hello from an agent</h1></body></html>
`;

/** Writes what the recorded shell needs: a clean home, the CLI as two commands, and a small site to publish. */
export function writeDemoFiles(work: string, cli: string): void {
  for (const folder of ["bin", "home", "demo/site"]) {
    mkdirSync(join(work, folder), { recursive: true });
  }
  const command = join(work, "bin/agenticpages");
  writeFileSync(command, `#!/bin/sh\nexec node "${cli}" "$@"\n`);
  chmodSync(command, executable);
  cpSync(command, join(work, "bin/ap"));
  const site = join(work, "demo/site");
  writeFileSync(join(site, "index.html"), page);
  writeFileSync(join(site, "style.css"), "body{font-family:system-ui;margin:4rem}\n");
  writeFileSync(join(site, "robots.txt"), "User-agent: *\nAllow: /\n");
}
