const publicNames: ReadonlySet<string> = new Set(["agenticid", "agenticpages", "apigate"]);

/** Tells by its name on GitHub whether everyone can see the commits of a repository. */
export function isPublicRepository(name: string): boolean {
  return publicNames.has(name);
}
