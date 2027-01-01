import { DocPageView } from "@site/docs/doc-page";

import "@site/docs/docs.css";
import type { Props } from "./[...slug].server";

/** Render a documentation article for the requested slug. */
export default function DocsPageRoute(props: Props) {
  return <DocPageView {...props} />;
}
