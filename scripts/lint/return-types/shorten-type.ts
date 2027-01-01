/** A name that an annotation needs, and the module it comes from. */
export type NeededName = { readonly module: string; readonly name: string };

/** A type as a person would write it, with the names to import for it. */
export type ShortType = { readonly names: readonly NeededName[]; readonly text: string };

const maxLength = 80;
const maxMembers = 3;
const imported = /import\("(?<module>[^"]+)"\)\.(?<name>[\w$]+)/gu;
/** These say that the code itself needs work first, so a person names the type. */
const unclear = /\bany\b|\bnever\[\]|\btypeof\b|\bimport\(|\{\}|\bvoid \||\| void\b|[^(]\) =>/u;
/** How the compiler writes a type, and how a person does. */
const spellings: ReadonlyMap<string, string> = new Map([
  ['import("react").JSX.Element', 'import("react").ReactElement'],
  ["NonSharedBuffer", "Buffer"],
]);

function respell(written: string): string {
  let text = written;
  for (const [name, spelling] of spellings) text = text.replaceAll(name, spelling);
  return text;
}

function countMembers(text: string): number {
  return text.split(";").length - 1;
}

/**
 * Turns the compiler's text into a short type with imports. Returns nothing for a type that is
 * unclear, or so large that it deserves a name of its own.
 */
export function shortenType(written: string): ShortType | undefined {
  const text = respell(written);
  const names = [...text.matchAll(imported)].map(({ groups }) => ({
    module: groups?.module ?? "",
    name: groups?.name ?? "",
  }));
  const short = text.replaceAll(imported, "$<name>");
  const isClear = !unclear.test(short) && countMembers(short) <= maxMembers;
  return isClear && short.length <= maxLength ? { names, text: short } : undefined;
}
