import { z } from "zod";

/** One visitor of one page on one day. */
export type VisitorDay = {
  siteId: string;
  day: string;
  visitor: string;
  views: number;
  seconds: number;
};

const DAY_FORMAT = /^\d{4}-\d{2}-\d{2}$/u;

/** Analytics Engine sends large whole numbers as text. */
const cell = z.union([z.string(), z.number()]).nullish();
const sqlAnswer = z.object({ data: z.array(z.record(z.string(), z.unknown())) });
const visitorRow = z.object({
  site_id: cell,
  day: cell,
  visitor: cell,
  views: cell,
  seconds: cell,
});

function toVisitorDay(row: z.infer<typeof visitorRow>): VisitorDay {
  return {
    siteId: String(row.site_id ?? ""),
    day: String(row.day ?? ""),
    visitor: String(row.visitor ?? ""),
    views: Number(row.views ?? 0),
    seconds: Math.max(0, Number(row.seconds ?? 0)),
  };
}

function isComplete({ day, siteId, views }: VisitorDay): boolean {
  return siteId !== "" && DAY_FORMAT.test(day) && Number.isFinite(views);
}

/** The visitor rows in an answer of the Analytics Engine SQL API, or null when it is no such answer. */
export function readVisitorDays(answer: unknown): VisitorDay[] | null {
  const parsed = sqlAnswer.safeParse(answer);
  if (!parsed.success) return null;
  return parsed.data.data
    .flatMap((row) => visitorRow.safeParse(row).data ?? [])
    .map((row) => toVisitorDay(row))
    .filter((visit) => isComplete(visit));
}
