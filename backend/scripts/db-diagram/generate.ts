/** Writes docs/database-schema.md (in the private main repo) from backend/db/schema.ts. */
import { writeFileSync } from "node:fs";
import path from "node:path";

import * as schema from "../../db/schema.ts";
import { tablesOf, toMarkdown } from "./mermaid.ts";

const out = path.resolve(import.meta.dirname, "../../../../docs/database-schema.md");
writeFileSync(out, toMarkdown(tablesOf(schema)));
console.log(`Wrote ${path.relative(process.cwd(), out)}`);
