#!/usr/bin/env bash
# Renders .github/assets/demo.gif from demo.tape with VHS (https://github.com/charmbracelet/vhs).
#
# The demo runs the real CLI against a throwaway local server (demo-server.ts: the real API with in-memory test
# storage). Nothing is sent to a live deployment and no email is sent. The API key it uses is created by that
# server, lives in a temp file and is never shown on screen.
#
# Needs: vhs, ttyd and ffmpeg (brew install vhs), Node 24+, and the private main repo checkout this folder sits in
# (for node_modules and the CLI build). Run from anywhere:  core/scripts/vhs/render.sh
set -euo pipefail

here="$(cd "$(dirname "$0")" && pwd)"
core="$(cd "$here/../.." && pwd)"
root="$(cd "$core/.." && pwd)"
port="${DEMO_PORT:-4799}"

for tool in vhs ttyd ffmpeg node; do
  command -v "$tool" >/dev/null || { echo "missing: $tool" >&2; exit 1; }
done
[ -d "$root/node_modules" ] || { echo "run pnpm install in $root first (the private main repo)" >&2; exit 1; }

work="$(mktemp -d)"
cleanup() {
  [ -n "${server_pid:-}" ] && kill "$server_pid" 2>/dev/null || true
  rm -rf "$work"
}
trap cleanup EXIT

# 1. The CLI bundle (backend/public/_cli/agenticpages.mjs), as served by /cli/agenticpages.mjs.
(cd "$root" && pnpm --silent build:cli >/dev/null)

# 2. Bundle and start the demo server. esbuild comes with Vite; test env reads migrations relative to __dirname.
(cd "$root" && node --input-type=module -e '
import { createRequire } from "node:module";
import { join } from "node:path";
const [entry, out, testDir] = process.argv.slice(1);
const r = createRequire(join(process.cwd(), "core/backend/package.json"));
const esbuild = createRequire(r.resolve("vite/package.json"))("esbuild");
await esbuild.build({ entryPoints: [entry], outfile: out, bundle: true, format: "esm", platform: "node",
  target: "node24", define: { __dirname: JSON.stringify(testDir) }, logLevel: "error" });
' "$here/demo-server.ts" "$work/demo-server.mjs" "$core/backend/tests/support")

node "$work/demo-server.mjs" "$port" "$work/key" &
server_pid=$!
for _ in $(seq 1 50); do [ -s "$work/key" ] && break; sleep 0.2; done
[ -s "$work/key" ] || { echo "demo server did not start" >&2; exit 1; }

# 3. A clean home, the CLI on PATH, and a small site to publish.
mkdir -p "$work/bin" "$work/home" "$work/demo/site"
printf '#!/bin/sh\nexec node "%s" "$@"\n' "$core/backend/public/_cli/agenticpages.mjs" >"$work/bin/agenticpages"
chmod +x "$work/bin/agenticpages"
cp "$work/bin/agenticpages" "$work/bin/ap"
cat >"$work/demo/site/index.html" <<'HTML'
<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Hello from an agent</title>
<link rel="stylesheet" href="style.css"></head><body><h1>Hello from an agent</h1></body></html>
HTML
printf 'body{font-family:system-ui;margin:4rem}\n' >"$work/demo/site/style.css"
printf 'User-agent: *\nAllow: /\n' >"$work/demo/site/robots.txt"

# 4. Record. VHS passes this environment to the recorded shell; the key never appears on screen.
AGENTICPAGES_API_KEY="$(cat "$work/key")" \
AGENTICPAGES_API_URL="http://127.0.0.1:$port" \
AGENTICPAGES_NO_BROWSER=1 \
XDG_CONFIG_HOME="$work/home" \
PATH="$work/bin:$PATH" \
DEMO_DIR="$work/demo" \
  vhs "$here/demo.tape" -o "$core/.github/assets/demo.gif"

echo "wrote $core/.github/assets/demo.gif"
