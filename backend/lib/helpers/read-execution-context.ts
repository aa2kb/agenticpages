import type { OpenAPIHono } from "@hono/zod-openapi";
import type { Context } from "hono";

import type { AppEnv } from "../types";

type ExecutionContext = Parameters<OpenAPIHono<AppEnv>["fetch"]>[2];

/** The Worker's execution context, or undefined when the API runs without one, as in a script. */
export function readExecutionContext(c: Context<AppEnv>): ExecutionContext {
  try {
    return c.executionCtx;
  } catch (error) {
    if (error instanceof Error && error.message.includes("no ExecutionContext")) return undefined;
    throw error;
  }
}
