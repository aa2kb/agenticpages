import { writeFileSync } from "node:fs";
/**
 * A throwaway AgenticPages server for recording the README terminal demo. It runs the real API and site server
 * in-process with the test bindings (local PostgreSQL, R2 in a Map, email recorded, never sent), so the demo shows real
 * output without touching any live deployment. Started by render.sh; never deployed.
 *
 * Usage: node demo-server.mjs <port> <key-file>
 * Writes a fresh API key for demo@example.com to <key-file> (mode 0600), then serves until killed.
 */
import { createServer } from "node:http";
import { buffer } from "node:stream/consumers";
import { parseArgs } from "node:util";

import { handleRequest } from "../../backend/lib/handle";
import { makeHarness } from "../../backend/tests/support/harness";

const [givenPort, keyFile] = parseArgs({ allowPositionals: true }).positionals;
const port = Number(givenPort);
if (!port || !keyFile) throw new Error("usage: demo-server <port> <key-file>");

const local = `http://127.0.0.1:${port}`;
// Site addresses print as <site>.agenticpages.dev; uploads go to this local server (presigned URLs use APP_URL).
const harness = makeHarness({
  BASE_DOMAIN: "agenticpages.dev",
  PUBLIC_URL: "https://agenticpages.dev",
  APP_URL: local,
});
const { key } = await harness.user("demo@example.com");
writeFileSync(keyFile, key, { mode: 0o600 });

const ctx = { waitUntil() {}, passThroughOnException() {}, props: {} };

createServer(async (req, res) => {
  try {
    const sent = await buffer(req);
    const body =
      sent.length > 0 && req.method !== "GET" && req.method !== "HEAD" ? sent : undefined;
    const headers = new Headers();
    for (const [headerName, headerValue] of Object.entries(req.headers)) {
      if (typeof headerValue === "string") headers.set(headerName, headerValue);
    }
    headers.delete("host");
    // Every call is answered as the app host, exactly as production routes the API.
    const request = new Request(`https://app.agenticpages.dev${req.url ?? "/"}`, {
      method: req.method ?? "GET",
      headers,
      ...(body && { body }),
    });
    const out =
      (await handleRequest(request, harness.env, ctx)) ??
      new Response("not found", { status: 404 });
    res.writeHead(out.status, Object.fromEntries(out.headers));
    res.end(new Uint8Array(await out.arrayBuffer()));
  } catch (error) {
    res.writeHead(500, { "content-type": "text/plain" });
    res.end(String(error));
  }
}).listen(port, "127.0.0.1");
