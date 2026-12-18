/** Public shapes of sites and versions (OpenAPI schemas and the functions that build them). */
import { z } from "@hono/zod-openapi";
import type { Site, Version } from "../../db/schema";
import { siteHost, siteUrl } from "./sites";
import type { Bindings } from "../types";

export const VersionSchema = z
  .object({
    id: z.string().openapi({ example: "vr_a1b2c3d4e5f6g7h8" }),
    siteId: z.string().openapi({ example: "st_a1b2c3d4e5f6g7h8" }),
    version: z.number().int().openapi({ example: 3, description: "Version number. 0 is the empty version every site starts with." }),
    defaultPage: z.string().nullable().openapi({ example: "index.html", description: "File served at `/`." }),
    fileCount: z.number().int(),
    totalSize: z.number().int().openapi({ description: "Bytes" }),
    active: z.boolean().openapi({ description: "True when this is the version visitors see." }),
    createdBy: z.string(),
    createdAt: z.string().datetime(),
  })
  .openapi("Version");

export const SiteSchema = z
  .object({
    id: z.string().openapi({ example: "st_a1b2c3d4e5f6g7h8" }),
    ownerId: z.string(),
    name: z.string().openapi({ example: "My portfolio" }),
    description: z.string().nullable(),
    subdomain: z.string().openapi({ example: "my-portfolio" }),
    host: z.string().openapi({ example: "my-portfolio.agenticpages.dev" }),
    url: z.string().url().openapi({ example: "https://my-portfolio.agenticpages.dev" }),
    status: z.enum(["active", "deleted"]),
    accessLevel: z.enum(["public", "gated", "private"]),
    activeVersion: z.number().int().nullable(),
    analyticsEnabled: z.boolean(),
    sandbox: z.boolean().openapi({ description: "Serve the site's pages with a sandboxed Content-Security-Policy." }),
    headEnabled: z.boolean(),
    bodyEnabled: z.boolean(),
    analytics: z.object({
      visitors: z.number().int().nullable(),
      pageviews: z.number().int().nullable(),
      sessions: z.number().int().nullable(),
      avgSessionDuration: z.string().nullable(),
      bounceRate: z.string().nullable(),
      syncedAt: z.string().datetime().nullable(),
    }),
    currentVersion: VersionSchema.nullable().optional().openapi({ description: "The active version (only on single-site responses)." }),
    createdAt: z.string().datetime(),
    updatedAt: z.string().datetime(),
  })
  .openapi("Site");

export const versionView = (v: Version, activeVersion: number | null) => ({
  id: v.id,
  siteId: v.siteId,
  version: v.version,
  defaultPage: v.defaultPage,
  fileCount: v.fileCount,
  totalSize: v.totalSize,
  active: v.version === activeVersion,
  createdBy: v.createdBy,
  createdAt: v.createdAt.toISOString(),
});

export function siteView(env: Pick<Bindings, "BASE_DOMAIN">, site: Site, currentVersion?: Version | null) {
  return {
    id: site.id,
    ownerId: site.ownerId,
    name: site.name,
    description: site.description,
    subdomain: site.subdomain,
    host: siteHost(env, site),
    url: siteUrl(env, site),
    status: site.status,
    accessLevel: site.accessLevel,
    activeVersion: site.activeVersion,
    analyticsEnabled: site.analyticsEnabled,
    sandbox: site.sandbox,
    headEnabled: site.headEnabled,
    bodyEnabled: site.bodyEnabled,
    analytics: {
      visitors: site.analyticsVisitors,
      pageviews: site.analyticsPageviews,
      sessions: site.analyticsSessions,
      avgSessionDuration: site.analyticsAvgSessionDuration,
      bounceRate: site.analyticsBounceRate,
      syncedAt: site.analyticsSyncedAt?.toISOString() ?? null,
    },
    ...(currentVersion !== undefined ? { currentVersion: currentVersion ? versionView(currentVersion, site.activeVersion) : null } : {}),
    createdAt: site.createdAt.toISOString(),
    updatedAt: site.updatedAt.toISOString(),
  };
}
