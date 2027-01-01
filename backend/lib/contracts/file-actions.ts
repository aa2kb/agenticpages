import { defineOp, ErrorBody, jsonBody, jsonResponse, z } from "../helpers/openapi";
import { MAX_PATH_LENGTH } from "../helpers/paths";
import { VersionSchema } from "../services/siteviews";
import { versionParam } from "./file-upload";

export const previewFile = defineOp({
  method: "get",
  path: "/api/sites/{id}/versions/{version}/files/preview",
  operationId: "previewFile",
  summary: "Read a versioned file for preview",
  description:
    "Editors and managers only. Fetch the bytes with credentials. Use the file list for type information. Never execute this data on the app origin.",
  tags: ["Files"],
  access: "user",
  cli: "files preview",
  cliExample: "agenticpages files preview my-portfolio 3 assets/style.css --output style.css",
  request: {
    params: versionParam,
    query: z.object({
      path: z.string().min(1).max(MAX_PATH_LENGTH).openapi({ example: "assets/style.css" }),
    }),
  },
  responses: {
    200: {
      description: "File bytes, attachment only",
      content: {
        "application/octet-stream": { schema: z.string().openapi({ format: "binary" }) },
      },
    },
  },
});
const transferBody = z
  .object({
    action: z.enum(["copy", "move"]),
    from: z.string().min(1).max(MAX_PATH_LENGTH).openapi({ example: "docs/" }),
    to: z.string().min(1).max(MAX_PATH_LENGTH).openapi({ example: "archive/docs/" }),
  })
  .strict();
const transferResponse200 = z.object({ version: VersionSchema });

export const transfer = defineOp({
  method: "post",
  path: "/api/sites/{id}/versions/{version}/files/transfer",
  operationId: "transferFiles",
  summary: "Copy or move a file or folder in a cloned draft",
  description:
    "Requires edit access. Clone the live version with baseVersion first. Provide full relative paths, ending both in / for folders. Moves preserve dates and follow the default page. Copies start with new dates. No overwrites or merges. Activate separately with expectedActive.",
  tags: ["Files"],
  access: "user",
  cli: "files transfer",
  cliExample: "agenticpages files transfer my-portfolio 3 move docs/ archive/docs/",
  request: {
    params: versionParam,
    body: jsonBody(transferBody),
  },
  responses: {
    200: jsonResponse(transferResponse200),
    409: jsonResponse(ErrorBody, "Destination occupied or draft unavailable"),
    413: jsonResponse(ErrorBody, "Too many files"),
  },
});
const deleteFileBody = z.object({
  path: z.string().min(1).max(MAX_PATH_LENGTH).openapi({ example: "old/page.html" }),
});
const deleteFileResponse200 = z.object({ ok: z.literal(true), version: VersionSchema });

export const deleteFile = defineOp({
  method: "delete",
  path: "/api/sites/{id}/versions/{version}/files",
  operationId: "deleteFile",
  summary: "Delete a file from a version",
  description: "If it was the default page, the default page is chosen again from what is left.",
  tags: ["Files"],
  access: "user",
  cli: "files delete",
  cliExample: "agenticpages files delete st_a1b2c3d4e5f6g7h8 3 old/page.html",
  request: {
    params: versionParam,
    body: jsonBody(deleteFileBody),
  },
  responses: { 200: jsonResponse(deleteFileResponse200) },
});
