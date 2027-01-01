import type { OpenAPIHono } from "@hono/zod-openapi";

import type { AppEnv } from "../types";
import { registerFileActions } from "./file-actions";
import { registerFileManifest } from "./file-manifest";
import { registerFileUpload } from "./file-upload";
import { registerSingleUpload } from "./single-upload";

/** Register file reads, uploads, transfers and deletion. */
export function registerFiles(api: OpenAPIHono<AppEnv>): void {
  registerFileActions(api);
  registerFileManifest(api);
  registerFileUpload(api);
  registerSingleUpload(api);
}
