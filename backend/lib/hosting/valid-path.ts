const bytes = (s: string): number => new TextEncoder().encode(s).length;

/** Check a public asset path against its storage prefix. */
export function validPath(prefix: string, path: string): boolean {
  return (
    bytes(prefix + path) <= 1024 &&
    path === path.normalize("NFC") &&
    path.split("/").every((p) => p.length > 0 && !p.startsWith(".") && !/[\\%?#\p{Cc}]/u.test(p)) &&
    !/^api(?:\/|$)/i.test(path)
  );
}
