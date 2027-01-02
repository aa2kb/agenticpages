import { writeFile } from "node:fs/promises";
import { resolve } from "node:path";

import { bytes, table } from "../output";
import { contentReplies } from "../replies/content";
import { UsageError } from "../types";
import type { Command } from "../types";
import { intArg } from "./integer-argument";
import { listOrEmpty } from "./list-or-empty";
import { paging } from "./paging";
import { plural } from "./plural";
import { sid } from "./site-id";
import { siteArg, siteWorkspace, versionArg, pageFlags } from "./site-options";
import { uploadFiles } from "./upload-files";

export const filesCommands: Command[] = [
  {
    path: "files upload",
    summary: "Upload files, folders or one .zip into a version.",
    ops: ["uploadFiles"],
    args: [
      siteArg,
      versionArg,
      {
        name: "paths",
        required: true,
        variadic: true,
        description: "Files, folders or a single .zip.",
      },
    ],
    flags: [
      siteWorkspace,
      {
        name: "keep-folders",
        type: "boolean",
        description: "Include each selected directory name in the uploaded path.",
      },
      {
        name: "prefix",
        type: "string",
        value: "<folder>",
        description: "Store everything under this folder in the site.",
      },
    ],
    examples: [
      "agenticpages files upload my-portfolio 3 ./index.html ./style.css",
      "agenticpages files upload my-portfolio 3 ./site.zip",
      "agenticpages files upload my-portfolio 3 ./img --prefix assets",
    ],
    run: uploadFiles,
  },
  {
    path: "files list",
    summary: "List a version’s files with creation and content modification times in UTC.",
    ops: ["listFiles"],
    args: [siteArg, versionArg],
    flags: [...pageFlags, siteWorkspace],
    examples: ["agenticpages files list my-portfolio 3"],
    async run(ctx) {
      const res = await ctx.api.request(
        "GET",
        `/api/sites/${await sid(ctx)}/versions/${intArg(ctx, "version")}/files`,
        { check: contentReplies.filesList, query: paging(ctx) },
      );
      ctx.out.data(
        res,
        () =>
          listOrEmpty({
            rows: res.files,
            body: () =>
              table(
                ["PATH", "SIZE", "CREATED", "MODIFIED"],
                res.files.map((file) => [
                  file.path,
                  bytes(file.size),
                  file.createdAt,
                  file.modifiedAt,
                ]),
                ctx.out.style,
              ),
            empty: "No files in this version.",
            ctx,
          }),
        () => res.files.map((f) => f.path).join("\n"),
      );
    },
  },
  {
    path: "files preview",
    summary: "Save a file from a specific version for local preview. Requires edit access.",
    ops: ["previewFile"],
    args: [
      siteArg,
      versionArg,
      { name: "path", required: true, description: "Complete file path in the version." },
    ],
    flags: [
      siteWorkspace,
      {
        name: "output",
        type: "string",
        value: "<file>",
        description: "Required local filename. Existing files are never replaced.",
      },
    ],
    examples: ["agenticpages files preview my-portfolio 3 assets/style.css --output style.css"],
    async run(ctx) {
      const output = ctx.str("output");
      if (!output) throw new UsageError("Choose a new local file with --output.");
      const path = ctx.arg("path");
      const data = await ctx.api.request(
        "GET",
        `/api/sites/${await sid(ctx)}/versions/${intArg(ctx, "version")}/files/preview`,
        { check: contentReplies.bytes, binary: true, query: { path } },
      );
      await writeFile(resolve(ctx.io.cwd, output), data, { flag: "wx", mode: 0o600 });
      ctx.out.data(
        { path, output, size: data.length },
        () => `Saved ${bytes(data.length)} to ${output}`,
        () => output,
      );
    },
  },
  {
    path: "files transfer",
    summary:
      "Copy or move a file or folder in a draft cloned from the live version. Activate separately.",
    ops: ["transferFiles"],
    args: [
      siteArg,
      versionArg,
      { name: "action", required: true, description: "copy or move." },
      { name: "from", required: true, description: "Source path. End folders with /." },
      {
        name: "to",
        required: true,
        description:
          "Full new path including the name. End folders with /. Existing paths are never replaced.",
      },
    ],
    flags: [siteWorkspace],
    examples: [
      "agenticpages files transfer my-portfolio 3 copy index.html backup.html",
      "agenticpages files transfer my-portfolio 3 move docs/ archive/docs/",
    ],
    async run(ctx) {
      const action = ctx.arg("action");
      if (action !== "copy" && action !== "move") throw new UsageError("Use copy or move");
      const json = { action, from: ctx.arg("from"), to: ctx.arg("to") };
      const res = await ctx.api.request(
        "POST",
        `/api/sites/${await sid(ctx)}/versions/${intArg(ctx, "version")}/files/transfer`,
        { check: contentReplies.versionDetail, json },
      );
      ctx.out.data(
        res,
        () =>
          `${action === "move" ? "Moved" : "Copied"} ${json.from} to ${json.to} in draft ${res.version.version}.`,
      );
    },
  },
  {
    path: "files delete",
    summary: "Delete one file from a version.",
    ops: ["deleteFile"],
    args: [
      siteArg,
      versionArg,
      { name: "path", required: true, description: "Path of the file inside the site." },
    ],
    flags: [siteWorkspace],
    examples: [
      "agenticpages files delete my-portfolio 3 old/page.html",
      "agenticpages files delete my-portfolio 3 old/page.html --yes",
    ],
    async run(ctx) {
      const id = await sid(ctx);
      const version = intArg(ctx, "version");
      await ctx.confirm(`Delete ${ctx.arg("path")} from version ${version}?`);
      const res = await ctx.api.request("DELETE", `/api/sites/${id}/versions/${version}/files`, {
        check: contentReplies.versionDetail,
        json: { path: ctx.arg("path") },
      });
      ctx.out.data(
        res,
        () =>
          `Deleted ${ctx.arg("path")}. Version ${res.version.version} has ${plural(res.version.fileCount, "file")}.`,
      );
    },
  },
];
