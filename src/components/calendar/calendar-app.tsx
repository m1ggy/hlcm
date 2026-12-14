"use client";

import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { ChevronLeft, ChevronRight, ExternalLink, MapPin, Pencil, Plus, Video } from "lucide-react";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { CALENDAR_LAYER_LABELS, type CalendarItem, type CalendarLayer } from "@/lib/calendar-shared";
import {
  addDays,
  daysBetween,
  shiftView,
  startOfMonth,
  viewRange,
  viewTitle,
  weekday,
  zonedDayAndMinutes,
  type CalendarView,
} from "@/lib/calendar-dates";
import { zonedInputToISOString } from "@/lib/time-entries";
import { unexpectedErrorMessage } from "@/lib/action-result";
import { moveItemAction } from "@/lib/actions/calendar";
import { EventDialog, type EventDraft } from "@/components/calendar/event-dialog";

// docs/calendar-plan.md. Server data in; the view/date/person go through the
// address (server re-renders); layer toggles are instant and remembered per
// browser. Phase 2: own events (click an empty slot or press C), drag to
// reschedule what you may edit, and keyboard shortcuts.

// One colour per layer: a dot, and a tinted chip with a solid left edge.
const LAYER_STYLES: Record<CalendarLayer, { dot: string; chip: string }> = {
  events: { dot: "bg-pink-500", chip: "border-pink-500 bg-pink-100 text-pink-950 dark:bg-pink-950 dark:text-pink-100" },
  tasks: { dot: "bg-blue-500", chip: "border-blue-500 bg-blue-100 text-blue-950 dark:bg-blue-950 dark:text-blue-100" },
  work: { dot: "bg-violet-500", chip: "border-violet-500 bg-violet-100 text-violet-950 dark:bg-violet-950 dark:text-violet-100" },
  meetings: { dot: "bg-emerald-500", chip: "border-emerald-500 bg-emerald-100 text-emerald-950 dark:bg-emerald-950 dark:text-emerald-100" },
  deadlines: { dot: "bg-red-500", chip: "border-red-500 bg-red-100 text-red-950 dark:bg-red-950 dark:text-red-100" },
  visits: { dot: "bg-cyan-500", chip: "border-cyan-500 bg-cyan-100 text-cyan-950 dark:bg-cyan-950 dark:text-cyan-100" },
  invoices: { dot: "bg-amber-500", chip: "border-amber-500 bg-amber-100 text-amber-950 dark:bg-amber-950 dark:text-amber-100" },
};

const HIDDEN_KEY = "calendar.hiddenLayers";

// Hidden layers, remembered in this browser. Kept in memory as well, so a
// toggle still works for this visit when storage is blocked.
const hiddenListeners = new Set<() => void>();
let hiddenMemory = "[]";
function readHidden() {
  try {
    return localStorage.getItem(HIDDEN_KEY) ?? hiddenMemory;
  } catch {
    return hiddenMemory;
  }
}
function subscribeHidden(cb: () => void) {
  hiddenListeners.add(cb);
  return () => {
    hiddenListeners.delete(cb);
  };
}
function useHiddenLayers(): CalendarLayer[] {
  const raw = useSyncExternalStore(subscribeHidden, readHidden, () => "[]");
  return useMemo(() => {
    try {
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed.filter((l): l is CalendarLayer => typeof l === "string") : [];
    } catch {
      return [];
    }
  }, [raw]);
}
function toggleHiddenLayer(layer: CalendarLayer) {
  let current: string[] = [];
  try {
    current = JSON.parse(readHidden());
  } catch {
    // Start over.
  }
  const next = JSON.stringify(current.includes(layer) ? current.filter((l) => l !== layer) : [...current, layer]);
  hiddenMemory = next;
  try {
    localStorage.setItem(HIDDEN_KEY, next);
  } catch {
    // Not remembered; still applies for this visit.
  }
  hiddenListeners.forEach((l) => l());
}

const HOUR_PX = 48;
const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const DAY_MS = 24 * 60 * 60 * 1000;

/* ---------- Drag and drop ---------- */

// Plain pointer events rather than a drag library: the grid already knows
// its geometry, and a drop needs just a day (from the data-drop-day under
// the pointer) and, on the time grid, minutes from the pointer's height.
// Mouse and pen only — on touch, a press on an item still opens it and the
// grid keeps scrolling normally.

type DropTarget = { day: string; minutes: number | null };
type DragInfo = { itemId: string; target: DropTarget | null };
type DragApi = {
  dragging: DragInfo | null;
  start: (e: React.PointerEvent, item: CalendarItem, fromDay: string) => void;
  /** True right after a drag ends, so the click that follows doesn't open the item. */
  justDragged: () => boolean;
};

const snap = (minutes: number, step = 15) => Math.max(0, Math.min(24 * 60 - step, Math.round(minutes / step) * step));
const hhmm = (minutes: number) => `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;
const dayDiff = (from: string, to: string) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY_MS);

function dropTargetAt(x: number, y: number, grabMinutes: number, timed: boolean): DropTarget | null {
  for (const el of document.elementsFromPoint(x, y)) {
    if (!(el instanceof HTMLElement) || !el.dataset.dropDay) continue;
    if (el.dataset.dropKind === "time" && timed) {
      const top = el.getBoundingClientRect().top;
      return { day: el.dataset.dropDay, minutes: snap(((y - top) / HOUR_PX) * 60 - grabMinutes) };
    }
    return { day: el.dataset.dropDay, minutes: null };
  }
  return null;
}

/** Where the item lands, computed the same way as the server (src/lib/calendar-events.ts moveEvent). */
function movedItem(item: CalendarItem, fromDay: string, target: DropTarget, timeZone: string): CalendarItem {
  if (item.allDay) {
    const days = dayDiff(fromDay, target.day);
    return { ...item, start: addDays(item.start, days), end: item.end ? addDays(item.end, days) : null };
  }
  const length = Date.parse(item.end ?? item.start) - Date.parse(item.start);
  const minutes = target.minutes ?? zonedDayAndMinutes(item.start, timeZone).minutes;
  const start = zonedInputToISOString(`${target.day}T${hhmm(snap(minutes))}`, timeZone);
  return { ...item, start, end: new Date(Date.parse(start) + length).toISOString() };
}

function useDrag(timeZone: string, onDrop: (item: CalendarItem, fromDay: string, target: DropTarget) => void): DragApi {
  const [dragging, setDragging] = useState<DragInfo | null>(null);
  const suppressClickUntil = useRef(0);

  const start = useCallback(
    (e: React.PointerEvent, item: CalendarItem, fromDay: string) => {
      if (!item.editable || e.button !== 0 || e.pointerType === "touch") return;
      const startX = e.clientX;
      const startY = e.clientY;
      // On the time grid, keep the pointer at the same spot on the event.
      let grab = 0;
      if (!item.allDay) {
        const column = (e.currentTarget as HTMLElement).closest<HTMLElement>("[data-drop-kind=time]");
        if (column) {
          const pointer = ((e.clientY - column.getBoundingClientRect().top) / HOUR_PX) * 60;
          const s = zonedDayAndMinutes(item.start, timeZone);
          grab = s.day === fromDay ? pointer - s.minutes : pointer;
        }
      }
      let active = false;
      let last: DropTarget | null = null;

      const move = (ev: PointerEvent) => {
        if (!active && Math.hypot(ev.clientX - startX, ev.clientY - startY) < 5) return;
        active = true;
        ev.preventDefault();
        last = dropTargetAt(ev.clientX, ev.clientY, grab, !item.allDay);
        setDragging({ itemId: item.id, target: last });
      };
      const up = () => {
        window.removeEventListener("pointermove", move);
        window.removeEventListener("pointerup", up);
        window.removeEventListener("keydown", cancel);
        setDragging(null);
        if (!active) return;
        suppressClickUntil.current = Date.now() + 300;
        if (last) onDrop(item, fromDay, last);
      };
      const cancel = (ev: KeyboardEvent) => {
        if (ev.key !== "Escape") return;
        last = null;
        up();
      };
      window.addEventListener("pointermove", move);
      window.addEventListener("pointerup", up);
      window.addEventListener("keydown", cancel);
    },
    [timeZone, onDrop],
  );

  return { dragging, start, justDragged: () => Date.now() < suppressClickUntil.current };
}

/* ---------- The page ---------- */

type Props = {
  view: CalendarView;
  date: string;
  today: string;
  timeZone: string;
  layers: CalendarLayer[];
  items: CalendarItem[];
  person: string;
  people: { id: string; name: string }[];
  canViewOthers: boolean;
};

function without<T>(map: Record<string, T>, key: string): Record<string, T> {
  const next = { ...map };
  delete next[key];
  return next;
}

function isTypingTarget(el: EventTarget | null) {
  if (!(el instanceof HTMLElement)) return false;
  return el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.tagName === "SELECT" || el.isContentEditable;
}

export function CalendarApp(props: Props) {
  const { view, date, today, timeZone, layers, items, person, people, canViewOthers } = props;
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const hidden = useHiddenLayers();
  const [selected, setSelected] = useState<CalendarItem | null>(null);
  const [draft, setDraft] = useState<EventDraft | null>(null);
  const canAddEvents = layers.includes("events") && person === "me";

  // Moves shown straight away, until the server's copy of the items arrives.
  const [moved, setMoved] = useState<Record<string, CalendarItem>>({});
  const [itemsSeen, setItemsSeen] = useState(items);
  if (itemsSeen !== items) {
    setItemsSeen(items);
    setMoved({});
  }

  const go = useCallback(
    (next: { view?: CalendarView; date?: string; person?: string }) => {
      const params = new URLSearchParams();
      params.set("view", next.view ?? view);
      params.set("date", next.date ?? date);
      const p = next.person ?? person;
      if (p !== "me") params.set("person", p);
      startTransition(() => router.push(`/calendar?${params}`));
    },
    [view, date, person, router],
  );

  const newEvent = useCallback(
    (day: string, minutes: number | null) => {
      if (!canAddEvents) return;
      const startMin = minutes ?? snap(zonedDayAndMinutes(new Date().toISOString(), timeZone).minutes + 60, 60);
      const endMin = Math.min(startMin + 60, 24 * 60 - 15);
      setDraft({ title: "", allDay: minutes === null && view === "month", startDay: day, endDay: day, startTime: hhmm(startMin), endTime: hhmm(endMin), location: "", notes: "" });
    },
    [canAddEvents, timeZone, view],
  );

  const onDrop = useCallback(
    (item: CalendarItem, fromDay: string, target: DropTarget) => {
      const next = movedItem(item, fromDay, target, timeZone);
      if (next.start === item.start && next.end === item.end) return;
      setMoved((m) => ({ ...m, [item.id]: next }));
      startTransition(async () => {
        try {
          const result = await moveItemAction(item.id, fromDay, target.day, target.minutes);
          if (!result.ok) {
            setMoved((m) => without(m, item.id));
            toast.error(result.error);
          }
        } catch (error) {
          setMoved((m) => without(m, item.id));
          toast.error(unexpectedErrorMessage(error, "Couldn't move that"));
        }
      });
    },
    [timeZone],
  );
  const drag = useDrag(timeZone, onDrop);

  // Keyboard: T today · D/W/M view · J/K or ←/→ previous/next · C new event.
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.metaKey || e.ctrlKey || e.altKey || isTypingTarget(e.target) || selected || draft) return;
      if (document.querySelector("[role=dialog]")) return;
      const key = e.key.toLowerCase();
      const actions: Record<string, () => void> = {
        t: () => go({ date: today }),
        d: () => go({ view: "day" }),
        w: () => go({ view: "week" }),
        m: () => go({ view: "month" }),
        j: () => go({ date: shiftView(view, date, 1) }),
        arrowright: () => go({ date: shiftView(view, date, 1) }),
        k: () => go({ date: shiftView(view, date, -1) }),
        arrowleft: () => go({ date: shiftView(view, date, -1) }),
        c: () => newEvent(date, null),
      };
      const action = actions[key];
      if (!action) return;
      e.preventDefault();
      action();
    }
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [go, newEvent, view, date, today, selected, draft]);

  const visible = useMemo(() => items.filter((i) => !hidden.includes(i.layer)).map((i) => moved[i.id] ?? i), [items, hidden, moved]);
  const showPeople = person !== "me";
  const open = (item: CalendarItem) => {
    if (!drag.justDragged()) setSelected(item);
  };

  function editEvent(item: CalendarItem) {
    const s = item.allDay ? { day: item.start, minutes: 9 * 60 } : zonedDayAndMinutes(item.start, timeZone);
    const e = item.allDay ? { day: item.end ?? item.start, minutes: 10 * 60 } : zonedDayAndMinutes(item.end ?? item.start, timeZone);
    setSelected(null);
    setDraft({
      id: item.id,
      title: item.title,
      allDay: item.allDay,
      startDay: s.day,
      endDay: e.day,
      startTime: hhmm(s.minutes),
      endTime: hhmm(e.minutes),
      location: item.location ?? "",
      notes: item.notes ?? "",
    });
  }

  return (
    <div className="flex min-h-[calc(100svh-7rem)] flex-col gap-4 lg:flex-row">
      <aside className="flex shrink-0 flex-col gap-5 lg:w-56">
        <div className="hidden lg:block">
          <MiniMonth date={date} today={today} rangeFrom={viewRange(view, date).from} rangeTo={viewRange(view, date).to} onPick={(d) => go({ date: d })} />
        </div>
        {canViewOthers && (
          <div className="space-y-1.5">
            <p className="text-xs font-medium text-muted-foreground">Whose calendar</p>
            <Select
              items={{ me: "Me", everyone: "Everyone", ...Object.fromEntries(people.map((p) => [p.id, p.name])) }}
              value={person}
              onValueChange={(v) => v && go({ person: String(v) })}
            >
              <SelectTrigger size="sm" className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="me">Me</SelectItem>
                <SelectItem value="everyone">Everyone</SelectItem>
                {people.map((p) => (
                  <SelectItem key={p.id} value={p.id}>
                    {p.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        )}
        {layers.length > 1 && (
          <div className="space-y-1.5">
            <p className="text-xs font-medium text-muted-foreground">Layers</p>
            <ul className="flex flex-wrap gap-x-4 gap-y-1.5 lg:flex-col">
              {layers.map((layer) => (
                <li key={layer}>
                  <label className="flex cursor-pointer items-center gap-2 text-sm">
                    <Checkbox checked={!hidden.includes(layer)} onCheckedChange={() => toggleHiddenLayer(layer)} />
                    <span className={cn("size-2 rounded-full", LAYER_STYLES[layer].dot)} aria-hidden />
                    {CALENDAR_LAYER_LABELS[layer]}
                    <span className="ml-auto text-xs tabular-nums text-muted-foreground">{items.filter((i) => i.layer === layer).length || ""}</span>
                  </label>
                </li>
              ))}
            </ul>
          </div>
        )}
        <p className="hidden text-xs leading-relaxed text-muted-foreground lg:block">
          <kbd className="font-sans font-medium">T</kbd> today · <kbd className="font-sans font-medium">D W M</kbd> view ·{" "}
          <kbd className="font-sans font-medium">J K</kbd> back/forward
          {canAddEvents && (
            <>
              {" "}
              · <kbd className="font-sans font-medium">C</kbd> new event
            </>
          )}
        </p>
      </aside>

      <section className="flex min-w-0 flex-1 flex-col gap-3">
        <header className="flex flex-wrap items-center gap-2">
          <Button variant="outline" size="sm" onClick={() => go({ date: today })} title="Today (T)">
            Today
          </Button>
          <div className="flex">
            <Button variant="ghost" size="icon-sm" aria-label="Previous" title="Previous (K)" onClick={() => go({ date: shiftView(view, date, -1) })}>
              <ChevronLeft />
            </Button>
            <Button variant="ghost" size="icon-sm" aria-label="Next" title="Next (J)" onClick={() => go({ date: shiftView(view, date, 1) })}>
              <ChevronRight />
            </Button>
          </div>
          <h1 className={cn("text-lg font-semibold transition-opacity", pending && "opacity-60")}>{viewTitle(view, date)}</h1>
          <div className="ml-auto flex items-center gap-2">
            {canAddEvents && (
              <Button size="sm" onClick={() => newEvent(date, null)} title="New event (C)">
                <Plus /> Event
              </Button>
            )}
            <div className="flex rounded-lg border p-0.5" role="group" aria-label="View">
              {(["day", "week", "month"] as const).map((v) => (
                <Button
                  key={v}
                  variant={v === view ? "secondary" : "ghost"}
                  size="xs"
                  aria-pressed={v === view}
                  onClick={() => go({ view: v })}
                  title={`${v[0].toUpperCase()}${v.slice(1)} (${v[0].toUpperCase()})`}
                  className="capitalize"
                >
                  {v}
                </Button>
              ))}
            </div>
          </div>
        </header>

        <div className={cn("min-h-0 flex-1 transition-opacity", pending && "opacity-80", drag.dragging && "select-none")}>
          {view === "month" ? (
            <MonthGrid
              date={date}
              today={today}
              timeZone={timeZone}
              items={visible}
              drag={drag}
              onSelect={open}
              onOpenDay={(d) => go({ view: "day", date: d })}
              onCreate={canAddEvents ? newEvent : undefined}
            />
          ) : (
            <TimeGrid
              days={view === "day" ? [date] : daysBetween(viewRange("week", date).from, viewRange("week", date).to)}
              today={today}
              timeZone={timeZone}
              items={visible}
              showPeople={showPeople}
              drag={drag}
              onSelect={open}
              onOpenDay={(d) => go({ view: "day", date: d })}
              onCreate={canAddEvents ? newEvent : undefined}
            />
          )}
        </div>
      </section>

      <ItemSheet item={selected} timeZone={timeZone} onClose={() => setSelected(null)} onEdit={editEvent} />
      <EventDialog draft={draft} onClose={() => setDraft(null)} />
    </div>
  );
}

/* ---------- Mini month ---------- */

function MiniMonth({
  date,
  today,
  rangeFrom,
  rangeTo,
  onPick,
}: {
  date: string;
  today: string;
  rangeFrom: string;
  rangeTo: string;
  onPick: (day: string) => void;
}) {
  const [month, setMonth] = useState(startOfMonth(date));
  // Follow the main view when it moves to another day.
  const [followed, setFollowed] = useState(date);
  if (followed !== date) {
    setFollowed(date);
    setMonth(startOfMonth(date));
  }
  const { from, to } = viewRange("month", month);
  const days = daysBetween(from, to);
  return (
    <div className="select-none">
      <div className="mb-1 flex items-center justify-between">
        <span className="text-sm font-medium">{viewTitle("month", month)}</span>
        <div className="flex">
          <Button variant="ghost" size="icon-xs" aria-label="Previous month" onClick={() => setMonth(shiftView("month", month, -1))}>
            <ChevronLeft />
          </Button>
          <Button variant="ghost" size="icon-xs" aria-label="Next month" onClick={() => setMonth(shiftView("month", month, 1))}>
            <ChevronRight />
          </Button>
        </div>
      </div>
      <div className="grid grid-cols-7 text-center text-[0.7rem]">
        {WEEKDAYS.map((w) => (
          <span key={w} className="py-1 text-muted-foreground">
            {w[0]}
          </span>
        ))}
        {days.map((d) => {
          const inRange = d >= rangeFrom && d <= rangeTo;
          return (
            <button
              key={d}
              type="button"
              onClick={() => onPick(d)}
              className={cn(
                "m-px rounded-md py-1 tabular-nums hover:bg-muted",
                d.slice(0, 7) !== month.slice(0, 7) && "text-muted-foreground/60",
                inRange && "bg-muted",
                d === today && "bg-primary font-semibold text-primary-foreground hover:bg-primary/90",
              )}
            >
              {Number(d.slice(8))}
            </button>
          );
        })}
      </div>
    </div>
  );
}

/* ---------- Day / week ---------- */
/* ---------- Day / week ---------- */

type Placed = { item: CalendarItem; top: number; height: number; col: number; cols: number };

/** Timed items for one day, laid out side by side where they overlap. */
function placeTimed(items: CalendarItem[], day: string, timeZone: string): Placed[] {
  const spans = items
    .map((item) => {
      const s = zonedDayAndMinutes(item.start, timeZone);
      const e = zonedDayAndMinutes(item.end ?? item.start, timeZone);
      if (s.day > day || e.day < day) return null;
      const startMin = s.day < day ? 0 : s.minutes;
      const endMin = e.day > day ? 24 * 60 : e.minutes;
      return { item, startMin, endMin: Math.max(endMin, startMin + 20) };
    })
    .filter((x): x is NonNullable<typeof x> => !!x)
    .sort((a, b) => a.startMin - b.startMin || b.endMin - a.endMin);

  const placed: Placed[] = [];
  let cluster: (typeof spans[number] & { col: number })[] = [];
  let clusterEnd = -1;
  const flush = () => {
    const cols = Math.max(1, ...cluster.map((c) => c.col + 1));
    for (const c of cluster) {
      placed.push({ item: c.item, top: (c.startMin / 60) * HOUR_PX, height: ((c.endMin - c.startMin) / 60) * HOUR_PX, col: c.col, cols });
    }
    cluster = [];
  };
  for (const s of spans) {
    if (s.startMin >= clusterEnd) {
      flush();
      clusterEnd = -1;
    }
    const used = new Set(cluster.filter((c) => c.endMin > s.startMin).map((c) => c.col));
    let col = 0;
    while (used.has(col)) col++;
    cluster.push({ ...s, col });
    clusterEnd = Math.max(clusterEnd, s.endMin);
  }
  flush();
  return placed;
}

function allDayOn(items: CalendarItem[], day: string) {
  return items.filter((i) => i.allDay && i.start <= day && (i.end ?? i.start) >= day);
}

function TimeGrid({
  days,
  today,
  timeZone,
  items,
  showPeople,
  drag,
  onSelect,
  onOpenDay,
  onCreate,
}: {
  days: string[];
  today: string;
  timeZone: string;
  items: CalendarItem[];
  showPeople: boolean;
  drag: DragApi;
  onSelect: (item: CalendarItem) => void;
  onOpenDay: (day: string) => void;
  onCreate?: (day: string, minutes: number | null) => void;
}) {
  const scroller = useRef<HTMLDivElement>(null);
  const [now, setNow] = useState<{ day: string; minutes: number } | null>(null);

  useEffect(() => {
    const tick = () => setNow(zonedDayAndMinutes(new Date().toISOString(), timeZone));
    tick();
    const id = setInterval(tick, 60_000);
    return () => clearInterval(id);
  }, [timeZone]);

  // Open at 7am, or an hour before now when looking at today.
  const firstDay = days[0];
  const showsToday = days.includes(today);
  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const nowMin = zonedDayAndMinutes(new Date().toISOString(), timeZone).minutes;
    const hour = showsToday ? Math.max(0, Math.min(Math.floor(nowMin / 60) - 1, 16)) : 7;
    el.scrollTop = hour * HOUR_PX;
  }, [firstDay, showsToday, timeZone]);

  const timed = items.filter((i) => !i.allDay);
  const cols = `3.5rem repeat(${days.length}, minmax(0, 1fr))`;
  const maxAllDay = Math.max(0, ...days.map((d) => allDayOn(items, d).length));
  const target = drag.dragging?.target ?? null;
  const dragged = drag.dragging ? items.find((i) => i.id === drag.dragging!.itemId) : undefined;
  const draggedMinutes = dragged && !dragged.allDay ? Math.max(15, (Date.parse(dragged.end ?? dragged.start) - Date.parse(dragged.start)) / 60_000) : 60;

  return (
    <div className="flex h-full max-h-[calc(100svh-10rem)] min-h-[28rem] flex-col overflow-hidden rounded-lg border bg-card">
      <div className="grid shrink-0 border-b" style={{ gridTemplateColumns: cols }}>
        <div />
        {days.map((d) => (
          <button
            key={d}
            type="button"
            data-drop-day={d}
            onClick={() => onOpenDay(d)}
            className={cn("flex items-baseline justify-center gap-1.5 border-l py-2 text-sm hover:bg-muted/60", target?.day === d && target.minutes === null && "bg-primary/10")}
          >
            <span className="text-xs text-muted-foreground">{WEEKDAYS[weekday(d)]}</span>
            <span
              className={cn(
                "inline-flex size-7 items-center justify-center rounded-full tabular-nums",
                d === today && "bg-primary font-semibold text-primary-foreground",
              )}
            >
              {Number(d.slice(8))}
            </span>
          </button>
        ))}
      </div>

      {(maxAllDay > 0 || dragged?.allDay || onCreate) && (
        <div className="grid max-h-36 shrink-0 overflow-y-auto border-b" style={{ gridTemplateColumns: cols }}>
          <div className="px-1 py-1.5 text-right text-[0.65rem] text-muted-foreground">all-day</div>
          {days.map((d) => (
            <div
              key={d}
              data-drop-day={d}
              data-drop-kind="day"
              onClick={(e) => e.target === e.currentTarget && onCreate?.(d, null)}
              className={cn("min-h-7 space-y-0.5 border-l p-0.5", onCreate && "cursor-cell", target?.day === d && target.minutes === null && "bg-primary/10")}
            >
              {allDayOn(items, d).map((i) => (
                <Chip
                  key={i.id}
                  item={i}
                  day={d}
                  drag={drag}
                  onSelect={onSelect}
                  showPeople={showPeople}
                  continuesLeft={i.start < d}
                  continuesRight={(i.end ?? i.start) > d}
                />
              ))}
            </div>
          ))}
        </div>
      )}

      <div ref={scroller} className="relative min-h-0 flex-1 overflow-y-auto">
        <div className="grid" style={{ gridTemplateColumns: cols, height: 24 * HOUR_PX }}>
          <div className="relative">
            {Array.from({ length: 24 }, (_, h) => (
              <span key={h} className="absolute right-1.5 -translate-y-1/2 text-[0.65rem] text-muted-foreground tabular-nums" style={{ top: h * HOUR_PX }}>
                {h === 0 ? "" : formatHour(h)}
              </span>
            ))}
          </div>
          {days.map((d) => (
            <div
              key={d}
              data-drop-day={d}
              data-drop-kind="time"
              className={cn("relative border-l", onCreate && "cursor-cell")}
              onClick={(e) => {
                if (e.target !== e.currentTarget || !onCreate) return;
                const minutes = ((e.clientY - e.currentTarget.getBoundingClientRect().top) / HOUR_PX) * 60;
                onCreate(d, snap(minutes - 15, 30));
              }}
            >
              {Array.from({ length: 24 }, (_, h) => (
                <div key={h} className="pointer-events-none absolute inset-x-0 border-t border-border/60" style={{ top: h * HOUR_PX }} />
              ))}
              {placeTimed(timed, d, timeZone).map((p) => (
                <button
                  key={p.item.id}
                  type="button"
                  onClick={() => onSelect(p.item)}
                  onPointerDown={(e) => drag.start(e, p.item, d)}
                  className={cn(
                    "absolute overflow-hidden rounded-md border-l-[3px] px-1.5 py-0.5 text-left text-xs leading-tight shadow-xs hover:brightness-95 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none",
                    LAYER_STYLES[p.item.layer].chip,
                    p.item.editable && "cursor-grab active:cursor-grabbing",
                    drag.dragging?.itemId === p.item.id && "opacity-40",
                  )}
                  style={{
                    top: p.top + 1,
                    height: Math.max(p.height - 2, 18),
                    left: `calc(${(p.col / p.cols) * 100}% + 2px)`,
                    width: `calc(${100 / p.cols}% - 4px)`,
                  }}
                >
                  <span className="block truncate font-medium">{p.item.title}</span>
                  {p.height >= 34 && (
                    <span className="block truncate opacity-75">
                      {formatTime(p.item.start, timeZone)}
                      {p.item.end && ` – ${formatTime(p.item.end, timeZone)}`}
                    </span>
                  )}
                </button>
              ))}
              {target && target.day === d && target.minutes !== null && dragged && (
                <div
                  className={cn("pointer-events-none absolute inset-x-0.5 z-20 rounded-md border-2 border-dashed px-1.5 py-0.5 text-xs font-medium", LAYER_STYLES[dragged.layer].chip)}
                  style={{ top: (target.minutes / 60) * HOUR_PX, height: Math.max((draggedMinutes / 60) * HOUR_PX, 18) }}
                >
                  {formatMinutes(target.minutes)}
                </div>
              )}
              {now && now.day === d && (
                <div className="pointer-events-none absolute inset-x-0 z-10 flex items-center" style={{ top: (now.minutes / 60) * HOUR_PX }}>
                  <span className="-ml-1 size-2 rounded-full bg-red-500" />
                  <span className="h-px flex-1 bg-red-500" />
                </div>
              )}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

/* ---------- Month ---------- */

const MONTH_CHIPS = 3;

function MonthGrid({
  date,
  today,
  timeZone,
  items,
  drag,
  onSelect,
  onOpenDay,
  onCreate,
}: {
  date: string;
  today: string;
  timeZone: string;
  items: CalendarItem[];
  drag: DragApi;
  onSelect: (item: CalendarItem) => void;
  onOpenDay: (day: string) => void;
  onCreate?: (day: string, minutes: number | null) => void;
}) {
  const { from, to } = viewRange("month", date);
  const days = useMemo(() => daysBetween(from, to), [from, to]);
  const month = date.slice(0, 7);
  const target = drag.dragging?.target ?? null;

  const byDay = useMemo(() => {
    const map = new Map<string, CalendarItem[]>();
    for (const d of days) {
      const timedHere = items.filter((i) => !i.allDay && zonedDayAndMinutes(i.start, timeZone).day === d);
      map.set(d, [...allDayOn(items, d), ...timedHere]);
    }
    return map;
  }, [days, items, timeZone]);

  return (
    <div className="overflow-hidden rounded-lg border bg-card">
      <div className="grid grid-cols-7 border-b text-center text-xs text-muted-foreground">
        {WEEKDAYS.map((w) => (
          <span key={w} className="py-1.5">
            {w}
          </span>
        ))}
      </div>
      <div className="grid grid-cols-7">
        {days.map((d, idx) => {
          const list = byDay.get(d) ?? [];
          const extra = list.length - MONTH_CHIPS;
          return (
            <div
              key={d}
              data-drop-day={d}
              data-drop-kind="day"
              onClick={(e) => e.target === e.currentTarget && onCreate?.(d, null)}
              className={cn(
                "min-h-24 space-y-0.5 border-border/70 p-1",
                idx % 7 !== 0 && "border-l",
                idx >= 7 && "border-t",
                d.slice(0, 7) !== month && "bg-muted/30",
                onCreate && "cursor-cell",
                target?.day === d && "bg-primary/10",
              )}
            >
              <button
                type="button"
                onClick={() => onOpenDay(d)}
                className={cn(
                  "inline-flex size-6 items-center justify-center rounded-full text-xs tabular-nums hover:bg-muted",
                  d.slice(0, 7) !== month && "text-muted-foreground",
                  d === today && "bg-primary font-semibold text-primary-foreground hover:bg-primary/90",
                )}
              >
                {Number(d.slice(8))}
              </button>
              {list.slice(0, extra > 0 ? MONTH_CHIPS - 1 : MONTH_CHIPS).map((i) => (
                <Chip key={i.id} item={i} day={d} drag={drag} onSelect={onSelect} time={i.allDay ? null : formatTime(i.start, timeZone)} />
              ))}
              {extra > 0 && (
                <button type="button" onClick={() => onOpenDay(d)} className="block px-1 text-xs text-muted-foreground hover:text-foreground">
                  {extra + 1} more
                </button>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}

/* ---------- Pieces ---------- */

function Chip({
  item,
  day,
  drag,
  onSelect,
  time,
  showPeople,
  continuesLeft,
  continuesRight,
}: {
  item: CalendarItem;
  day: string;
  drag: DragApi;
  onSelect: (item: CalendarItem) => void;
  time?: string | null;
  showPeople?: boolean;
  continuesLeft?: boolean;
  continuesRight?: boolean;
}) {
  const who = showPeople && item.people.length > 0 ? item.people.map((p) => p.name.split(" ")[0]).join(", ") : null;
  return (
    <button
      type="button"
      onClick={() => onSelect(item)}
      onPointerDown={(e) => drag.start(e, item, day)}
      title={item.context ? `${item.title} · ${item.context}` : item.title}
      className={cn(
        "flex w-full items-center gap-1 truncate rounded px-1.5 py-0.5 text-left text-xs hover:brightness-95 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none",
        item.allDay ? cn("border-l-[3px]", LAYER_STYLES[item.layer].chip) : "hover:bg-muted",
        item.layer === "invoices" && item.status === "Overdue" && "border-red-600 bg-red-100 text-red-950 dark:bg-red-950 dark:text-red-100",
        continuesLeft && "rounded-l-none border-l-0 pl-2",
        continuesRight && "rounded-r-none",
        item.done && "line-through opacity-60",
        item.editable && "cursor-grab active:cursor-grabbing",
        drag.dragging?.itemId === item.id && "opacity-40",
      )}
    >
      {!item.allDay && <span className={cn("size-1.5 shrink-0 rounded-full", LAYER_STYLES[item.layer].dot)} aria-hidden />}
      {time && <span className="shrink-0 tabular-nums text-muted-foreground">{time}</span>}
      <span className="truncate">{item.title}</span>
      {who && <span className="ml-auto shrink-0 truncate pl-1 opacity-70">{who}</span>}
    </button>
  );
}

function ItemSheet({
  item,
  timeZone,
  onClose,
  onEdit,
}: {
  item: CalendarItem | null;
  timeZone: string;
  onClose: () => void;
  onEdit: (item: CalendarItem) => void;
}) {
  // Keep the last item while the sheet animates closed.
  const [shown, setShown] = useState<CalendarItem | null>(item);
  if (item && item !== shown) setShown(item);
  const i = item ?? shown;
  const isEvent = i?.layer === "events";
  return (
    <Sheet open={!!item} onOpenChange={(open) => !open && onClose()}>
      <SheetContent side="right">
        {i && (
          <>
            <SheetHeader>
              <p className="flex items-center gap-2 text-xs text-muted-foreground">
                <span className={cn("size-2 rounded-full", LAYER_STYLES[i.layer].dot)} aria-hidden />
                {CALENDAR_LAYER_LABELS[i.layer]}
              </p>
              <SheetTitle className={cn(i.done && "line-through")}>{i.title}</SheetTitle>
              <SheetDescription>{describeWhen(i, timeZone)}</SheetDescription>
            </SheetHeader>
            <dl className="space-y-3 px-4 text-sm">
              {i.context && <Field label="For">{i.context}</Field>}
              {i.status && <Field label="Status">{i.status}</Field>}
              {i.people.length > 0 && <Field label={i.layer === "meetings" ? "Assigned to" : "People"}>{i.people.map((p) => p.name).join(", ")}</Field>}
              {i.location && !i.joinUrl && (
                <Field label="Location">
                  <span className="inline-flex items-center gap-1">
                    <MapPin className="size-3.5" /> {i.location}
                  </span>
                </Field>
              )}
              {i.notes && (
                <Field label="Notes">
                  <span className="whitespace-pre-wrap">{i.notes}</span>
                </Field>
              )}
            </dl>
            <div className="flex flex-wrap gap-2 px-4">
              {i.joinUrl && (
                <Button render={<a href={i.joinUrl} target="_blank" rel="noopener noreferrer" />} nativeButton={false}>
                  <Video /> Join
                </Button>
              )}
              {isEvent ? (
                <Button variant="outline" onClick={() => onEdit(i)}>
                  <Pencil /> Edit
                </Button>
              ) : (
                <Button variant="outline" render={<Link href={i.href} />} nativeButton={false}>
                  {/* A manager can't open invoices (accountant-only): theirs goes to the client. */}
                  <ExternalLink /> {i.layer === "invoices" && i.href.startsWith("/clients/") ? "Open client" : "Open"}
                </Button>
              )}
            </div>
            {i.editable && !isEvent && <p className="px-4 text-xs text-muted-foreground">Drag it on the calendar to change its date.</p>}
          </>
        )}
      </SheetContent>
    </Sheet>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd>{children}</dd>
    </div>
  );
}

/* ---------- Formatting ---------- */

function formatHour(h: number) {
  return `${h % 12 === 0 ? 12 : h % 12} ${h < 12 ? "AM" : "PM"}`;
}

function formatTime(iso: string, timeZone: string) {
  return new Intl.DateTimeFormat("en-US", { timeZone, hour: "numeric", minute: "2-digit" }).format(new Date(iso));
}

function formatDay(day: string) {
  return new Intl.DateTimeFormat("en-US", { timeZone: "UTC", weekday: "long", month: "long", day: "numeric", year: "numeric" }).format(
    new Date(`${day}T00:00:00Z`),
  );
}

function describeWhen(item: CalendarItem, timeZone: string) {
  if (item.allDay) {
    const prefix = item.layer === "work" || item.layer === "deadlines" || item.layer === "tasks" || item.layer === "invoices" ? "Due " : "";
    if (item.end && item.end !== item.start) return `${formatDay(item.start)} → ${formatDay(item.end)}`;
    return `${prefix}${formatDay(item.start)}`;
  }
  const day = zonedDayAndMinutes(item.start, timeZone).day;
  return `${formatDay(day)} · ${formatTime(item.start, timeZone)}${item.end ? ` – ${formatTime(item.end, timeZone)}` : ""}`;
}


function formatMinutes(minutes: number) {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return `${h % 12 === 0 ? 12 : h % 12}:${String(m).padStart(2, "0")} ${h < 12 ? "AM" : "PM"}`;
}
