import { handleRequest } from "../../../backend/lib/handle";
import type { ServeHarness } from "../../../backend/tests/support/testkit";
import type { Io } from "../../src/types";

const API = "https://app.agenticpages.test";

type TestIo = Io & { out: string[]; err: string[] };
type TestIoOptions = { home: string; serverFetch: typeof fetch };

/** Sends every request to the Worker's entry point, in process. */
export function createServerFetch(harness: ServeHarness): typeof fetch {
  return async (input, init) => {
    const context = { props: {}, passThroughOnException(): void {}, waitUntil(): void {} };
    const response = await handleRequest(new Request(input, init), harness.env, context);
    return response ?? new Response("not handled", { status: 404 });
  };
}

/** Adds the Date header a real server sends, `offsetMs` away from the CLI's clock. */
export function createDatedFetch(serverFetch: typeof fetch, offsetMs: number): typeof fetch {
  return async (input, init) => {
    const response = await serverFetch(input, init);
    const headers = new Headers(response.headers);
    headers.set("date", new Date(Date.now() + offsetMs).toUTCString());
    return new Response(response.body, { headers, status: response.status });
  };
}

/** The CLI's view of a computer without a terminal; `out` and `err` keep what it printed. */
export function createTestIo(
  { home, serverFetch }: TestIoOptions,
  extra: Partial<Io> = {},
): TestIo {
  const out: string[] = [];
  const err: string[] = [];
  return {
    confirm: async () => false,
    cwd: home,
    fetch: serverFetch,
    home,
    hostname: "test-mac",
    nodeVersion: "22.0.0",
    now: () => Date.now(),
    openUrl: async () => {},
    readStdin: async () => "",
    sleep: async () => {},
    stderr: (text) => void err.push(text),
    stderrTTY: false,
    stdinTTY: false,
    stdout: (text) => void out.push(text),
    stdoutTTY: false,
    ...extra,
    env: { AGENTICPAGES_API_URL: API, ...extra.env },
    err,
    out,
  };
}
