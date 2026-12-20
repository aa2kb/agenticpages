# AgenticPages console (compiled)

The pre-built web console of AgenticPages: minified, with no source maps and no settings or secrets baked in.
It is rebuilt and published here on every production release (this build: `96f385c20ca3` of the private build repo).
The console source is private because it uses paid UI kits whose licences forbid publishing their source.

## Self-hosting

1. Serve the files in this folder from your app host (for example `app.example.com`), with `index.html` as the
   fallback for any path that is not a file, so the console's own routes load.
2. Serve `/config.json` next to them, describing your deployment.
3. The console calls the AgenticPages API on the same host (`/api/...`), so route `/api/` on that host to your Worker.

See the [repository README](../README.md#self-hosting) for the Worker's bindings and settings.
