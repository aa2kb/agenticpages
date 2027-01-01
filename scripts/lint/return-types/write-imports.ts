import type { Insertion } from "./insertion.ts";
import type { FileImport } from "./list-imports.ts";
import type { ImportPlan } from "./plan-imports.ts";

/** Writes the planned imports, and extends the `import type` that the file already has. */
export function writeImports(
  plan: ImportPlan,
  used: ReadonlySet<string>,
  imports: readonly FileImport[],
): readonly Insertion[] {
  const planned = [...plan].filter(([name, module]) => used.has(name) && module !== "");
  const byModule = Map.groupBy(planned, ([, module]) => module);
  return [...byModule].map(([module, entries]) => {
    const names = entries.map(([name]) => name).join(", ");
    const position = imports.find(
      (item) => item.module === module && item.nextType !== undefined,
    )?.nextType;
    if (position !== undefined) return { position, text: `, ${names}` };
    const text = `\nimport type { ${names} } from "${module}";`;
    return { position: imports.findLast(({ isAtTop }) => isAtTop)?.end ?? 0, text };
  });
}
