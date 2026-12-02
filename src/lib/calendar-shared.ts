// Types and labels shared by the calendar's server data (src/lib/calendar.ts)
// and its client grid — no server imports, safe in the browser.

export const CALENDAR_LAYERS = ["tasks", "work", "meetings", "deadlines", "invoices"] as const;
export type CalendarLayer = (typeof CALENDAR_LAYERS)[number];

export const CALENDAR_LAYER_LABELS: Record<CalendarLayer, string> = {
  tasks: "Licensing tasks",
  work: "Project tasks",
  meetings: "Meetings",
  deadlines: "Deadlines",
  invoices: "Invoices due",
};

export type CalendarItem = {
  id: string;
  layer: CalendarLayer;
  title: string;
  /** The client, project or case it belongs to. */
  context: string | null;
  allDay: boolean;
  /** All-day: "YYYY-MM-DD". Timed: an ISO instant. */
  start: string;
  /** All-day: last day, inclusive. Timed: an ISO instant. Null = same as start. */
  end: string | null;
  href: string;
  joinUrl: string | null;
  people: { id: string; name: string }[];
  /** e.g. "In progress", "Booked", "Sent". */
  status: string | null;
  done: boolean;
};
