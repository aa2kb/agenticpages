import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

/** `folder` holds the data and the log. `stop` ends the server and deletes the folder. */
export type LocalPostgres = { folder: string; url: string; stop: () => void };

const settings = "--encoding=UTF8 --no-locale -U ap_test --auth=trust";

/** Starts an empty throwaway server on this loopback port, from the PostgreSQL programs in PGBIN or on PATH. */
export function startLocalPostgres(port: number): LocalPostgres {
  const bin =
    process.env.PGBIN ?? execFileSync("pg_config", ["--bindir"], { encoding: "utf8" }).trim();
  const folder = mkdtempSync(join(tmpdir(), "ap-pg-"));
  const data = join(folder, "data");
  // Use the normal pg_ctl wait window. A busy disk can take over 15 seconds to flush on shutdown.
  const ctl = (...args: string[]): Buffer =>
    execFileSync(join(bin, "pg_ctl"), ["-D", data, "-w", ...args]);
  // The server writes this file when it starts and removes it when it stops.
  const isRunning = (): boolean => existsSync(join(data, "postmaster.pid"));
  const stop = (): void => {
    try {
      if (isRunning()) ctl("-m", "fast", "stop");
    } catch (error) {
      // Ctrl-C during the start also ends the server, perhaps just before this does.
      if (isRunning()) throw error;
    }
    rmSync(folder, { recursive: true, force: true });
  };
  const server = `-h 127.0.0.1 -p ${port} -c unix_socket_directories='' -c fsync=off -c synchronous_commit=off`;
  try {
    execFileSync(join(bin, "initdb"), ["-D", data, ...settings.split(" ")]);
    ctl("-o", server, "-l", join(folder, "postgres.log"), "start");
  } catch (error) {
    stop();
    throw error;
  }
  return { folder, url: `postgresql://ap_test@127.0.0.1:${port}/postgres`, stop };
}
