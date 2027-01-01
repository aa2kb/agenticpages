import { text } from "node:stream/consumers";

import { refuseWrongPush } from "./refuse-wrong-push.ts";

/** Git gives the hook the name of the remote, and then its address. */
const [, address = ""] = process.argv.slice(2);
try {
  await refuseWrongPush({ address, refs: await text(process.stdin), root: process.cwd() });
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
}
