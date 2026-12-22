import path from "node:path";
import { defineConfig } from "vite";
import { voidPlugin } from "void";

// The API, console host and user sites only. The landing, blog and docs pages are their own Worker, built from the
// private landing repo (main repo docs/landing.md).
export default defineConfig({
  plugins: [voidPlugin()],
  server: {
    host: "127.0.0.1",
    port: 5199,
    strictPort: true,
    // Allow private Tailscale access (tailscale serve proxies to localhost).
    allowedHosts: [".ts.net", ".localhost"],
  },
  resolve: {
    alias: {
      "@brand": path.resolve(import.meta.dirname, "lib/brand"),
    },
  },
});
