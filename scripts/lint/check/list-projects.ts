import type { Repository } from "./repository.ts";

const projectFile = /(?:^|\/)tsconfig(?:\.[\w-]+)*\.json$/u;
const sharedSettings = /\.(?:base|strict)\.json$/u;

/** Lists the TypeScript projects of a repository, without the settings files they share. */
export function listProjects({ files }: Repository): readonly string[] {
  return files.filter((file) => projectFile.test(file) && !sharedSettings.test(file));
}
