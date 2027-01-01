type Endpoint = { readonly method: string; readonly path: string };

const document: Endpoint = { method: "get", path: "/api/openapi.json" };

/** Turns a documented path such as `/api/sites/{id}` into a pattern. A last `{path}` takes the rest of the address. */
function createPattern(path: string): RegExp {
  const source = path
    .replaceAll(/[.*+?^$()|[\]\\]/gu, String.raw`\$&`)
    .replace(/\\?\{path\\?\}$/u, ".+")
    .replaceAll(/\\?\{[^}]+\\?\}/gu, "[^/]+");
  return new RegExp(`^${source}$`, "u");
}

/** The methods that an address answers, for 405 and `Allow`. */
export function listAllowedMethods(
  endpoints: readonly Endpoint[],
  address: string,
): readonly string[] {
  const methods = [...endpoints, document]
    .filter(({ path }) => createPattern(path).test(address))
    .map(({ method }) => method.toUpperCase());
  return [...new Set(methods.includes("GET") ? [...methods, "HEAD"] : methods)];
}
