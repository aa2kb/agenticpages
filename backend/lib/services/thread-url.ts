/** The query parameter that names a thread in a viewer address. The viewer keeps it from the page. */
export const THREAD_PARAMETER = "ap-thread";

/** The shape of a comment id, for addresses anyone can write. */
export const COMMENT_ID = /^cm_[0-9a-z]{16}$/;

/** The page in the viewer, at the thread's own path, with `ap-thread` naming the first comment. */
export function threadUrl(
  viewerUrl: string,
  { id, path }: { id: string; path: string | null },
): string {
  const base = "https://path.invalid";
  const at = new URL(path !== null && URL.canParse(path, base) ? path : "/", base);
  const pathname = at.pathname === "/" ? "" : at.pathname;
  const query = `?${THREAD_PARAMETER}=${encodeURIComponent(id)}`;
  // The thread comes first, so that one in the comment's own path cannot replace it.
  return `${viewerUrl}${pathname}${query}${at.search.replace("?", "&")}${at.hash}`;
}
