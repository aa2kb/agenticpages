import { defineOp, jsonResponse, z } from "../../helpers/openapi";
import { textResponse } from "./text-response";

const SKILL_TAG = "Agents";

const notAvailable = z.object({ error: z.object({ code: z.string(), message: z.string() }) });

/** `GET /install.sh` */
export const installSh = defineOp({
  method: "get",
  path: "/install.sh",
  operationId: "getInstallScript",
  summary: "Install the CLI",
  description:
    "A small shell script that downloads the `agenticpages` CLI into `~/.agenticpages/bin`. Run it with `curl -fsSL <url>/install.sh | sh`. It needs Node 20 or newer and never uses sudo.",
  tags: [SKILL_TAG],
  access: "public",
  noCli: "This is the CLI's installer.",
  responses: { 200: textResponse("A POSIX shell script", "text/x-shellscript") },
});

/** `GET /cli/agenticpages.mjs` */
export const cliBundle = defineOp({
  method: "get",
  path: "/cli/agenticpages.mjs",
  operationId: "getCliBundle",
  summary: "The CLI as one JavaScript file",
  description:
    "The whole `agenticpages` CLI in a single ES module. Run it with `node agenticpages.mjs`.",
  tags: [SKILL_TAG],
  access: "public",
  noCli: "This is the CLI itself.",
  responses: {
    200: textResponse("The CLI bundle", "text/javascript"),
    404: jsonResponse(notAvailable, "The CLI file is not part of this deployment"),
  },
});

const CliFile = z.object({ name: z.string(), url: z.string(), available: z.boolean() });

/** `GET /cli` */
export const cliListing = defineOp({
  method: "get",
  path: "/cli",
  operationId: "listCliFiles",
  summary: "List the CLI install files",
  tags: [SKILL_TAG],
  access: "public",
  noCli: "This lists the CLI's own install files.",
  responses: {
    200: jsonResponse(z.object({ install: z.string(), files: z.array(CliFile) })),
  },
});
