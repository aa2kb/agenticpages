#!/usr/bin/env bash
# Guard for this public repository. Fails when:
#   1. a file looks like paid UI source (ReUI premium, React Bits Pro, Pikaicons): UI component folders, JSX/TSX or
#      CSS files, or their registry and package names. The console in this repo (frontend/) is compiled output only; its
#      source is private because those licences forbid publishing it.
#   2. the compiled console (frontend/) has a source map or a sourceMappingURL comment.
#   3. any file holds something that looks like a secret.
# Usage: scripts/check-no-paid-ui.sh [repo-dir]   (default: this repo). Runs in CI with no secrets.
set -euo pipefail

dir="$(cd "${1:-$(dirname "$0")/..}" && pwd)"
cd "$dir"
self="scripts/check-no-paid-ui.sh"
fail=0
problem() { echo "::error file=$1::$2" >&2; fail=1; }

# Every file except git internals and installed packages.
files=()
while IFS= read -r -d '' f; do files+=("${f#./}"); done < <(find . \( -name .git -o -name node_modules \) -prune -o -type f -print0)

for f in "${files[@]}"; do
  case "$f" in
    frontend/*) ;;  # compiled output: checked below
    backend/pages/*.tsx | backend/pages/*/*.tsx) ;;  # thin docs page files: they import the docs views from the private landing repo
    *.tsx | *.jsx | *.vue | *.svelte | *.css | *.scss)
      problem "$f" "UI source file in the public repo (paid UI source must stay in the private console repo)" ;;
  esac
  case "$f" in
    */components/blocks/* | components/blocks/* | */components/ui/* | components/ui/* | */components/icons/* | components/icons/* | */ui/components/* | ui/components/*)
      problem "$f" "UI component folder in the public repo" ;;
  esac
done

# Registry and package names of the paid UI kits, outside the compiled console and this script.
paid='@reactbits-pro/|@reui/|@ui-sdk/|reui\.io/r/|registry\.reactbits|pikaicons|"registry"[[:space:]]*:[[:space:]]*"@(reui|reactbits)'
for f in "${files[@]}"; do
  case "$f" in frontend/* | "$self" | .github/workflows/*) continue ;; esac
  if grep -IqiE "$paid" "$f" 2>/dev/null; then problem "$f" "mentions a paid UI registry or package"; fi
done

# The compiled console: no source maps.
if [ -d frontend ]; then
  while IFS= read -r -d '' f; do problem "${f#./}" "source map in the compiled console"; done < <(find ./frontend -type f -name '*.map' -print0)
  while IFS= read -r f; do problem "$f" "sourceMappingURL in the compiled console"; done < <(grep -rlI 'sourceMappingURL=' frontend 2>/dev/null || true)
fi

# Secrets anywhere (patterns only; matches are never printed).
secret='sk_(live|test)_[A-Za-z0-9]{10,}|whsec_[A-Za-z0-9+/=]{10,}|-----BEGIN [A-Z ]*PRIVATE KEY-----|(^|[^A-Za-z0-9_])ap_[A-Za-z0-9_-]{20,}|CLOUDFLARE_API_TOKEN[[:space:]]*[=:][[:space:]]*["'"'"']?[A-Za-z0-9_-]{30,}'
for f in "${files[@]}"; do
  [ "$f" = "$self" ] && continue
  if grep -IqE "$secret" "$f" 2>/dev/null; then problem "$f" "looks like it contains a secret"; fi
done

if [ "$fail" -ne 0 ]; then echo "public repo check failed" >&2; exit 1; fi
echo "public repo check passed (${#files[@]} files)"
