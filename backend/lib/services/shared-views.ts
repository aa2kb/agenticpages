/** The views that list what people share with each other. */
export type SharedView = "shared" | "shared-with-me" | "shared-by-me";

/** True for the three sharing views. */
export const isSharedView = (view: string | undefined): view is SharedView =>
  view === "shared" || view === "shared-with-me" || view === "shared-by-me";
