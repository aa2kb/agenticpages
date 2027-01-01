import { getTableName, is } from "drizzle-orm";
import { PgTable, getTableConfig } from "drizzle-orm/pg-core";

type Relation = { from: string; to: string; label: string; optional: boolean };

/** Collects the Drizzle PostgreSQL tables exported by a schema module, sorted by name (stable output). */
export function tablesOf(schema: Record<string, unknown>): PgTable[] {
  return Object.values(schema)
    .filter((v): v is PgTable => is(v, PgTable))
    .sort((a, b) => getTableName(a).localeCompare(getTableName(b)));
}

/** Key markers for one column: PK, FK, UK. */
function keysOf(table: PgTable, column: string): string[] {
  const cfg = getTableConfig(table);
  const col = cfg.columns.find((c) => c.name === column);
  if (!col) throw new Error(`Unknown column ${column}`);
  const composite = cfg.primaryKeys.some((pk) => pk.columns.some((c) => c.name === column));
  const fk = cfg.foreignKeys.some((f) => f.reference().columns.some((c) => c.name === column));
  const unique =
    col.isUnique ||
    cfg.indexes.some(
      (i) =>
        i.config.unique &&
        i.config.columns.length === 1 &&
        i.config.columns.every((c) => "name" in c && c.name === column),
    );
  return [
    col.primary || composite ? "PK" : "",
    fk ? "FK" : "",
    unique && !col.primary ? "UK" : "",
  ].filter(Boolean);
}

/** One Mermaid entity block. */
function entity(table: PgTable): string {
  const cfg = getTableConfig(table);
  const rows = cfg.columns.map((c) => {
    const keys = keysOf(table, c.name).join(", ");
    const note = c.notNull ? "" : ' "nullable"';
    return `        ${c.getSQLType().replace(/ .*/, "").toLowerCase()} ${c.name}${keys ? ` ${keys}` : ""}${note}`;
  });
  return [`    ${cfg.name} {`, ...rows, "    }"].join("\n");
}

/** Foreign-key relations, one per (child, parent, column). */
function relations(tables: PgTable[]): Relation[] {
  return tables.flatMap((t) => {
    const cfg = getTableConfig(t);
    return cfg.foreignKeys.map((foreignKey) => {
      const ref = foreignKey.reference();
      const column = ref.columns[0];
      return {
        from: getTableName(ref.foreignTable),
        to: cfg.name,
        label: column?.name ?? "",
        optional: !column?.notNull,
      };
    });
  });
}

/** Renders a Mermaid erDiagram for the given tables. */
export function toMermaid(tables: PgTable[]): string {
  const rels = relations(tables).map(
    (r) => `    ${r.from} ||--o{ ${r.to} : "${r.label}${r.optional ? " (optional)" : ""}"`,
  );
  return ["erDiagram", ...rels, "", ...tables.map(entity)].join("\n");
}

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
