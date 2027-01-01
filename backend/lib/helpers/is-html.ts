import { extensionOf } from "./extension-of";
/** Recognize the HTML extensions supported by the viewer. */
export const isHtml = (path: string): boolean => ["html", "htm"].includes(extensionOf(path));
