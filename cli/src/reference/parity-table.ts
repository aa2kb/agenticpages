import { COMMANDS } from "../commands";
import { BIN } from "../help/identity";
import { argLabel } from "./arg-label";
import { cell } from "./cell";

type OpInfo = {
  operationId: string;
  method: string;
  path: string;
  cli: string | null;
  noCli: string | null;
};

/** The API operation to CLI command table for docs/features/cli.md. */
export function renderParityTable(operations: readonly OpInfo[]): string {
  const byPath = new Map(COMMANDS.map((c) => [c.path, c]));
  const rows = operations.map((operation) => {
    const cmd = operation.cli ? byPath.get(operation.cli) : undefined;
    const inputs = [
      ...(cmd?.args.map((a) => `\`${argLabel(a)}\``) ?? []),
      ...(cmd?.flags.map((f) => `\`--${f.name}\``) ?? []),
    ].join(" ");
    const where = operation.cli ? `\`${BIN} ${operation.cli}\`` : `none: ${operation.noCli ?? ""}`;
    return `| \`${operation.method.toUpperCase()} ${operation.path}\` | ${operation.operationId} | ${cell(where)} | ${cell(inputs)} |`;
  });
  return [
    "| Endpoint | Operation | CLI command | Arguments and flags |",
    "| --- | --- | --- | --- |",
    ...rows,
  ].join("\n");
}
