import { checkRepository } from "./check-repository.ts";
import { describeHints } from "./describe-hints.ts";
import type { Options } from "./parse-options.ts";
import { parseOptions } from "./parse-options.ts";

async function reportRepository(folder: string, options: Options): Promise<boolean> {
  try {
    console.log(await checkRepository(folder, options));
    const hints = options.list === "exact" ? "" : await describeHints(folder);
    if (hints !== "") console.log(hints);
    return true;
  } catch (error) {
    console.error(error instanceof Error ? error.message : error);
    return false;
  }
}

/** Checks the repositories one by one, so that the computer stays usable. */
async function checkAll(options: Options): Promise<boolean> {
  let hasPassed = true;
  for (const folder of options.repositories) {
    const isClean = await reportRepository(folder, options);
    hasPassed &&= isClean;
  }
  return hasPassed;
}

process.exitCode = (await checkAll(parseOptions(process.argv.slice(2)))) ? 0 : 1;
