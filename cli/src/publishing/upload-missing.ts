import { readFile } from "node:fs/promises";

import { pool } from "../files";
import { bytes } from "../output";
import { readText } from "../read-text";
import { errorFromResponse } from "../transport/error-from-response";
import { CliError } from "../types";
import type { Ctx } from "../types";
import { uploadLinks } from "../upload-links";
import type { Hashed } from "./collect";

const CONCURRENCY = 6;
function checkFailures(failures: CliError[]): void {
  const first = failures[0];
  if (!first) return;
  const messages = failures.slice(0, 5).map((e) => e.message);
  if (failures.length > 5) messages.push(`${failures.length - 5} more files failed.`);
  first.message = messages.join("\n");
  throw first;
}
/** Upload every requested file. Preserve the first error and report other failures after all workers stop. */
export async function uploadMissing(
  ctx: Ctx,
  base: string,
  { missing, fileCount }: { missing: Hashed[]; fileCount: number },
): Promise<void> {
  if (missing.length === 0) return;
  const total = missing.reduce((n, f) => n + f.size, 0);
  ctx.out.info(`Uploading ${missing.length} of ${fileCount} files (${bytes(total)}) ...`);
  const links = await uploadLinks(ctx, base, missing);
  let done = 0;
  let sent = 0;
  const failures: CliError[] = [];
  await pool(missing, CONCURRENCY, async (file) => {
    try {
      const url = links.get(file.path);
      if (!url) throw new CliError("The server gave no upload link", { code: "no_upload_url" });
      // Only send the signed link. The client retries this PUT independently.
      const res = await ctx.api.external(url, {
        method: "PUT",
        headers: { "x-content-sha256": file.sha256 },
        body: await readFile(file.abs),
      });
      if (!res.ok) throw await errorFromResponse(res);
      await readText(res);
      sent += file.size;
    } catch (error) {
      // Keep this worker available for the next file. Never activate an incomplete draft.
      const message = error instanceof Error ? error.message : "Upload interrupted";
      const { code, hint, status } =
        error instanceof CliError ? error : { code: "upload_failed", hint: null, status: null };
      const options = { code, exit: 1, hint, status };
      failures.push(new CliError(`Uploading ${file.path} failed: ${message}`, options));
    }
    ctx.out.progress(
      `Uploading ${++done}/${missing.length} files, ${bytes(sent)} of ${bytes(total)}`,
    );
  });
  checkFailures(failures);
  ctx.out.progressDone();
}
