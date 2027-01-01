import { addAdvice } from "./add-advice.ts";
import { isRecord } from "./is-record.ts";
import { listRecords } from "./list-records.ts";
import type { Problem } from "./problem.ts";
import { readLimit } from "./read-limit.ts";
import { readText } from "./read-text.ts";

const pluginNames: Readonly<Record<string, string>> = {
  eslint: "",
  "eslint-plugin-import": "import/",
  "eslint-plugin-jsx-a11y": "jsx-a11y/",
  "eslint-plugin-promise": "promise/",
  "eslint-plugin-unicorn": "unicorn/",
  "typescript-eslint": "typescript/",
};

/** Turns the code `plugin(rule)` into the name used in the config: `plugin/rule`. */
function readRuleName(code: unknown): string {
  const found = /^(?<plugin>[^(]+)\((?<rule>[^)]+)\)$/u.exec(readText(code))?.groups;
  if (found?.plugin === undefined || found.rule === undefined) return readText(code, "syntax");
  return `${pluginNames[found.plugin] ?? `${found.plugin}/`}${found.rule}`;
}

function readLine(diagnostic: Readonly<Record<string, unknown>>): number {
  const [label] = listRecords(diagnostic.labels);
  const span = label?.span;
  return isRecord(span) ? Number(span.line) : 1;
}

/** Turns the linter's JSON report into problems. Throws when the linter itself failed. */
export function parseLintReport(report: string): readonly Problem[] {
  const parsed: unknown = JSON.parse(report);
  if (!isRecord(parsed) || !Array.isArray(parsed.diagnostics)) throw new Error(report);
  return listRecords(parsed.diagnostics).map((diagnostic) => {
    const rule = readRuleName(diagnostic.code);
    const message = readText(diagnostic.message);
    return {
      file: readText(diagnostic.filename, ".oxlintrc.json"),
      line: readLine(diagnostic),
      message: addAdvice(message),
      rule,
      ...readLimit(rule, `${message} ${readText(diagnostic.help)}`),
    };
  });
}
