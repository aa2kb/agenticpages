import type { SQL } from "drizzle-orm";
import { or } from "drizzle-orm";

import type { SharedView } from "./shared-views";

type Sides = { readonly withMe: SQL | undefined; readonly byMe: SQL | undefined };

/** The side of sharing that a view shows; `shared` shows both. */
export function sharedSide(view: SharedView, { withMe, byMe }: Sides): SQL | undefined {
  if (view === "shared") return or(withMe, byMe);
  return view === "shared-with-me" ? withMe : byMe;
}
