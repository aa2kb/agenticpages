import { createApi } from "../../src/client";
import type { Api } from "../../src/types";

type Reply = number | "network" | { status: number; headers?: Record<string, string> };
type RetryFixture = { api: Api; calls: string[]; waits: number[]; notes: string[] };

/** Play a sequence of network results with a fixed clock and record every retry. */
export function retryFixture(replies: Reply[]): RetryFixture {
  const calls: string[] = [];
  const waits: number[] = [];
  const notes: string[] = [];
  const transport: typeof fetch = async (input, init) => {
    const url = input instanceof Request ? input.url : String(input);
    calls.push(`${init?.method ?? "GET"} ${url}`);
    const reply = replies.shift() ?? 200;
    if (reply === "network") throw new TypeError("fetch failed", { cause: { code: "ECONNRESET" } });
    const { status, headers = {} } = typeof reply === "number" ? { status: reply } : reply;
    const body =
      status < 400 ? { ok: true } : { error: { code: `e${status}`, message: `failed ${status}` } };
    return Response.json(body, { status, headers });
  };
  const api = createApi(
    {
      fetch: transport,
      sleep: async (ms) => {
        waits.push(ms);
      },
      now: () => 0,
    },
    { apiUrl: "https://api.test", key: "ap_k" },
    {
      onRetry: (text) => {
        notes.push(text);
      },
      random: () => 0.5,
    },
  );
  return { api, calls, waits, notes };
}
