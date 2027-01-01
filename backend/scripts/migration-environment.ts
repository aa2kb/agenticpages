/** Read only the migration inputs and remove the direct address from the child process environment. */
export function migrationEnvironment(): Record<string, string | undefined> {
  const {
    POSTGRES_DATABASE,
    POSTGRES_MIGRATION_URL,
    AGENTICPAGES_ENV,
    GITHUB_REF,
    GITHUB_ACTIONS,
  } = process.env;
  delete process.env.POSTGRES_MIGRATION_URL;
  return {
    POSTGRES_DATABASE,
    POSTGRES_MIGRATION_URL,
    AGENTICPAGES_ENV,
    GITHUB_REF,
    GITHUB_ACTIONS,
  };
}
