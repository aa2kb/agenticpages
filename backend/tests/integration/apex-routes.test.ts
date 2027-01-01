import { describe, expect, it } from "vitest";

import { API_PREFIXES } from "../../lib/handle";
import config, { APP_API_PATHS, APEX_API_PATHS, APEX_DOCS_PATHS } from "../../void.config";
import { testEnvironment } from "../support/test-environment";

/** Cloudflare route matching for a path pattern: exact, or a prefix when it ends in "*". */
const matches = (pattern: string, path: string): boolean =>
  pattern.endsWith("*") ? path.startsWith(pattern.slice(0, -1)) : path === pattern;
const routed = (path: string): boolean => APEX_API_PATHS.some((p) => matches(p, path));
const docs = (path: string): boolean => APEX_DOCS_PATHS.some((p) => matches(p, path));

it("uses a Frankfurt region hint for the database Worker", () => {
  expect(config.cloudflare.placement).toEqual({ region: "aws:eu-central-1" });
});

describe("apex routes of the API Worker", () => {
  it("cover every API path on the apex, so the landing Worker never answers them", () => {
    for (const prefix of API_PREFIXES) {
      const exact = prefix.replace(/\/$/, "");
      expect(routed(exact), exact).toBe(true);
      if (prefix.endsWith("/")) expect(routed(`${prefix}anything/below`), prefix).toBe(true);
    }
    for (const path of [
      "/api/health",
      "/api/openapi.json",
      "/mcp",
      "/cli/agenticpages.mjs",
      "/install.sh",
      "/llms-full.txt",
    ]) {
      expect(routed(path), path).toBe(true);
    }
  });

  it("keep the docs and their hashed files on this Worker", () => {
    for (const path of [
      "/docs",
      "/docs/",
      "/docs/cli",
      "/docs/cli/sites",
      "/docs/api-reference",
      "/docs/quickstart",
      "/_docs/docs-abc123.css",
    ]) {
      expect(docs(path), path).toBe(true);
    }
  });
});
describe("landing route boundaries", () => {
  it("leave the landing pages and their files to the landing Worker", () => {
    for (const path of [
      "/",
      "/blog",
      "/blog/some-post",
      "/sitemap.xml",
      "/robots.txt",
      "/favicon.ico",
      "/assets/index-abc.js",
      "/app",
      "/apidocs",
    ]) {
      expect(routed(path) || docs(path), path).toBe(false);
    }
  });

  it("use only Cloudflare route patterns (a single trailing wildcard)", () => {
    for (const requestPath of [...APEX_API_PATHS, ...APEX_DOCS_PATHS]) {
      expect(requestPath, requestPath).toMatch(/^\/[^*]*\*?$/);
    }
  });
});

describe("app host routing", () => {
  it("reserves the Backend paths and leaves the rest to the Console", () => {
    const owns = (url: string): boolean => APP_API_PATHS.some((pattern) => matches(pattern, url));
    for (const path of [
      "/api",
      "/api/health",
      "/api/auth/session",
      "/api/workspaces/w/drives",
      "/api/workspaces/w/comments?filter=open",
      "/api/workspaces/w/visitors",
      "/mcp?x=1",
      "/__void/ready",
    ]) {
      expect(owns(path), path).toBe(true);
    }
    for (const path of [
      "/",
      "/app",
      "/app/x",
      "/sign-in",
      "/connect/device",
      "/p/site",
      "/_console/assets/a.js",
      "/config.json",
      "/unknown",
    ]) {
      expect(owns(path), path).toBe(false);
    }
    if (testEnvironment.AGENTICPAGES_LOCAL === "1") return;
    const routes = config.cloudflare.routes;
    const patterns = routes.map((route) => (typeof route === "string" ? route : route.pattern));
    expect(patterns.filter((p) => p.startsWith("app.agenticpages.dev/"))).toEqual(
      APP_API_PATHS.map((p) => `app.agenticpages.dev${p}`),
    );
    expect(patterns.includes("app.agenticpages.dev")).toBe(
      testEnvironment.KEEP_CONSOLE_ORIGIN === "1",
    );
    expect(patterns[0]).toBe("www.agenticpages.dev/*");
    expect(patterns).toContain("*/*");
    expect(patterns).toContain("source.agenticpages.dev");
    expect(config.cloudflare.vars).toMatchObject({ WORKSPACE_VIEWER: "1" });
  });
});
