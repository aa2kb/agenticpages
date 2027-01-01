import type { Check } from "../doctor";

export const MIN_NODE_MAJOR = 20;
/** Check whether the runtime meets the CLI minimum. */
export function checkNode(version: string): Check {
  const major = Number(version.replace(/^v/, "").split(".")[0]);
  return major >= MIN_NODE_MAJOR
    ? { name: "node", status: "ok", detail: `Node.js ${version}` }
    : {
        name: "node",
        status: "fail",
        detail: `Node.js ${version} is too old`,
        fix: `Install Node.js ${MIN_NODE_MAJOR} or newer from https://nodejs.org.`,
      };
}
