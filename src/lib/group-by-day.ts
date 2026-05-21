import { format, isToday, isYesterday, startOfDay } from "date-fns";

export interface DayBucket<T> {
  /** YYYY-MM-DD key in local time. */
  dayKey: string;
  /** Local-day Date used for sorting / labelling. */
  day: Date;
  items: T[];
}

/**
 * Groups records by their local calendar day, returning buckets sorted from
 * newest day to oldest. Each item keeps its original ordering inside its day.
 */
export function groupByDay<T>(items: T[], getDate: (item: T) => string | Date): DayBucket<T>[] {
  const buckets = new Map<string, DayBucket<T>>();
  for (const it of items) {
    const raw = getDate(it);
    const d = typeof raw === "string" ? new Date(raw) : raw;
    if (!d || Number.isNaN(d.getTime())) continue;
    const day = startOfDay(d);
    const key = format(day, "yyyy-MM-dd");
    let b = buckets.get(key);
    if (!b) {
      b = { dayKey: key, day, items: [] };
      buckets.set(key, b);
    }
    b.items.push(it);
  }
  return Array.from(buckets.values()).sort((a, b) => (a.dayKey < b.dayKey ? 1 : -1));
}

export function dayLabel(
  day: Date,
  todayLabel: string,
  yesterdayLabel: string,
): string {
  if (isToday(day)) return todayLabel;
  if (isYesterday(day)) return yesterdayLabel;
  return format(day, "PPP");
}
