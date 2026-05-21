import {
  startOfDay,
  endOfDay,
  startOfWeek,
  endOfWeek,
  differenceInCalendarDays,
  addDays,
  format,
  parseISO,
} from "date-fns";

export type PeriodPreset = "today" | "week" | "biweekly" | "custom";

export interface DateRange {
  from: Date;
  to: Date;
}

function parseLocalISODate(dateISO: string): Date {
  return startOfDay(parseISO(dateISO));
}

export function todayRange(now: Date = new Date()): DateRange {
  return { from: startOfDay(now), to: endOfDay(now) };
}

export function weekRange(now: Date = new Date()): DateRange {
  return {
    from: startOfWeek(now, { weekStartsOn: 1 }),
    to: endOfWeek(now, { weekStartsOn: 1 }),
  };
}

/**
 * Rolling 14-day cycle. The anchor is a Sunday that represents the
 * FIRST day (cycle start) of a pay cycle. Cycles run Sunday → Saturday inclusive.
 * Payment is made Saturday night and includes that Saturday.
 * Returns the [start, end] of the current 14-day window that contains `now`.
 */
export function biweeklyRange(anchorISO: string, now: Date = new Date()): DateRange {
  const anchor = parseLocalISODate(anchorISO);
  const days = differenceInCalendarDays(startOfDay(now), anchor);
  const periodIndex = Math.floor(days / 14);
  const from = addDays(anchor, periodIndex * 14); // Sunday
  const to = endOfDay(addDays(from, 13)); // Saturday inclusive
  return { from: startOfDay(from), to };
}

export function rangeFromPreset(
  preset: PeriodPreset,
  anchorISO: string | null,
  custom?: DateRange,
  now: Date = new Date(),
): DateRange | null {
  switch (preset) {
    case "today":
      return todayRange(now);
    case "week":
      return weekRange(now);
    case "biweekly":
      if (!anchorISO) return null;
      return biweeklyRange(anchorISO, now);
    case "custom":
      if (!custom) return null;
      return { from: startOfDay(custom.from), to: endOfDay(custom.to) };
  }
}

export function formatRange(r: DateRange): string {
  const same =
    r.from.getFullYear() === r.to.getFullYear() &&
    r.from.getMonth() === r.to.getMonth() &&
    r.from.getDate() === r.to.getDate();
  if (same) return format(r.from, "PPP");
  return `${format(r.from, "PP")} – ${format(r.to, "PP")}`;
}

/**
 * Returns the next `count` 14-day cycles. The anchor is a Sunday cycle start.
 * The first returned cycle starts ON the anchor Sunday and ends 13 days later
 * on Saturday (payday). Subsequent cycles each start the next Sunday.
 */
export function previewBiweeklyCycles(anchorISO: string, count = 3): DateRange[] {
  const anchor = parseLocalISODate(anchorISO); // Sunday
  const out: DateRange[] = [];
  for (let i = 0; i < count; i++) {
    const from = addDays(anchor, i * 14);
    const to = endOfDay(addDays(from, 13)); // Saturday inclusive
    out.push({ from: startOfDay(from), to });
  }
  return out;
}

export function isSaturday(d: Date): boolean {
  return d.getDay() === 6;
}

export function isSunday(d: Date): boolean {
  return d.getDay() === 0;
}
