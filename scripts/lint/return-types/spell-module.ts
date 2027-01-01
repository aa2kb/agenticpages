const packageName = /^(?:@[\w.-]+\/)?[\w.-]+$/u;
const scope = /^@[\w.-]+\//u;

function dropEnding(module: string): string {
  return module.replace(/(?:\/index)?(?:\.[cm]?[jt]sx?)?$/u, "");
}

/**
 * Spells a module the way the file already does, such as with or without `.ts`. Returns nothing for
 * the inside of a package, which our code never imports by itself.
 */
export function spellModule(module: string, known: readonly string[]): string | undefined {
  const same = known.find((name) => dropEnding(name) === dropEnding(module));
  if (same !== undefined) return same;
  if (module.includes("node_modules")) return undefined;
  if (module.startsWith(".")) {
    const ours = known.filter((name) => name.startsWith("."));
    const hasEndings = ours.length > 0 && ours.every((name) => /\.tsx?$/u.test(name));
    return hasEndings ? `${module}.ts` : module;
  }
  const [alias] = scope.exec(module) ?? [];
  const isKnownAlias = alias !== undefined && known.some((name) => name.startsWith(alias));
  return packageName.test(module) || isKnownAlias ? module : undefined;
}
