import type { OpenAPIHono } from "@hono/zod-openapi";

import type { AppEnv } from "../types";
import { registerDashboard } from "./dashboard";
import { registerPageStats } from "./page-stats";
import { registerVisitors } from "./register-visitors";
import { registerReports } from "./reports";
import { registerVisitorActivity } from "./visitor-activity";
import { registerWorkspaceAnalytics } from "./workspace-analytics";

/** Register the workspace visitor and page traffic reports. */
export function registerInsights(api: OpenAPIHono<AppEnv>): void {
  registerReports(api);
  registerVisitorActivity(api);
  registerDashboard(api);

  registerVisitors(api);
  registerWorkspaceAnalytics(api);
  registerPageStats(api);
}
