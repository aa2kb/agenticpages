function patternPart(body: string, i: number): { fragment: string; end: number } {
  const char = body.charAt(i);
  if (body.startsWith("**", i)) {
    const slashAfter = body[i + 2] === "/";
    return { fragment: slashAfter ? "(?:.*/)?" : ".*", end: i + (slashAfter ? 2 : 1) };
  }
  if (char === "*") return { fragment: "[^/]*", end: i };
  if (char === "?") return { fragment: "[^/]", end: i };
  if (char === "[") {
    const end = body.indexOf("]", i + 2);
    if (end !== -1) {
      return {
        fragment: `[${body
          .slice(i + 1, end)
          .replace(/^!/, "^")
          .replaceAll("\\", String.raw`\\`)}]`,
        end,
      };
    }
  }
  const end = char === "\\" && i + 1 < body.length ? i + 1 : i;
  return { fragment: body.charAt(end).replaceAll(/[.*+?^${}()|[\]\\/]/g, String.raw`\$&`), end };
}
/** One pattern as a regex over `/` separated paths, the way .gitignore reads it. */
function patternRegex(pattern: string): RegExp {
  const anchored = pattern.includes("/");
  const body = pattern.replace(/^\//, "");
  let re = "";
  for (let i = 0; i < body.length; i++) {
    const { fragment, end } = patternPart(body, i);
    re += fragment;
    i = end;
  }
  return new RegExp(anchored ? `^${re}$` : `(?:^|/)${re}$`);
}

/**
 * Compiles .gitignore-style rules: `#` comments, `!` to re-include, a trailing `/` for folders only,
 * a leading or inner `/` to anchor at the folder root, and `*`, `**`, `?` and `[...]`. The last matching rule wins.
 */
export function compileIgnore(text: string): (path: string, isDir: boolean) => boolean {
  const rules = text
    .split(/\r?\n/)
    .map((line) => line.replace(/(?<!\\)\s+$/, ""))
    .filter((line) => line.length > 0 && !line.startsWith("#"))
    .map((line) => {
      const negate = line.startsWith("!");
      let pattern = negate ? line.slice(1) : line.replace(/^\\([#!])/, "$1");
      const dirOnly = pattern.endsWith("/");
      if (dirOnly) pattern = pattern.slice(0, -1);
      return { negate, dirOnly, re: patternRegex(pattern) };
    })
    .filter((rule) => rule.re.source !== "(?:^|/)$");
  return (path, isDir) => {
    let ignored = false;
    for (const rule of rules) {
      if ((!rule.dirOnly || isDir) && rule.re.test(path)) ignored = !rule.negate;
    }
    return ignored;
  };
}
