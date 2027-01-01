import type { OpenAPIHono } from "@hono/zod-openapi";
import type { Context } from "hono";

import { parseJson } from "../helpers/parse-json";
import { readExecutionContext } from "../helpers/read-execution-context";
import { toText } from "../helpers/to-text";
import type { AppEnv } from "../types";
import type { ApiCall, ApiRequest } from "./tool-types";

/** The body as data: null when it is empty, and the text itself when it is not JSON. */
async function readResponseBody(response: Response): Promise<unknown> {
  const text = await response.text();
  const data = text === "" ? null : parseJson(text);
  return data === undefined ? text : data;
}

function buildAddress({ path, query = {} }: ApiRequest, base: string): URL {
  const url = new URL(path, base);
  for (const [name, value] of Object.entries(query)) {
    if (value !== undefined && value !== null) url.searchParams.set(name, toText(value));
  }
  return url;
}

/** Makes API calls inside the Worker with the caller's key. They take the same way as a real request. */
export function createApiCall(api: OpenAPIHono<AppEnv>, c: Context<AppEnv>, key: string): ApiCall {
  return async (call) => {
    const headers = new Headers(call.headers);
    headers.set("authorization", `Bearer ${key}`);
    if (call.json !== undefined) headers.set("content-type", "application/json");
    const payload = call.json === undefined ? call.body : JSON.stringify(call.json);
    const request = new Request(buildAddress(call, c.env.APP_URL), {
      method: call.method,
      headers,
      body: call.method === "GET" ? null : (payload ?? null),
    });
    const response = await api.fetch(request, c.env, readExecutionContext(c));
    return { status: response.status, data: await readResponseBody(response) };
  };
}
