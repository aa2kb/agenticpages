import { defineOp, idParam, jsonBody, jsonResponse, z } from "../helpers/openapi";
import { MAX_PATH_LENGTH } from "../helpers/paths";
import { MAX_FILES_PER_REQUEST, MAX_FILE_BYTES, MAX_REQUEST_BYTES } from "../services/files";
import { VersionSchema } from "../services/siteviews";

const siteParam = z.object({ id: idParam("id") });

export const versionParam = siteParam.extend({
  version: z.coerce
    .number()
    .int()
    .min(0)
    .openapi({ param: { name: "version", in: "path" }, example: 1 }),
});

export const filePathParam = versionParam.extend({
  path: z
    .string()
    .max(MAX_PATH_LENGTH)
    .openapi({
      param: { name: "path", in: "path" },
      example: "css/site.css",
      description: "File path inside the site. Slashes stay as they are.",
    }),
});

export const FileSchema = z
  .object({
    path: z.string().openapi({ example: "index.html" }),
    size: z.number().int().openapi({ description: "Bytes" }),
    contentType: z.string().openapi({ example: "text/html" }),
    hash: z.string().length(64).openapi({
      description: "SHA-256 of the bytes, hex.",
      example: "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855",
    }),
  })
  .openapi("SiteFile");

export const Sha256 = z
  .string()
  .length(64)
  .regex(/^[0-9a-f]{64}$/, "Must be 64 lower-case hex characters")
  .openapi({ example: "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855" });
const uploadResponse200 = z.object({
  version: VersionSchema,
  files: z.array(FileSchema),
  skipped: z.array(z.string()).openapi({ description: "Hidden zip entries that were not stored." }),
});
const uploadResponse413 = z.object({ error: z.object({ code: z.string(), message: z.string() }) });

export const upload = defineOp({
  method: "post",
  path: "/api/sites/{id}/versions/{version}/upload",
  operationId: "uploadFiles",
  summary: "Upload files",
  description:
    `Multipart form with one \`files\` field per file; the file name is its path (use \`css/site.css\` to place it in a folder). ` +
    `A single \`.zip\` is unpacked: hidden entries are skipped and one shared top folder is removed. ` +
    `Limits: ${MAX_FILES_PER_REQUEST} files and ${MAX_FILE_BYTES / 1024 / 1024} MB per file, ${MAX_REQUEST_BYTES / 1024 / 1024} MB per request. ` +
    "Bigger sites are uploaded file by file (see `publish`). A file with an existing path replaces it.",
  tags: ["Files"],
  access: "user",
  cli: "files upload",
  cliExample: "agenticpages files upload st_a1b2c3d4e5f6g7h8 3 ./index.html ./site.zip",
  request: {
    params: versionParam,
    body: {
      required: true,
      content: {
        "multipart/form-data": {
          schema: z.object({
            files: z
              .array(z.string().openapi({ format: "binary" }))
              .max(MAX_FILES_PER_REQUEST)
              .openapi({ description: "One part per file." }),
          }),
        },
      },
    },
  },
  responses: {
    200: jsonResponse(uploadResponse200),
    413: jsonResponse(uploadResponse413, "Too many files or too large"),
  },
});
const presignBody = z.object({
  files: z
    .array(
      z.object({
        path: z.string().min(1).max(MAX_PATH_LENGTH).openapi({ example: "index.html" }),
        contentType: z.string().max(255).optional(),
      }),
    )
    .min(1)
    .max(MAX_FILES_PER_REQUEST),
});
const presignResponse200 = z.object({
  urls: z.array(
    z.object({
      path: z.string(),
      url: z.url(),
      method: z.literal("PUT"),
      expiresAt: z.iso.datetime(),
    }),
  ),
});
const presignResponse503 = z.object({ error: z.object({ code: z.string(), message: z.string() }) });

export const presign = defineOp({
  method: "post",
  path: "/api/sites/{id}/versions/{version}/presign",
  operationId: "presignUploads",
  summary: "Get upload URLs",
  description:
    "One signed URL per file, valid for 1 hour for that exact version and path. PUT the raw bytes without cookies. If the console sends its session cookie, the same-origin write checks still apply.",
  tags: ["Files"],
  access: "user",
  cli: "publish",
  cliExample: "agenticpages publish ./dist --site st_a1b2c3d4e5f6g7h8 --activate",
  request: {
    params: versionParam,
    body: jsonBody(presignBody),
  },
  responses: {
    200: jsonResponse(presignResponse200),
    503: jsonResponse(presignResponse503, "Signing isn't configured"),
  },
});
