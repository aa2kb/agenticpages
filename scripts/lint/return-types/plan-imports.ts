import type { FileImport } from "./list-imports.ts";
import type { NeededName } from "./shorten-type.ts";
import { spellModule } from "./spell-module.ts";

/** What a file has today, and whether it may get more lines. */
export type FileNames = {
  readonly hasRoom: boolean;
  readonly imports: readonly FileImport[];
  readonly text: string;
};

/** The module to import each name from. An empty text says that the file already has the name. */
export type ImportPlan = ReadonlyMap<string, string>;

function placeName({ module, name }: NeededName, file: FileNames): string | undefined {
  const spelled = spellModule(
    module,
    file.imports.map((item) => item.module),
  );
  if (spelled === undefined) return undefined;
  if (file.imports.some((item) => item.module === spelled && item.names.includes(name))) return "";
  const isTaken = new Set(file.text.split(/[^\w$]+/u)).has(name);
  const canImport = file.hasRoom && file.imports.some(({ isAtTop }) => isAtTop);
  return canImport && !isTaken ? spelled : undefined;
}

/** Plans the imports for the new types, and leaves out every name that can't be imported safely. */
export function planImports(needed: readonly NeededName[], file: FileNames): ImportPlan {
  const names = Map.groupBy(needed, ({ name }) => name);
  return new Map(
    [...names].flatMap(([name, uses]) => {
      const places = new Set(uses.map((use) => placeName(use, file)));
      const [place] = places;
      return places.size === 1 && place !== undefined ? [[name, place] as const] : [];
    }),
  );
}
