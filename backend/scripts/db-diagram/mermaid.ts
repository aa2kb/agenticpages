import type { PgTable } from "drizzle-orm/pg-core";

import { toMermaid } from "./to-mermaid.ts";

export { toMermaid } from "./to-mermaid.ts";
export { tablesOf } from "./tables-of.ts";
/** Full markdown document written to docs/database-schema.md. */
export function toMarkdown(tables: PgTable[]): string {
  return `# Database schema

Generated from \`backend/db/schema.ts\` by \`pnpm db:generate\`. Do not edit by hand.
Clerk proves identity at sign-in only; the app then keeps its own sessions and API keys (docs/decisions/auth-session.md). Times are epoch milliseconds; ids are prefixed random strings.

\`\`\`mermaid
${toMermaid(tables)}
\`\`\`
`;
}
