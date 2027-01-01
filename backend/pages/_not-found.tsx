import { NotFoundView } from "@site/views/not-found";

import "@site/site.css";
import type { ReactElement } from "react";

/** Render the documentation site's missing-page view. */
export default function NotFoundPage(): ReactElement {
  return <NotFoundView />;
}
