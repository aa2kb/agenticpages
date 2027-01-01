import { DocPageView } from "@site/docs/doc-page";
import type { ReactElement } from "react";

import "@site/docs/docs.css";
import type { Props } from "./[...slug].server";

/** Render a documentation article for the requested slug. */
export default function DocsPageRoute(props: Props): ReactElement {
  return <DocPageView {...props} />;
}
