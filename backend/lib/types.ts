import type { Pool } from "pg";

import type { ApiKey, Session, User } from "../db/schema";
import type { Db } from "./helpers/db";

/** Bindings and settings the Worker gets (void.config.ts + env.ts). */
export type Bindings = {
  DB: Pool;
  AP_READ_ONLY?: string;
  SITES: R2Bucket;
  PUBLISHED_SITES?: R2Bucket;
  ROUTES?: KVNamespace;
  ASSETS: Fetcher;
  EMAIL: SendEmail;
  HITS?: AnalyticsEngineDataset;
  BASE_DOMAIN: string;
  RESERVED_EXTRA?: string;
  WORKSPACE_HTTPS?: string;
  SOURCE_SITES?: string;
  WORKSPACE_VIEWER?: string;
  PUBLIC_URL: string;
  APP_URL: string;
  SAAS_CNAME_TARGET: string;
  SAAS_MODE?: string;
  EMAIL_FROM: string;
  EMAIL_DELIVERY?: string;
  EMAIL_MONTHLY_CAP?: string;
  ADMIN_EMAILS?: string;
  CLERK_AUTHORIZED_PARTIES?: string;
  /** Clerk publishable key (pk_…, public). The console reads it from /config.json. */
  CLERK_PUBLISHABLE_KEY?: string;
  CF_ACCOUNT_ID?: string;
  CF_ZONE_ID?: string;
  CLERK_SECRET_KEY?: string;
  CLERK_INSTANCE_ID?: string;
  CLERK_WEBHOOK_SIGNING_SECRET?: string;
  TOKEN_ENCRYPTION_KEY?: string;
  SERVICE_ACCOUNT_API_TOKEN?: string;
  CF_ANALYTICS_TOKEN?: string;
  CF_SAAS_TOKEN?: string;
  /** Git commit of the deployed build, shown by /api/health (set by the deploy). */
  GIT_SHA?: string;
};

export type Variables = {
  db: Db;
  user: User;
  /** How the caller proved who they are. */
  via: "session" | "api_key";
  session?: Session;
  apiKey?: ApiKey;
  /** `x-request-id` of this request (echoed or generated), also in error bodies. */
  requestId: string;
};

export type AppEnv = { Bindings: Bindings; Variables: Variables };
