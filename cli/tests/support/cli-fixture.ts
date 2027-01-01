import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { parseJson } from "../../../backend/lib/helpers/parse-json";
import { makeServeHarness } from "../../../backend/tests/support/testkit";
import type { Check } from "../../src/replies/check";
import { runCli } from "../../src/run";
import type { Io } from "../../src/types";
import { createServerFetch, createTestIo } from "./create-test-io";

type Run = { code: number; stdout: string; stderr: string; json: <T>(matches: Check<T>) => T };
type RunOptions = { key?: string; io?: Partial<Io>; env?: Record<string, string> };
/** Invoke the CLI with an isolated home and a local Worker. */
export type RunCommand = (argv: string[], options?: RunOptions) => Promise<Run>;

/** Every test gets its own server, home folder and CLI. */
export async function cliFixture(): Promise<{
  server: ReturnType<typeof makeServeHarness>;
  home: string;
  serverFetch: typeof fetch;
  makeIo: (extra?: Partial<Io>) => ReturnType<typeof createTestIo>;
  cli: RunCommand;
}> {
  const server = makeServeHarness();
  const home = await mkdtemp(join(tmpdir(), "ap-home-"));
  const serverFetch = createServerFetch(server);
  const makeIo = (extra?: Partial<Io>): ReturnType<typeof createTestIo> =>
    createTestIo({ home, serverFetch }, extra);
  const cli: RunCommand = async (argv, { key, io, env } = {}) => {
    const testIo = makeIo({ ...io, env: { ...(key && { AGENTICPAGES_API_KEY: key }), ...env } });
    const code = await runCli(argv, testIo);
    const stdout = testIo.out.join("");
    return {
      code,
      stdout,
      stderr: testIo.err.join(""),
      json: <T>(matches: Check<T>): T => {
        const parsed = parseJson(stdout);
        if (!matches(parsed)) throw new TypeError("Unexpected CLI output");
        return parsed;
      },
    };
  };
  return { server, home, serverFetch, makeIo, cli };
}
