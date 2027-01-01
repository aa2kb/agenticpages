import { defineOp, ErrorBody, jsonBody, jsonResponse, z } from "../helpers/openapi";
import { MAX_PATH_LENGTH } from "../helpers/paths";
import { OptionalPageQuery, PageMetaSchema } from "../helpers/schemas";
import { MAX_FILES_PER_VERSION, MAX_FILE_BYTES } from "../services/files";
import { VersionSchema } from "../services/siteviews";
import { versionParam, filePathParam, FileSchema, Sha256 } from "./file-upload";

const TOKEN_LENGTH = 2048;
const putFileResponse200 = z.object({ file: FileSchema, version: VersionSchema });

export const putFile = defineOp({
  method: "put",
  path: "/api/sites/{id}/versions/{version}/files/{path}",
  operationId: "putFile",
  summary: "Upload one file",
  description:
    `Send the raw bytes as the body (up to ${MAX_FILE_BYTES / 1024 / 1024} MB). Authenticate with an API key or with the \`token\` query parameter from \`presign\`. ` +
    "Send `x-content-sha256` to have the server check the bytes it received. Browser requests with a console session cookie require the console origin and `x-ap-csrf: 1`, even on a signed link. Independent paths may upload in parallel. Repeating the same PUT replaces only that path.",
  tags: ["Files"],
  access: "public",
  cli: "publish",
  cliExample: "agenticpages publish ./dist --site st_a1b2c3d4e5f6g7h8",
  request: {
    params: filePathParam,
    query: z.object({
      token: z
        .string()
        .max(TOKEN_LENGTH)
        .optional()
        .openapi({ description: "Signed upload token. Not needed with an API key." }),
    }),
    headers: z.object({
      "x-content-sha256": Sha256.optional(),
      "x-ap-csrf": z
        .literal("1")
        .optional()
        .openapi({ description: "Required for console session writes." }),
    }),
    body: {
      required: true,
      content: { "application/octet-stream": { schema: z.string().openapi({ format: "binary" }) } },
    },
  },
  responses: {
    200: jsonResponse(putFileResponse200),
    401: jsonResponse(ErrorBody, "No valid upload link, key or session"),
    403: jsonResponse(ErrorBody, "Missing console write proof or insufficient permissions"),
    409: jsonResponse(ErrorBody, "File list changed during upload"),
  },
});
const manifestBody = z.object({
  files: z
    .array(
      z.object({
        path: z.string().min(1).max(MAX_PATH_LENGTH),
        sha256: Sha256,
        size: z.number().int().min(0).max(MAX_FILE_BYTES),
      }),
    )
    .max(MAX_FILES_PER_VERSION),
});
const manifestResponse200 = z.object({
  registered: z.array(z.string()),
  missing: z.array(z.object({ path: z.string(), sha256: Sha256, size: z.number().int() })),
  version: VersionSchema,
});

export const manifest = defineOp({
  method: "post",
  path: "/api/sites/{id}/versions/{version}/manifest",
  operationId: "diffManifest",
  summary: "Find out which files still need uploading",
  description:
    "Send every file of the new site as `{path, sha256, size}`. Files whose bytes the site already stores are added to the version right away (nothing to upload). " +
    "The rest come back in `missing`; upload those with `presign` and `PUT`.",
  tags: ["Files"],
  access: "user",
  cli: "publish",
  cliExample: "agenticpages publish ./dist --site st_a1b2c3d4e5f6g7h8 --activate",
  request: {
    params: versionParam,
    body: jsonBody(manifestBody),
  },
  responses: {
    200: jsonResponse(manifestResponse200),
  },
});
const listFilesResponse200 = z.object({
  version: VersionSchema,
  files: z.array(
    FileSchema.extend({
      createdAt: z.iso.datetime().openapi({
        description:
          "Created here in UTC. Clones and moves preserve this time. Older files use their recorded row creation time.",
      }),
      modifiedAt: z.iso.datetime().openapi({
        description:
          "Last content change in UTC, falling back to createdAt when no change was recorded.",
      }),
    }),
  ),
  page: PageMetaSchema,
});

export const listFiles = defineOp({
  method: "get",
  path: "/api/sites/{id}/versions/{version}/files",
  operationId: "listFiles",
  summary: "List the files of a version",
  tags: ["Files"],
  access: "user",
  cli: "files list",
  cliExample: "agenticpages files list st_a1b2c3d4e5f6g7h8 3",
  request: { params: versionParam, query: OptionalPageQuery },
  responses: {
    200: jsonResponse(listFilesResponse200),
  },
});
