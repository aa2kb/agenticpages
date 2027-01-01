import type { Tool } from "../tool-types";
import { findOrCreateSite } from "./find-or-create-site";
import { openVersion } from "./open-version";
import { PUBLISH_SCHEMA } from "./publish-schema";
import { readPublishFiles } from "./read-publish-files";
import { readSite } from "./read-site";
import { requestData } from "./request-data";
import { sitePath } from "./site-path";
import { stopTool } from "./stop-tool";

const BAD_GATEWAY = 502;

const encodePath = (path: string): string =>
  path
    .split("/")
    .map((part) => encodeURIComponent(part))
    .join("/");

/** Publishes a list of files as a site, and creates the site when it is new. */
export const publishSite: Tool = {
  name: "publish_site",
  description:
    "Publish files as a website. Creates the site when it does not exist, makes a new version with exactly these files, and makes it live. " +
    "Returns the live URL. Use it for a whole site; for single changes use the other tools.",
  inputSchema: PUBLISH_SCHEMA,
  annotations: { title: "Publish a site", destructiveHint: false, idempotentHint: false },
  async run(args, call) {
    const files = readPublishFiles(args.files);
    const { created, site } = await findOrCreateSite(call, args);
    const { id } = site;
    if (typeof id !== "string") {
      return stopTool("internal_error", "The API did not return a site id", BAD_GATEWAY);
    }
    const path = sitePath(id);
    const version = await openVersion(call, path, args.version);
    const folder = `${path}/versions/${version}`;
    for (const file of files) {
      // One file at a time: a version takes its files in order, and a failure stops the rest.
      await requestData(call, {
        method: "PUT",
        path: `${folder}/files/${encodePath(file.path)}`,
        body: file.bytes,
        headers: { "content-type": "application/octet-stream" },
      });
    }
    const { defaultPage } = args;
    if (typeof defaultPage === "string") {
      await requestData(call, {
        method: "PUT",
        path: `${folder}/default-page`,
        json: { defaultPage },
      });
    }
    const active = args.activate !== false;
    if (active) {
      await requestData(call, { method: "PUT", path: `${path}/active-version`, json: { version } });
    }
    const fresh = readSite(await requestData(call, { method: "GET", path }));
    const url = fresh.url ?? site.url;
    return {
      status: 200,
      data: {
        site: { id, name: fresh.name ?? site.name, url, host: fresh.host ?? site.host },
        created,
        version,
        files: files.length,
        active,
        url: url ?? null,
      },
    };
  },
};
