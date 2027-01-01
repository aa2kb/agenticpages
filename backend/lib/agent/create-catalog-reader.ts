import type { OpenAPIHono } from "@hono/zod-openapi";
import type { Context } from "hono";

import { readExecutionContext } from "../helpers/read-execution-context";
import type { AppEnv } from "../types";
import { COMPOSITE_TOOLS } from "./composite";
import type { buildLlmsFull } from "./llms";
import { toolsFromOpenApi } from "./tools";
import type { Tool } from "./tools";

type OpenApiDocument = Parameters<typeof toolsFromOpenApi>[0] & Parameters<typeof buildLlmsFull>[1];
type Catalog = { readonly doc: OpenApiDocument; readonly tools: Tool[] };
type Api = OpenAPIHono<AppEnv>;
type CatalogReader = (c: Context<AppEnv>) => Promise<Catalog>;

async function loadCatalog(api: Api, c: Context<AppEnv>): Promise<Catalog> {
  const request = new Request(new URL("/api/openapi.json", c.env.APP_URL));
  const response = await api.fetch(request, c.env, readExecutionContext(c));
  if (!response.ok) throw new Error(`openapi.json answered ${response.status}`);
  const doc = await response.json<OpenApiDocument>();
  const own = new Set(COMPOSITE_TOOLS.map(({ name }) => name));
  const generated = toolsFromOpenApi(doc).filter(({ name }) => !own.has(name));
  return { doc, tools: [...COMPOSITE_TOOLS, ...generated] };
}

/** Reads the OpenAPI document and the MCP tools made from it. Loads them once for an API, and again after a failure. */
export function createCatalogReader(api: Api): CatalogReader {
  let cached: Promise<Catalog> | undefined;
  const loadUncachedCatalog: CatalogReader = async (c) => {
    try {
      return await loadCatalog(api, c);
    } catch (error) {
      cached = undefined;
      throw error;
    }
  };
  return async (c) => {
    cached ??= loadUncachedCatalog(c);
    return cached;
  };
}
