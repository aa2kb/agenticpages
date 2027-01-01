// Builds the product CLI into one file the Worker serves:
//   backend/public/_cli/agenticpages.mjs  (the whole CLI, minified, no source maps, runs on Node 20+)
//   backend/public/_cli/install.sh        (the installer served at /install.sh)
// Run: pnpm build:cli. The output folder is ignored by git; the build runs this before `void build`.
import { chmodSync, mkdirSync, statSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

import { build } from "esbuild";

import { isRecord } from "../../backend/lib/helpers/is-record.ts";

const cliDir = join(import.meta.dirname, "..");
const coreDir = join(cliDir, "..");
const root = join(coreDir, "backend"); // the Worker project: the bundle is served from its public/ folder
const outDir = join(root, "public", "_cli");

/** Loads a TypeScript module from backend/ (which uses extensionless imports) by bundling it in memory. */
async function loadCore(entry: string): Promise<unknown> {
  const out = await build({
    entryPoints: [join(coreDir, entry)],
    bundle: true,
    format: "esm",
    platform: "node",
    write: false,
    logLevel: "silent",
  });
  const [compiled] = out.outputFiles;
  if (!compiled) throw new Error("Missing CLI installer bundle");
  return import(`data:text/javascript;base64,${Buffer.from(compiled.text).toString("base64")}`);
}

function isBuilder(value: unknown): value is () => unknown {
  return typeof value === "function";
}

const installer = await loadCore("backend/lib/agent/install.ts");
if (
  !isRecord(installer) ||
  !isRecord(installer.CLI_ASSETS) ||
  !isBuilder(installer.buildInstallScript)
) {
  throw new Error("Missing CLI installer exports");
}
const { CLI_ASSETS, buildInstallScript } = installer;
function fileFor(asset: unknown): string {
  if (!isRecord(asset) || typeof asset.assetPath !== "string") {
    throw new Error("Invalid CLI asset path");
  }
  return join(root, "public", asset.assetPath);
}

mkdirSync(outDir, { recursive: true });
const bundlePath = fileFor(CLI_ASSETS["agenticpages.mjs"]);
mkdirSync(dirname(bundlePath), { recursive: true });

const result = await build({
  entryPoints: [join(cliDir, "src/main.ts")],
  absWorkingDir: coreDir,
  outfile: bundlePath,
  bundle: true,
  platform: "node",
  format: "esm",
  target: "node20",
  minify: true,
  sourcemap: false,
  legalComments: "none",
  banner: { js: "#!/usr/bin/env node" },
  define: { "process.env.NODE_ENV": '"production"' },
  logLevel: "warning",
  metafile: true,
});

// The CLI has no dependencies: anything outside cli/ and the shared backend/lib/ files in the bundle means a stray import.
const outside = Object.keys(result.metafile.inputs).filter(
  (p) => !p.startsWith("cli/") && !p.startsWith("backend/lib/"),
);
if (outside.length > 0) {
  throw new Error(
    `The CLI bundle must only contain cli/ and backend/lib/ code, found: ${outside.join(", ")}`,
  );
}
const executableMode = 0o755;
chmodSync(bundlePath, executableMode);

const installPath = fileFor(CLI_ASSETS["install.sh"]);
const script: unknown = buildInstallScript();
if (typeof script !== "string") throw new TypeError("Invalid CLI installer");
writeFileSync(installPath, script);
chmodSync(installPath, executableMode);

const kb = (p: string): string => `${(statSync(p).size / 1024).toFixed(1)} KB`;
console.log(
  `CLI: ${bundlePath.slice(root.length + 1)} (${kb(bundlePath)}), ${installPath.slice(root.length + 1)} (${kb(installPath)})`,
);
