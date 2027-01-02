import type { OpenAPIHono } from "@hono/zod-openapi";

import type { AppEnv } from "../types";
import { registerDirectory } from "./directory-list";
import { registerDrives } from "./drive-list";
import { registerFolders } from "./folder-routes";
import { registerFolderSharing } from "./folder-sharing";
import { registerListFolders } from "./list-folders";
import { registerPageRows } from "./list-page-rows";
import { registerPageDashboard } from "./page-dashboard";
import { registerPageMetric } from "./page-metric";
import { registerStars } from "./register-stars";

export { PageItemSchema } from "../contracts/directory";
export { FolderSchema } from "../contracts/directory";

export { roleOnFolder } from "./role-on-folder";
/** Register the page directory, folders, drives and stars. */
export function registerPages(api: OpenAPIHono<AppEnv>): void {
  registerPageRows(api);
  registerPageMetric(api);
  registerDrives(api);
  registerDirectory(api);
  registerPageDashboard(api);
  registerListFolders(api);
  registerFolders(api);
  registerFolderSharing(api);
  registerStars(api);
}
