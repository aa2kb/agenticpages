import type { Context } from "hono";

import { notFound } from "../helpers/errors";
import type { AppEnv } from "../types";
import { findPage } from "./find-comment-page";
import type { CommentPage } from "./find-comment-page";

/** The page, the caller and their role. Pages you can't open look missing. */
export async function openPage(c: Context<AppEnv>, ref: string): Promise<CommentPage> {
  const page = await findPage(c, ref);
  if (!page) throw notFound("No such page");
  return page;
}
