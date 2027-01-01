/** A table cell: a pipe would end the cell, even inside a code span. */
export const cell = (text: string): string => text.replaceAll("|", String.raw`\|`);
