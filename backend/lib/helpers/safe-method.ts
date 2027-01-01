/** Identify methods that may run during a maintenance window. */
export const safeMethod = (method: string): boolean => ["GET", "HEAD", "OPTIONS"].includes(method);
