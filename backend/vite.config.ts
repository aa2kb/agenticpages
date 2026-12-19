import path from "node:path";
import tailwindcss from "@tailwindcss/vite";
import { voidReact } from "@void/react/plugin";
import { fumadocsMdx } from "fumadocs-mdx/vite";
import { defineConfig } from "vite";
import { voidPlugin } from "void";

export default defineConfig({
  plugins: [fumadocsMdx(), voidPlugin(), voidReact(), tailwindcss()],
  server: {
    host: "127.0.0.1",
    port: 5199,
    strictPort: true,
    // Allow private Tailscale access (tailscale serve proxies to localhost).
    allowedHosts: [".ts.net", ".localhost"],
  },
  resolve: {
    alias: {
      // The landing page, blog and docs are built from the private console repo, mounted at console/ in the main repo.
      "@site": path.resolve(import.meta.dirname, "../../console/site"),
      "@app": path.resolve(import.meta.dirname, "../../console/app"),
      "@brand": path.resolve(import.meta.dirname, "lib/brand"),
      "@": path.resolve(import.meta.dirname, "../../console/shared"),
    },
  },
});
