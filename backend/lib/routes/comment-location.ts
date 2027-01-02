import type { Comment } from "../../db/schema";

type NewComment = {
  pin?: { x: number; y: number } | undefined;
  path?: string | undefined;
  internal?: boolean | undefined;
};
/** Keep page coordinates on the thread root only. A reply is as internal as its thread. */
export function commentLocation(
  { pin, path, internal }: NewComment,
  root: Comment | null,
): Pick<Comment, "path" | "pinX" | "pinY" | "internal"> {
  if (root) return { path: null, pinX: null, pinY: null, internal: root.internal };
  return {
    path: path ?? null,
    pinX: pin ? Math.round(pin.x * 1000) : null,
    pinY: pin?.y ?? null,
    internal: internal ?? false,
  };
}
