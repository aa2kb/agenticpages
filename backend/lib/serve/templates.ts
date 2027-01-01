import { hostedCredit } from "./hosted-credit";
import { ERRORS } from "./page-errors";
import type { ErrorKind } from "./page-errors";
import { pageLayout } from "./page-layout";

/** Render the hosted page error and a link back to AgenticPages. */
export function errorPage(kind: ErrorKind, baseUrl: string): string {
  const details = ERRORS[kind];
  return pageLayout({
    title: details.title,
    body: `<h1>${details.heading}</h1><p>${details.message}</p>${hostedCredit(baseUrl)}`,
  });
}

export { escapeHtml } from "./escape-html";
export { gatePage } from "./gate-page";
export { errorStatus, type ErrorKind } from "./page-errors";
export { pageLayout } from "./page-layout";
export { presentationPage } from "./presentation-page";
