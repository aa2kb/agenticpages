import { migrationConfig } from "./migration-config.ts";
import type { DirectConfig } from "./migration-config.ts";

type Environment = Record<string, string | undefined>;
/** The connection settings of a release, only on the branch of its own environment. */
export function releaseConfig(env: Environment): DirectConfig {
  const target = env.AGENTICPAGES_ENV;
  if (
    !target ||
    !["dev", "prod"].includes(target) ||
    env.GITHUB_REF !== `refs/heads/release-${target}`
  ) {
    throw new Error("Wrong release target");
  }
  return migrationConfig(env.POSTGRES_MIGRATION_URL, target);
}
