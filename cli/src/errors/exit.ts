/** Stable exit codes. Scripts can rely on them; they are documented in docs/features/cli.md. */
export const EXIT = { ok: 0, error: 1, usage: 2, auth: 3, notFound: 4 } as const;

/** The exit code for an HTTP status: 3 for 401 and 403, 4 for 404, else 1. */
export const exitForStatus = (status: number | null | undefined): number => {
  if (status === 401 || status === 403) return EXIT.auth;
  return status === 404 ? EXIT.notFound : EXIT.error;
};
