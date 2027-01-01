import type { Pool } from "pg";

import type { ApiKey, Session, User } from "../db/schema";
import type { Db } from "./helpers/db";

/** Bindings and settings the Worker gets (void.config.ts + env.ts). */
export type Bindings = {
  DB: Pool;
  AP_READ_ONLY?: string | undefined;
  SITES: R2Bucket;
  PUBLISHED_SITES?: R2Bucket;
  ROUTES?: KVNamespace;
  /** This Worker's own static files. */
  ASSETS: { fetch: (request: Request) => Promise<Response> };
  EMAIL: SendEmail;
  HITS?: AnalyticsEngineDataset;
  BASE_DOMAIN: string;
  RESERVED_EXTRA?: string | undefined;
  WORKSPACE_HTTPS?: string | undefined;
  SOURCE_SITES?: string | undefined;
  WORKSPACE_VIEWER?: string | undefined;
  PUBLIC_URL: string;
  APP_URL: string;
  SAAS_CNAME_TARGET: string;
  SAAS_MODE?: string | undefined;
  EMAIL_FROM: string;
  EMAIL_DELIVERY?: string | undefined;
  EMAIL_MONTHLY_CAP?: string | undefined;
  ADMIN_EMAILS?: string | undefined;
  CLERK_AUTHORIZED_PARTIES?: string | undefined;
  /** Clerk publishable key (pk_…, public). The console reads it from /config.json. */
  CLERK_PUBLISHABLE_KEY?: string | undefined;
  CF_ACCOUNT_ID?: string | undefined;
  CF_ZONE_ID?: string | undefined;
  CLERK_SECRET_KEY?: string | undefined;
  CLERK_INSTANCE_ID?: string | undefined;
  CLERK_WEBHOOK_SIGNING_SECRET?: string | undefined;
  TOKEN_ENCRYPTION_KEY?: string | undefined;
  SERVICE_ACCOUNT_API_TOKEN?: string | undefined;
  CF_ANALYTICS_TOKEN?: string | undefined;
  CF_SAAS_TOKEN?: string | undefined;
  /** Git commit of the deployed build, shown by /api/health (set by the deploy). */
  GIT_SHA?: string | undefined;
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
