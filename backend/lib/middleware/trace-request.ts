import type { Context, Next } from "hono";

import { createDb } from "../helpers/db";
import { FALLTHROUGH_HEADER } from "../helpers/fallthrough-header";
import { randomId } from "../helpers/ids";
import { isRecord } from "../helpers/is-record";
import { readJson } from "../helpers/read-json";
import { REQUEST_ID_HEADER } from "../helpers/request-id-header";
import { traceStore } from "../helpers/trace-store";
import type { AppEnv } from "../types";

const VALID_REQUEST_ID = /^[A-Za-z0-9._:-]{8,128}$/u;
const NEW_ID_LENGTH = 20;
const FIRST_ERROR_STATUS = 400;

async function addRequestId(c: Context<AppEnv>): Promise<void> {
  const isJson = c.res.headers.get("content-type")?.includes("application/json") ?? false;
  if (c.res.status < FIRST_ERROR_STATUS || !isJson) return;
  const body = await readJson(c.res.clone());
  if (!isRecord(body) || !isRecord(body.error)) return;
  if (typeof body.error.requestId === "string" && body.error.requestId !== "") return;
  body.error.requestId = c.get("requestId");
  const headers = new Headers(c.res.headers);
  headers.delete("content-length");
  const { status } = c.res;
  c.res = undefined;
  c.res = Response.json(body, { status, headers });
}

/** Sets the request id, the database and the shared response headers. Error bodies get `error.requestId`. */
export async function traceRequest(c: Context<AppEnv>, next: Next): Promise<void> {
  const started = performance.now();
  const given = c.req.header(REQUEST_ID_HEADER) ?? "";
  c.set("requestId", VALID_REQUEST_ID.test(given) ? given : `req_${randomId(NEW_ID_LENGTH)}`);
  c.set("db", createDb(c.env.DB));
  await traceStore.run(c.get("requestId"), next);
  c.header("X-Content-Type-Options", "nosniff");
  if (!c.req.path.startsWith("/api/") || c.res.headers.has(FALLTHROUGH_HEADER)) return;
  c.header(REQUEST_ID_HEADER, c.get("requestId"));
  c.header("Server-Timing", `api;dur=${(performance.now() - started).toFixed(1)}`);
  await addRequestId(c);
}
