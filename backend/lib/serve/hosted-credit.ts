import { escapeHtml } from "./escape-html";

/** Link to the host from the bottom of standalone pages. */

export const hostedCredit = (baseUrl: string): string =>
  `<p class="foot">Hosted on <a href="${escapeHtml(baseUrl)}">AgenticPages</a></p>`;
