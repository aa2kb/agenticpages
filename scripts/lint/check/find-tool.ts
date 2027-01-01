import { existsSync } from "node:fs";
import { dirname, join } from "node:path";

/** Finds an installed tool in the nearest node_modules above the lint folder, or on the PATH. */
export function findTool(name: string, folder = import.meta.dirname): string {
  const candidate = join(folder, "node_modules", ".bin", name);
  if (existsSync(candidate)) return candidate;
  const parent = dirname(folder);
  return parent === folder ? name : findTool(name, parent);
}
