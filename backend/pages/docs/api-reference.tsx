import { ApiReferenceView } from "@site/docs/api-reference";

import "@site/site.css";
import type { ReactElement } from "react";

/** Render the API reference from the published specification. */
export default function ApiReferencePage(): ReactElement {
  return <ApiReferenceView />;
}
