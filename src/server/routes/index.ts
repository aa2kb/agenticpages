import type { OpenAPIHono } from "@hono/zod-openapi";
import type { AppEnv } from "../types";
import { registerAdmin } from "./admin";
import { registerAgent } from "./agent";
import { registerAnalytics } from "./analytics";
import { registerConnect } from "./connect";
import { registerCron } from "./cron";
import { registerDomains } from "./domains";
import { registerFiles } from "./files";
import { registerInjection } from "./injection";
import { registerKeys } from "./keys";
import { registerSession } from "./session";
import { registerShares } from "./shares";
import { registerSites } from "./sites";
import { registerVersions } from "./versions";
import { registerWebhooks } from "./webhooks";

/** Every API route module. Each one owns its file; add new modules here. */
export function registerRoutes(api: OpenAPIHono<AppEnv>) {
  registerSession(api);
  registerKeys(api);
  registerConnect(api);
  registerAdmin(api);
  registerWebhooks(api);
  registerSites(api);
  registerShares(api);
  registerVersions(api);
  registerFiles(api);
  registerDomains(api);
  registerInjection(api);
  registerAnalytics(api);
  registerCron(api);
  registerAgent(api);
}
