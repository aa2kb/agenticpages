/** The fields of a logged line, with each random ID shortened to its prefix so that a test can compare them. */
export function readLogLine(line: unknown): unknown {
  return JSON.parse(String(line).replaceAll(/\b(req|sh)_[a-z0-9]{16,}/gu, "$1"));
}
