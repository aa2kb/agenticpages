/**
 * Environment schema (https://void.cloud/guide/env-vars). Server secrets only; plain settings are `vars` in void.config.ts.
 * Server keys are optional on purpose: with a required key, `vite dev` turns the shell value into a var that clashes
 * with the required-secret binding ("Worker var … conflicts with a Cloudflare binding"). docs/deploy.md
 */
import { defineEnv, string } from "void/env";

export default defineEnv({
  /** Clerk secret key: verifies the sign-in exchange and the webhook user sync (docs/decisions/auth-session.md). */
  CLERK_SECRET_KEY: string().optional(),
  /** Clerk webhook signing secret (Svix) for user sync. */
  CLERK_WEBHOOK_SIGNING_SECRET: string().optional(),
  /** 32-byte base64 key: encrypts one-time device-flow keys and signs viewer cookies. */
  TOKEN_ENCRYPTION_KEY: string().optional(),
  /** Bearer token for the cron endpoints that Cron Triggers do not call directly (kept for parity, optional). */
  SERVICE_ACCOUNT_API_TOKEN: string().optional(),
  /** Read-only Account Analytics token for the Analytics Engine SQL API (production). */
  CF_ANALYTICS_TOKEN: string().optional(),
  /** Custom Hostnames token for Cloudflare for SaaS (production). */
  CF_SAAS_TOKEN: string().optional(),
  COVER_API_KEY: string().optional(),
  COVER_GENERATION: string().optional(),
});
