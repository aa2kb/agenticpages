import type { OpenAPIHono } from "@hono/zod-openapi";

import type { AppEnv } from "../types";
import { registerAdmin } from "./admin";
import { registerAgent } from "./agent/register-agent";
import { registerAnalytics } from "./analytics";
import { registerComments } from "./comments";
import { registerConnect } from "./connect";
import { registerCron } from "./cron";
import { registerDomains } from "./domains";
import { registerFiles } from "./files";
import { registerInsights } from "./insights";
import { registerKeys } from "./keys";
import { registerPages } from "./pages";
import { registerAvailableDomains } from "./register-available-domains";
import { registerSession } from "./session";
import { registerShares } from "./shares";
import { registerSites } from "./sites";
import { registerVersions } from "./versions";
import { registerViewer } from "./viewer";
import { registerWebhooks } from "./webhooks";
import { registerWorkspaces } from "./workspaces";

/** Every API route module. Each one owns its file; add new modules here. */
export function registerRoutes(api: OpenAPIHono<AppEnv>): void {
  registerSession(api);
  registerKeys(api);
  registerConnect(api);
  registerAdmin(api);
  registerWebhooks(api);
  registerWorkspaces(api);
  registerPages(api);
  registerViewer(api);
  registerComments(api);
  registerInsights(api);
  registerAvailableDomains(api);
  registerSites(api);
  registerShares(api);
  registerVersions(api);
  registerFiles(api);
  registerDomains(api);
  registerAnalytics(api);
  registerCron(api);
  registerAgent(api);
}
