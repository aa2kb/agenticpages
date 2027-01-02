import { findPage } from "./find-page";
import type { Ctx } from "./types";

/** The id of a page that you can open in the chosen workspace. An id passes through, and the server checks it. */
export async function findPageId(ctx: Ctx, ref: string): Promise<string> {
  if (/^st_[A-Za-z0-9]+$/u.test(ref)) return ref;
  const { id } = await findPage(ctx, ref);
  return id;
}
