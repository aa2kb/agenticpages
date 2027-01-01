import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { dirname, join } from "node:path";

/** The tools that pnpm does not install. */
const otherInstalls: ReadonlyMap<string, string> = new Map([
  ["ruff", "brew install ruff"],
  ["shellcheck", "brew install shellcheck"],
]);

/** Finds the nearest folder that holds something, starting in the given folder and going up. */
function findFolderWith(item: string, folder: string): string | undefined {
  if (existsSync(join(folder, item))) return folder;
  const parent = dirname(folder);
  return parent === folder ? undefined : findFolderWith(item, parent);
}

function isOnPath(name: string): boolean {
  return spawnSync("sh", ["-c", 'command -v "$1"', "sh", name]).status === 0;
}

function describeInstall(name: string, folder: string): string {
  const command = otherInstalls.get(name);
  if (command !== undefined) return `Run ${command}.`;
  return `Run pnpm install in ${findFolderWith(".git", folder) ?? folder}.`;
}

/** Finds an installed tool in the nearest node_modules above the lint folder, or on the PATH. */
export function findTool(name: string, folder = import.meta.dirname): string {
  const program = join("node_modules", ".bin", name);
  const place = findFolderWith(program, folder);
  if (place !== undefined) return join(place, program);
  if (isOnPath(name)) return name;
  throw new Error(`${name} is not installed. ${describeInstall(name, folder)}`);
}
