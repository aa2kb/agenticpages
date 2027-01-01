import { DocPageView } from "@site/docs/doc-page";

import "@site/docs/docs.css";
import type { Props } from "./[...slug].server";

export default function DocsPageRoute(props: Props) {
  return <DocPageView {...props} />;
}
