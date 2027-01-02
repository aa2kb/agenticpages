/**
 * The one rule for a comment that counts in the visitor and analytics numbers: it still exists, and it is not part of
 * an internal thread. A reply follows its first comment, because its own row does not say that the thread is internal.
 */
export function countedComment(comment: "comments" | "c"): string {
  return `${comment}.deleted_at IS NULL AND ${comment}.internal=0 AND EXISTS (
    SELECT 1 FROM comments AS first WHERE first.id=coalesce(${comment}.parent_id,${comment}.id)
      AND first.deleted_at IS NULL AND first.internal=0)`;
}
