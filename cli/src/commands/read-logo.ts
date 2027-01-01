import { readFile, stat } from "node:fs/promises";
import { extname, resolve } from "node:path";

import { UsageError } from "../types";
import type { Ctx } from "../types";

const maxLogoBytes = 65_536;
/** Read a supported local logo into the data URL used by workspace settings. */
export async function readLogo(
  ctx: Ctx,
  file: string | null | undefined,
): Promise<string | null | undefined> {
  if (!file) return file;
  const mime = new Map([
    [".png", "png"],
    [".jpg", "jpeg"],
    [".jpeg", "jpeg"],
    [".webp", "webp"],
  ]).get(extname(file).toLowerCase());
  if (!mime) throw new UsageError("Choose a PNG, JPEG or WebP logo.");
  const path = resolve(ctx.io.cwd, file);
  const info = await stat(path);
  if (!info.isFile() || info.size > maxLogoBytes) {
    throw new UsageError("Use a logo file up to 64 KiB.");
  }
  const content = await readFile(path);
  return `data:image/${mime};base64,${content.toString("base64")}`;
}
