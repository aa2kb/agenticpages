import type { OpenAPIHono } from "@hono/zod-openapi";
import type { Context } from "hono";

import { buildTextHeaders } from "../../agent/build-text-headers";
import { fetchCliFile } from "../../agent/fetch-cli-file";
import { buildInstallScript, CLI_ASSETS } from "../../agent/install";
import { listCliFiles } from "../../agent/list-cli-files";
import { SHORT_CACHE } from "../../agent/short-cache";
import { urlsFromEnv } from "../../agent/urls";
import { serveOperation } from "../../helpers/serve-operation";
import type { AppEnv } from "../../types";
import { cliBundle, cliListing, installSh } from "./cli-operations";

const NO_BUNDLE = {
  error: {
    code: "cli_not_available",
    message:
      "This deployment has no CLI file yet. Use the API instead: see /api/openapi.json and /llms.txt",
  },
};

/** The install script from the static assets, or the built-in copy. */
async function serveInstallScript(c: Context<AppEnv>): Promise<Response> {
  const found = await fetchCliFile(c.env, CLI_ASSETS["install.sh"]);
  const script = found === null ? buildInstallScript(urlsFromEnv(c.env)) : found.body;
  return new Response(script, { headers: buildTextHeaders("text/x-shellscript") });
}

async function serveBundle(c: Context<AppEnv>): Promise<Response> {
  const found = await fetchCliFile(c.env, CLI_ASSETS["agenticpages.mjs"]);
  return found === null
    ? c.json(NO_BUNDLE, 404)
    : new Response(found.body, { headers: buildTextHeaders("text/javascript") });
}

async function serveListing(c: Context<AppEnv>): Promise<Response> {
  const { publicUrl } = urlsFromEnv(c.env);
  const files = await listCliFiles(c.env, publicUrl);
  const install = `curl -fsSL ${publicUrl}/install.sh | sh`;
  return c.json({ install, files }, 200, { "cache-control": SHORT_CACHE });
}

/** Registers the files that install the CLI. */
export function registerCliFiles(api: OpenAPIHono<AppEnv>): void {
  serveOperation(api, installSh, serveInstallScript);
  serveOperation(api, cliBundle, serveBundle);
  serveOperation(api, cliListing, serveListing);
  // The same listing with a trailing slash.
  api.on("GET", "/cli/", serveListing);
}
