import { once } from "node:events";
import { writeFileSync } from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
/**
 * A throwaway AgenticPages server for recording the README terminal demo. It runs the real API and site server
 * in-process with the test bindings (local PostgreSQL, R2 in a Map, email recorded, never sent), so the demo shows real
 * output without touching any live deployment. Started by render.ts; never deployed.
 *
 * Usage: node demo-server.mjs <port> <key-file>
 * Needs PG_TEST_URL, a disposable PostgreSQL server on loopback; it creates its own schema there.
 * Once it listens, it writes a fresh API key for demo@example.com to <key-file> (mode 0600). It serves until killed.
 */
import { createServer } from "node:http";
import { buffer } from "node:stream/consumers";
import { parseArgs } from "node:util";

import { handleRequest } from "../../backend/lib/handle";
import { makeHarness } from "../../backend/tests/support/harness";
import { openTestSchema } from "../../backend/tests/support/postgres";

const [givenPort, keyFile] = parseArgs({ allowPositionals: true }).positionals;
const port = Number(givenPort);
if (!port || !keyFile) throw new Error("usage: demo-server <port> <key-file>");

const local = `http://127.0.0.1:${port}`;
// Site addresses print as <site>.agenticpages.dev; uploads go to this local server (presigned URLs use APP_URL).
const harness = makeHarness({
  DB: openTestSchema().pool,
  BASE_DOMAIN: "agenticpages.dev",
  PUBLIC_URL: "https://agenticpages.dev",
  APP_URL: local,
});

async function observeTask(task: Promise<unknown>): Promise<void> {
  try {
    await task;
  } catch (error) {
    console.error("Demo background task failed", error);
  }
}
const ctx = {
  waitUntil(task: Promise<unknown>) {
    void observeTask(task);
  },
  passThroughOnException() {
    /* The local fixture has no upstream connection. */
  },
  props: {},
};
async function incoming(req: IncomingMessage): Promise<Request> {
  const sent = await buffer(req);
  const body = sent.length > 0 && req.method !== "GET" && req.method !== "HEAD" ? sent : undefined;
  const headers = new Headers();
  for (const [headerName, headerValue] of Object.entries(req.headers)) {
    if (typeof headerValue === "string") headers.set(headerName, headerValue);
  }
  headers.delete("host");
  // Every call is answered as the app host, exactly as production routes the API.
  return new Request(`https://app.agenticpages.dev${req.url ?? "/"}`, {
    method: req.method ?? "GET",
    headers,
    ...(body && { body }),
  });
}
async function respond(req: IncomingMessage, res: ServerResponse): Promise<void> {
  try {
    const request = await incoming(req);
    const out =
      (await handleRequest(request, harness.env, ctx)) ??
      new Response("not found", { status: 404 });
    res.writeHead(out.status, Object.fromEntries(out.headers));
    res.end(new Uint8Array(await out.arrayBuffer()));
  } catch (error) {
    res.writeHead(500, { "content-type": "text/plain" });
    res.end(String(error));
  }
}
const server = createServer((req, res) => {
  void respond(req, res);
});
server.listen(port, "127.0.0.1");
// A taken port ends the program here, before it hands out a key.
await once(server, "listening");
const { key } = await harness.user("demo@example.com");
writeFileSync(keyFile, key, { mode: 0o600 });
