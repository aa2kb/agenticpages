import path from "node:path";

import tailwindcss from "@tailwindcss/vite";
import { voidReact } from "@void/react/plugin";
import { fumadocsMdx } from "fumadocs-mdx/vite";
import { defineConfig } from "vite";
import type { ConfigEnv, ConfigPluginContext, UserConfig } from "vite";
import { voidPlugin } from "void";

const landing = path.resolve(import.meta.dirname, "../../landing");

/**
 * Fumadocs MDX, rooted at the landing repo. The docs collections (landing/site/docs/collections.ts) name their content
 * folders relative to the build root, as string literals the macro requires ("../core/docs/content/..."). The landing
 * Worker builds them from landing/ (its sitemap lists the docs), so this Worker reads them from the same root.
 */
function docsMdx(): ReturnType<typeof fumadocsMdx> {
  return fumadocsMdx().map((plugin) => {
    const config = plugin.config;
    if (typeof config !== "function") return plugin;
    return {
      ...plugin,
      async config(this: ConfigPluginContext, cfg: UserConfig, env: ConfigEnv) {
        return config.call(this, { ...cfg, root: landing }, env);
      },
    };
  });
}

// The API, the console host, user sites and the docs (/docs, /docs/api-reference). The docs content is docs/content in
// this repo; the docs views and the shared site header come from the private landing repo, mounted at landing/ in the
// main repo, and are built into this Worker only, so a landing release never redeploys or breaks the docs (main repo
// docs/docs-hosting.md). The landing, blog and other public pages are the landing Worker.
export default defineConfig({
  plugins: [docsMdx(), voidPlugin(), voidReact(), tailwindcss()],
  build: {
    // agenticpages.dev/assets/* belongs to the landing Worker; this Worker's hashed files sit under /_docs/ (a zone route
    // in void.config.ts), so the two Workers never share a file name.
    assetsDir: "_docs",
  },
  server: {
    host: "127.0.0.1",
    port: 5199,
    strictPort: true,
    // Allow private Tailscale access (tailscale serve proxies to localhost).
    allowedHosts: [".ts.net", ".localhost"],
  },
  resolve: {
    alias: {
      "@site": path.join(landing, "site"),
      "@brand": path.resolve(import.meta.dirname, "lib/brand"),
      "@": path.join(landing, "shared"),
    },
  },
});
