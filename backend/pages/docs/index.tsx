import { DocPageView } from "@site/docs/doc-page";
import type { ReactElement } from "react";

import "@site/docs/docs.css";
import type { Props } from "./index.server";

/** Render the documentation index. */
export default function DocsHome(props: Props): ReactElement {
  return <DocPageView {...props} />;
}
