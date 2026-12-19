import { eq } from "drizzle-orm";
import type { OpenAPIHono } from "@hono/zod-openapi";
import { sites } from "../../db/schema";
import { badRequest, notFound } from "../helpers/errors";
import { defineOp, idParam, jsonBody, jsonResponse, z } from "../helpers/openapi";
import { MAX_SNIPPET_BYTES, activeHtmlFiles, assertSnippets, injectionView, isHtmlPath, validateSnippet } from "../services/injection";
import { requireSiteAccess } from "../services/sites";
import type { AppEnv } from "../types";

const siteParam = z.object({ id: idParam("id", "st_a1b2c3d4e5f6g7h8") });
const snippet = z.string().max(MAX_SNIPPET_BYTES * 2).openapi({ description: `HTML, up to ${MAX_SNIPPET_BYTES / 1024} KB` });

const InjectionSchema = z
  .object({
    settings: z.object({ headEnabled: z.boolean(), bodyEnabled: z.boolean() }),
    headContent: z.string(),
    bodyContent: z.string(),
  })
  .openapi("Injection");

const validateOp = defineOp({
  method: "post", path: "/api/sites/{id}/injection/validate", operationId: "validateInjection", summary: "Check snippets for HTML mistakes", tags: ["Injection"], access: "user",
  cli: "injection validate", cliExample: "agenticpages injection validate st_xxx --head head.html --body body.html",
  request: { params: siteParam, body: jsonBody(z.object({ headContent: snippet.optional(), bodyContent: snippet.optional() })) },
  responses: { 200: jsonResponse(z.object({ valid: z.boolean(), errors: z.array(z.string()) }).openapi("InjectionCheck")) },
});
const getOp = defineOp({
  method: "get", path: "/api/sites/{id}/injection", operationId: "getInjection", summary: "A site's snippets", tags: ["Injection"], access: "user",
  cli: "injection get", cliExample: "agenticpages injection get st_xxx", request: { params: siteParam }, responses: { 200: jsonResponse(InjectionSchema) },
});
const putOp = defineOp({
  method: "put", path: "/api/sites/{id}/injection", operationId: "setInjection", tags: ["Injection"], access: "user",
  summary: "Set a site's snippets",
  description: "The head snippet goes right after the opening head tag and the body snippet right before the closing body tag, on every HTML page. Fields you leave out stay as they are.",
  cli: "injection set", cliExample: "agenticpages injection set st_xxx --head head.html --head-on",
  request: {
    params: siteParam,
    body: jsonBody(z.object({ headEnabled: z.boolean().optional(), bodyEnabled: z.boolean().optional(), headContent: snippet.optional(), bodyContent: snippet.optional() })),
  },
  responses: { 200: jsonResponse(InjectionSchema) },
});
const applyOp = defineOp({
  method: "post", path: "/api/sites/{id}/injection/apply", operationId: "applyInjection", tags: ["Injection"], access: "user",
  summary: "List the pages the snippets apply to",
  description: "Snippets are added while pages are served, so there is nothing to rewrite: this lists the HTML files of the live version that show them.",
  cli: "injection apply", cliExample: "agenticpages injection apply st_xxx", request: { params: siteParam },
  responses: { 200: jsonResponse(z.object({ files: z.array(z.object({ path: z.string(), size: z.number().int() })), total: z.number().int() }).openapi("InjectionApplied")) },
});
const applyFileOp = defineOp({
  method: "post", path: "/api/sites/{id}/injection/apply-file", operationId: "applyInjectionToFile", tags: ["Injection"], access: "user",
  summary: "Check that one page gets the snippets",
  cli: "injection apply", cliExample: "agenticpages injection apply st_xxx --file index.html",
  request: { params: siteParam, body: jsonBody(z.object({ fileKey: z.string().min(1).max(1024).openapi({ example: "index.html" }) })) },
  responses: { 200: jsonResponse(z.object({ success: z.literal(true), fileKey: z.string() }).openapi("InjectionFileApplied")) },
});

export function registerInjection(api: OpenAPIHono<AppEnv>) {
  api.openapi(validateOp, async (c) => {
    await requireSiteAccess(c, c.req.valid("param").id);
    const body = c.req.valid("json");
    const errors = [
      ...validateSnippet(body.headContent ?? "").map((e) => `head: ${e}`),
      ...validateSnippet(body.bodyContent ?? "").map((e) => `body: ${e}`),
    ];
    return c.json({ valid: errors.length === 0, errors }, 200);
  });

  api.openapi(getOp, async (c) => {
    const site = await requireSiteAccess(c, c.req.valid("param").id);
    return c.json(injectionView(site), 200);
  });

  api.openapi(putOp, async (c) => {
    const site = await requireSiteAccess(c, c.req.valid("param").id);
    const body = c.req.valid("json");
    const next = {
      headEnabled: body.headEnabled ?? site.headEnabled,
      bodyEnabled: body.bodyEnabled ?? site.bodyEnabled,
      headContent: body.headContent ?? site.headContent,
      bodyContent: body.bodyContent ?? site.bodyContent,
    };
    assertSnippets(next.headContent, next.bodyContent);
    await c.get("db").update(sites).set({ ...next, updatedAt: new Date() }).where(eq(sites.id, site.id));
    return c.json(injectionView(next), 200);
  });

  api.openapi(applyOp, async (c) => {
    const site = await requireSiteAccess(c, c.req.valid("param").id);
    const list = await activeHtmlFiles(c.get("db"), site);
    return c.json({ files: list.map((f) => ({ path: f.path, size: f.size })), total: list.length }, 200);
  });

  api.openapi(applyFileOp, async (c) => {
    const site = await requireSiteAccess(c, c.req.valid("param").id);
    const { fileKey } = c.req.valid("json");
    if (!isHtmlPath(fileKey)) throw badRequest("Snippets apply to .html and .htm files only", "not_html");
    const list = await activeHtmlFiles(c.get("db"), site);
    if (!list.some((f) => f.path === fileKey)) throw notFound("No such page in the live version");
    return c.json({ success: true as const, fileKey }, 200);
  });
}
