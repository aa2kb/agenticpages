// Builds the product CLI into one file the Worker serves:
//   backend/public/_cli/agenticpages.mjs  (the whole CLI, minified, no source maps, runs on Node 20+)
//   backend/public/_cli/install.sh        (the installer served at /install.sh)
// Run: pnpm build:cli. The output folder is ignored by git; the build runs this before `void build`.
import { chmodSync, mkdirSync, statSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";

const cliDir = join(import.meta.dirname, "..");
const coreDir = join(cliDir, "..");
const root = join(coreDir, "backend"); // the Worker project: the bundle is served from its public/ folder
const outDir = join(root, "public", "_cli");

// esbuild is not a direct dependency: use the copy Vite ships with.
const rootRequire = createRequire(join(root, "package.json"));
const esbuild = createRequire(rootRequire.resolve("vite/package.json"))(
  "esbuild",
) as typeof import("esbuild");

/** Loads a TypeScript module from backend/ (which uses extensionless imports) by bundling it in memory. */
async function loadCore<T>(entry: string): Promise<T> {
  const out = await esbuild.build({
    entryPoints: [join(coreDir, entry)],
    bundle: true,
    format: "esm",
    platform: "node",
    write: false,
    logLevel: "silent",
  });
  return (await import(
    `data:text/javascript;base64,${Buffer.from(out.outputFiles[0]!.text).toString("base64")}`
  )) as T;
}

const { CLI_ASSETS, buildInstallScript } = await loadCore<
  typeof import("../../backend/lib/agent/install.ts")
>("backend/lib/agent/install.ts");
const fileFor = (asset: { assetPath: string }) => join(root, "public", asset.assetPath);

mkdirSync(outDir, { recursive: true });
const bundlePath = fileFor(CLI_ASSETS["agenticpages.mjs"]);
mkdirSync(dirname(bundlePath), { recursive: true });

const result = await esbuild.build({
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
chmodSync(bundlePath, 0o755);

const installPath = fileFor(CLI_ASSETS["install.sh"]);
writeFileSync(installPath, buildInstallScript());
chmodSync(installPath, 0o755);

const kb = (p: string) => `${(statSync(p).size / 1024).toFixed(1)} KB`;
console.log(
  `CLI: ${bundlePath.slice(root.length + 1)} (${kb(bundlePath)}), ${installPath.slice(root.length + 1)} (${kb(installPath)})`,
);
