// Types and labels shared by the calendar's server data (src/lib/calendar.ts)
// and its client grid — no server imports, safe in the browser.

export const CALENDAR_LAYERS = ["events", "tasks", "work", "meetings", "deadlines", "visits", "invoices"] as const;
export type CalendarLayer = (typeof CALENDAR_LAYERS)[number];

export const CALENDAR_LAYER_LABELS: Record<CalendarLayer, string> = {
  events: "My events",
  tasks: "Licensing tasks",
  work: "Project tasks",
  meetings: "Meetings",
  deadlines: "Deadlines",
  visits: "Caregiver visits",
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
  /** Can be dragged to another day/time (own events, tasks the viewer may edit). */
  editable: boolean;
  /** Own events only. */
  notes?: string | null;
  location?: string | null;
};

/** Where an item came from and its row id, from CalendarItem.id ("task:abc"). */
export function parseItemId(id: string): { kind: string; rowId: string } {
  const i = id.indexOf(":");
  return { kind: id.slice(0, i), rowId: id.slice(i + 1) };
}
