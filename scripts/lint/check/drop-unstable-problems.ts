import { listLinterRules } from "./list-linter-rules.ts";
import type { Problem } from "./problem.ts";

const javaScript = /\.[cm]?jsx?$/u;

/** These rules open the imported file, and say nothing when it is not there. */
const importRules: readonly string[] = [
  "import/default",
  "import/named",
  "import/namespace",
  "import/no-cycle",
  "import/no-named-as-default",
  "import/no-named-as-default-member",
];
const unusedComment = /^Unused \S+ directive/u;

/**
 * Leaves out what the linter finds in a JavaScript file by looking at other files. No project covers
 * JavaScript, so nothing makes sure that those files are there. Without a build folder that Git
 * ignores, for example, the types of its exports are unknown and the linter finds other problems.
 */
export async function dropUnstableProblems(
  problems: readonly Problem[],
): Promise<readonly Problem[]> {
  if (!problems.some(({ file }) => javaScript.test(file))) return problems;
  const rules = await listLinterRules();
  const typed = rules.filter(({ needsTypes }) => needsTypes).map(({ name }) => name);
  const unstable = new Set([...typed, ...importRules]);
  return problems.filter(
    ({ file, message, rule }) =>
      !javaScript.test(file) || !(unstable.has(rule) || unusedComment.test(message)),
  );
}
