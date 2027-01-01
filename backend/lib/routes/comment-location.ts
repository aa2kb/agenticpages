import type { Comment } from "../../db/schema";

/** Keep page coordinates and visibility on the thread root only. */
export function commentLocation(body: {
  parentId?: string | undefined | null;
  pin?: { x: number; y: number } | undefined | null;
  path?: string | undefined | null;
  internal?: boolean | undefined;
}): Pick<Comment, "path" | "pinX" | "pinY" | "internal"> {
  return {
    path: body.parentId ? null : (body.path ?? null),
    pinX: !body.parentId && body.pin ? Math.round(body.pin.x * 1000) : null,
    pinY: !body.parentId && body.pin ? body.pin.y : null,
    internal: body.parentId ? false : Boolean(body.internal),
  };
}
