// Date math for the calendar (docs/calendar-plan.md). Pure and dependency-free,
// so the page (server) and the grid (client) agree on every range. Days are
// "YYYY-MM-DD" strings; weeks start on Sunday.

export const CALENDAR_VIEWS = ["day", "week", "month"] as const;
export type CalendarView = (typeof CALENDAR_VIEWS)[number];

const DAY_MS = 24 * 60 * 60 * 1000;
const utc = (day: string) => {
  const [y, m, d] = day.split("-").map(Number);
  return Date.UTC(y, m - 1, d);
};
const fmt = (ms: number) => new Date(ms).toISOString().slice(0, 10);

export function isDay(value: string | null | undefined): value is string {
  return !!value && /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(utc(value)) && fmt(utc(value)) === value;
}

export function addDays(day: string, n: number) {
  return fmt(utc(day) + n * DAY_MS);
}

/** 0 = Sunday … 6 = Saturday. */
export function weekday(day: string) {
  return new Date(utc(day)).getUTCDay();
}

export function startOfWeek(day: string) {
  return addDays(day, -weekday(day));
}

export function startOfMonth(day: string) {
  return `${day.slice(0, 7)}-01`;
}

export function addMonths(day: string, n: number) {
  const [y, m, d] = day.split("-").map(Number);
  const first = new Date(Date.UTC(y, m - 1 + n, 1));
  const lastDay = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0)).getUTCDate();
  return fmt(Date.UTC(first.getUTCFullYear(), first.getUTCMonth(), Math.min(d, lastDay)));
}

/** Every day from `from` to `to`, inclusive. */
export function daysBetween(from: string, to: string): string[] {
  const out: string[] = [];
  for (let d = from; d <= to; d = addDays(d, 1)) out.push(d);
  return out;
}

/** The days a view shows: one day, Sunday–Saturday, or the whole weeks covering the month. */
export function viewRange(view: CalendarView, day: string): { from: string; to: string } {
  if (view === "day") return { from: day, to: day };
  if (view === "week") {
    const from = startOfWeek(day);
    return { from, to: addDays(from, 6) };
  }
  const first = startOfMonth(day);
  const last = addDays(addMonths(first, 1), -1);
  return { from: startOfWeek(first), to: addDays(startOfWeek(last), 6) };
}

/** Previous/next page of a view. */
export function shiftView(view: CalendarView, day: string, dir: 1 | -1) {
  if (view === "day") return addDays(day, dir);
  if (view === "week") return addDays(day, 7 * dir);
  return addMonths(day, dir);
}

/** An instant's calendar day and minutes since midnight, on the wall clock in `timeZone`. */
export function zonedDayAndMinutes(iso: string, timeZone: string): { day: string; minutes: number } {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-US", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    })
      .formatToParts(new Date(iso))
      .map((p) => [p.type, p.value]),
  );
  return { day: `${parts.year}-${parts.month}-${parts.day}`, minutes: Number(parts.hour) * 60 + Number(parts.minute) };
}

/** Today in `timeZone`. */
export function zonedToday(timeZone: string, now = new Date()) {
  return zonedDayAndMinutes(now.toISOString(), timeZone).day;
}

/** "December 2026", "Nov 30 – Dec 6, 2026", "Wednesday, December 2". */
export function viewTitle(view: CalendarView, day: string) {
  const d = new Date(utc(day));
  const f = (o: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat("en-US", { timeZone: "UTC", ...o }).format(d);
  if (view === "month") return f({ month: "long", year: "numeric" });
  if (view === "day") return f({ weekday: "long", month: "long", day: "numeric", year: "numeric" });
  const { from, to } = viewRange("week", day);
  const a = new Date(utc(from));
  const b = new Date(utc(to));
  const g = (x: Date, o: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat("en-US", { timeZone: "UTC", ...o }).format(x);
  const sameMonth = a.getUTCMonth() === b.getUTCMonth();
  const sameYear = a.getUTCFullYear() === b.getUTCFullYear();
  return `${g(a, { month: "short", day: "numeric", ...(sameYear ? {} : { year: "numeric" }) })} – ${g(b, sameMonth ? { day: "numeric" } : { month: "short", day: "numeric" })}, ${b.getUTCFullYear()}`;
}
