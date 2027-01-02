import { spawn } from "node:child_process";
import type { ChildProcess } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { startLocalPostgres } from "../../backend/scripts/local-postgres.ts";
import type { LocalPostgres } from "../../backend/scripts/local-postgres.ts";
import { startDemoServer } from "./start-demo-server.ts";
import type { StartProgram } from "./start-demo-server.ts";
import { stopProgram } from "./stop-program.ts";
import { withCleanup } from "./with-cleanup.ts";

/** What the recording works with: a temp folder, a fresh API key for the demo server and a way to run programs. */
export type Demo = { folder: string; key: string; start: StartProgram };

/**
 * Serves the demo on this loopback port while the work runs, with its own PostgreSQL on the next port. Then it stops
 * every program and the database and deletes the temp folders, also after a failure or Ctrl-C.
 */
export async function withDemo(port: number, work: (demo: Demo) => Promise<void>): Promise<void> {
  const folder = mkdtempSync(join(tmpdir(), "demo-"));
  const programs: ChildProcess[] = [];
  let database: LocalPostgres | undefined;
  const start: StartProgram = (command, args, options) => {
    const program = spawn(command, args, options);
    programs.push(program);
    return program;
  };
  const cleanUp = async (): Promise<void> => {
    await Promise.all(programs.map(async (program) => stopProgram(program)));
    try {
      // The shell in the recording can outlive VHS for a moment, so the removal tries again.
      rmSync(folder, { force: true, maxRetries: 5, recursive: true });
    } finally {
      database?.stop();
    }
  };
  await withCleanup(cleanUp, async () => {
    database = startLocalPostgres(port + 1);
    const key = await startDemoServer({ databaseUrl: database.url, folder, port }, start);
    await work({ folder, key, start });
  });
}
