import { DEFAULT_URLS } from "./urls";
import type { Urls } from "./urls";

/** Files the CLI build puts in `public/_cli/` and the Worker serves under `/cli/`. */
export const CLI_ASSETS = {
  "agenticpages.mjs": {
    assetPath: "/_cli/agenticpages.mjs",
    contentType: "text/javascript; charset=utf-8",
  },
  "install.sh": { assetPath: "/_cli/install.sh", contentType: "text/x-shellscript; charset=utf-8" },
} as const;
export type CliAsset = (typeof CLI_ASSETS)[keyof typeof CLI_ASSETS];

/** POSIX install script. Installs for the current user only: no sudo, no changes to shell profiles. */
export function buildInstallScript(urls: Urls = DEFAULT_URLS): string {
  return `#!/bin/sh
# Installs the AgenticPages CLI for the current user. Needs Node.js 20 or newer. Never uses sudo.
# Usage: curl -fsSL ${urls.publicUrl}/install.sh | sh
set -eu

BASE_URL="\${AGENTICPAGES_URL:-${urls.publicUrl}}"
HOME_DIR="\${AGENTICPAGES_HOME:-$HOME/.agenticpages}"
BIN_DIR="$HOME_DIR/bin"

say() { printf '%s\\n' "$*"; }
fail() { printf 'agenticpages install: %s\\n' "$*" >&2; exit 1; }

command -v node >/dev/null 2>&1 || fail "Node.js 20 or newer is required. Install it from https://nodejs.org and run this again."
node -e 'process.exit(Number(process.versions.node.split(".")[0]) >= 20 ? 0 : 1)' || fail "Node.js 20 or newer is required (found $(node -v))."

mkdir -p "$BIN_DIR"
TMP="$(mktemp "$BIN_DIR/agenticpages.XXXXXX")"
trap 'rm -f "$TMP"' EXIT

say "Downloading the CLI from $BASE_URL ..."
if command -v curl >/dev/null 2>&1; then
  curl -fsSL "$BASE_URL/cli/agenticpages.mjs" -o "$TMP" || fail "Download failed."
elif command -v wget >/dev/null 2>&1; then
  wget -q -O "$TMP" "$BASE_URL/cli/agenticpages.mjs" || fail "Download failed."
else
  fail "curl or wget is required."
fi
[ -s "$TMP" ] || fail "Downloaded file is empty."
mv "$TMP" "$BIN_DIR/agenticpages.mjs"
trap - EXIT

for name in agenticpages ap; do
  printf '#!/bin/sh\\nexec node "%s/agenticpages.mjs" "$@"\\n' "$BIN_DIR" > "$BIN_DIR/$name"
  chmod +x "$BIN_DIR/$name"
done

say "Installed to $BIN_DIR (commands: agenticpages, ap)."
case ":$PATH:" in
  *":$BIN_DIR:"*) ;;
  *)
    say ""
    say "Add it to your PATH, for example:"
    say "  export PATH=\\"$BIN_DIR:\\$PATH\\""
    say "Put that line in ~/.zshrc or ~/.bashrc to keep it."
    ;;
esac
say ""
say "Next: agenticpages login"
`;
}
