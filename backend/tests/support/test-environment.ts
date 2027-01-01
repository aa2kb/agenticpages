import process from "node:process";

import { z } from "zod";

const flag = z.string().optional();
const settings = z.object({
  env: z.object({
    AGENTICPAGES_LOCAL: flag,
    KEEP_CONSOLE_ORIGIN: flag,
    PG_TEST_URL: flag,
  }),
});

/** Read only the test runner settings that the Worker tests consume. */
export const testEnvironment = settings.parse(process).env;
