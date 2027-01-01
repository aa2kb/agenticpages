#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
node scripts/check-root.ts
node scripts/check-workflows.ts
./scripts/check-no-paid-ui.sh
pnpm install --frozen-lockfile
pnpm lint
pnpm typecheck
pnpm test
pnpm gen:cli-docs --check
