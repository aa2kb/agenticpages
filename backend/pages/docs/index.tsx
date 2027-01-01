import { DocPageView } from "@site/docs/doc-page";

import "@site/docs/docs.css";
import type { Props } from "./index.server";

/** Render the documentation index. */
export default function DocsHome(props: Props) {
  return <DocPageView {...props} />;
}
