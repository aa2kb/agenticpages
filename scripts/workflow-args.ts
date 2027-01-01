/** Read the workflow folders selected on the command line. */
export function parseArgs(args: string[]): string[] {
  return args.length > 0 ? args : [".github/workflows"];
}
