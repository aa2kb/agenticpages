/**
 * Void project config (https://void.cloud/guide/). One Worker "agenticpages", deployed by `void deploy` from GitHub Actions.
 * The config below is production. Local dev (ops/scripts/dev.sh sets AGENTICPAGES_LOCAL=1) swaps in local vars and names.
 * Resource ids are recorded in void.lock.json. Secrets are never stored here (docs/deploy.md).
 * Auth is Clerk only (docs/decisions/auth-session.md): never enable Void's built-in auth.
 * Hosts: app.agenticpages.dev (API, MCP, readiness), workspace and source hosts plus verified customer domains, and the API,
 * MCP and CLI paths on agenticpages.dev (APEX_API_PATHS) and the docs (APEX_DOCS_PATHS: /docs, /docs/api-reference and
 * their hashed files under /_docs/) reach this Worker; middleware/01.hosts.ts routes by exact hostname. The landing and
 * blog pages on agenticpages.dev are a separate Worker from the private landing repo (docs/docs-hosting.md).
 */
import { defineConfig } from "void/config";
import { z } from "zod";

const setting = z.string().optional();
/** The build settings that the release job and ops/scripts/dev.sh export. */
const { env } = z
  .object({
    env: z.object({
      AGENTICPAGES_LOCAL: setting,
      CLERK_PUBLISHABLE_KEY: setting,
      GITHUB_SHA: setting,
      KEEP_CONSOLE_ORIGIN: setting,
      SOURCE_SITES: setting,
      VITE_CLERK_PUBLISHABLE_KEY: setting,
    }),
  })
  .parse(process);

const local = env.AGENTICPAGES_LOCAL === "1";

// The console reads Clerk's publishable key (public, pk_…) from /config.json at runtime. CI and ops/scripts/dev.sh export it.
const clerkPublishableKey = env.CLERK_PUBLISHABLE_KEY ?? env.VITE_CLERK_PUBLISHABLE_KEY;
const consoleVars = clerkPublishableKey ? { CLERK_PUBLISHABLE_KEY: clerkPublishableKey } : {};
// The commit being deployed (CI sets GITHUB_SHA); shown as `version` by /api/health.
const buildVars = env.GITHUB_SHA ? { GIT_SHA: env.GITHUB_SHA.slice(0, 12) } : {};

// Keep individually provisioned source domains through cutover. The source parent provides wildcard TLS.
const sourceSites = (env.SOURCE_SITES ?? "")
  .split(",")
  .map((s) => s.trim())
  .filter(Boolean);
if (sourceSites.some((s) => !/^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/.test(s))) {
  throw new Error("Invalid source site label");
}
const productionVars = {
  WORKSPACE_VIEWER: "1",
  BASE_DOMAIN: "agenticpages.dev",
  PUBLIC_URL: "https://agenticpages.dev",
  APP_URL: "https://app.agenticpages.dev",
  CLERK_AUTHORIZED_PARTIES: "https://app.agenticpages.dev",
  CF_ACCOUNT_ID: "64e6e56e7d342bfe6dcd236c667a1695",
  CF_ZONE_ID: "734f3b651c88e18980ee56eda23213e8",
  SAAS_CNAME_TARGET: "edge.agenticpages.dev",
  EMAIL_FROM: "no-reply@mail.agenticpages.dev",
  EMAIL_MONTHLY_CAP: "2500",
  ADMIN_EMAILS: "aminahmedkhan@gmail.com",
};

const localVars = {
  BASE_DOMAIN: "localhost",
  PUBLIC_URL: "http://localhost:5199",
  APP_URL: "http://app.localhost:5199",
  EMAIL_FROM: "no-reply@mail.agenticpages.dev",
  EMAIL_DELIVERY: "log",
  EMAIL_MONTHLY_CAP: "2500",
  SAAS_CNAME_TARGET: "edge.agenticpages.dev",
  SAAS_MODE: "simulate",
  ADMIN_EMAILS: "dev@example.com",
};

// Apex paths this Worker answers (route patterns; "*" only at the end). Keep in step with API_PREFIXES in lib/handle.ts.
export const APEX_API_PATHS = [
  "/api",
  "/api/*",
  "/mcp*",
  "/llms.txt",
  "/llms-full.txt",
  "/skill.md",
  "/.well-known/skill.md",
  "/cli",
  "/cli/*",
  "/install.sh",
];

// Authentication and workspace requests use /api. Clerk pages and /connect/device belong to the console.
// A trailing wildcard also covers query strings. The console's app-host route beats the zone-wide site route.
export const APP_API_PATHS = ["/api*", "/mcp*", "/__void/*"];

// Docs paths on the apex. The docs ship with this Worker, so a landing release can never break or redeploy them.
// /_docs/* holds this Worker's hashed files (vite.config.ts assetsDir); the landing Worker owns /assets/*.
export const APEX_DOCS_PATHS = ["/docs*", "/_docs/*"];

export default defineConfig({
  worker: {
    compatibility_date: "2026-12-01",
    compatibility_flags: ["nodejs_compat"],
  },
  cloudflare: {
    name: "agenticpages",
    placement: { region: "aws:eu-central-1" },
    workers_dev: false,
    // Void refuses to deploy over an existing Worker unless routes, workers_dev and preview_urls are all stated.
    preview_urls: false,
    vars: { ...(local ? localVars : productionVars), ...consoleVars, ...buildVars },
    send_email: [{ name: "EMAIL" }],
    analytics_engine_datasets: [
      { binding: "HITS", dataset: local ? "agenticpages_hits_local" : "agenticpages_hits" },
    ],
    r2_buckets: [
      { binding: "SITES", bucket_name: local ? "agenticpages-sites-local" : "agenticpages-sites" },
    ],
    // The release job supplies the real binding ID after checking the target account.
    hyperdrive: [{ binding: "HYPERDRIVE", id: "00000000000000000000000000000000" }],
    // The public pages on agenticpages.dev are their own Worker (zone route agenticpages.dev/*). The more specific apex
    // routes below keep the API, MCP, CLI, agent files (they mirror API_PREFIXES in lib/handle.ts) and docs on this Worker.
    // Void probes the first whole host. www reaches this Worker even before cutover via the zone-wide route.
    routes: local
      ? []
      : [
          { pattern: "www.agenticpages.dev/*", zone_name: "agenticpages.dev" },
          ...APP_API_PATHS.map((path) => ({
            pattern: `app.agenticpages.dev${path}`,
            zone_name: "agenticpages.dev",
          })),
          // Keep the existing origin only during the first split deployment. Subsequent releases cannot claim it.
          ...(env.KEEP_CONSOLE_ORIGIN === "1"
            ? [{ pattern: "app.agenticpages.dev", custom_domain: true as const }]
            : []),
          { pattern: "agenticpages.dev", custom_domain: true },
          { pattern: "source.agenticpages.dev", custom_domain: true },
          ...sourceSites.map((label) => ({
            pattern: `${label}.source.agenticpages.dev`,
            custom_domain: true as const,
          })),
          ...[...APEX_API_PATHS, ...APEX_DOCS_PATHS].map((path) => ({
            pattern: `agenticpages.dev${path}`,
            zone_name: "agenticpages.dev",
          })),
          { pattern: "*/*", zone_name: "agenticpages.dev" },
        ],
    observability: { enabled: true },
    upload_source_maps: true,
  },
});
