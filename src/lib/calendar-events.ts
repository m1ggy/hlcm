import { z } from "zod";
import { db } from "@/lib/db";
import { UserFacingError } from "@/lib/user-facing-error";
import { zonedInputToISOString } from "@/lib/time-entries";
import { addDays, isDay } from "@/lib/calendar-dates";
import type { CalendarActor } from "@/lib/calendar";

// People's own events (docs/calendar-plan.md, Phase 2): private to their
// owner, so every read and write is scoped to ownerId. No Next imports here
// (tested directly); src/lib/actions/calendar.ts wraps these.

const DAY_MS = 24 * 60 * 60 * 1000;
const time = z.string().regex(/^\d{2}:\d{2}$/, "Pick a time");
const day = z.string().refine((v) => isDay(v), "Pick a date");

const eventSchema = z
  .object({
    title: z.string().trim().min(1, "Give the event a title").max(200),
    notes: z.string().trim().max(5000).optional().nullable(),
    location: z.string().trim().max(500).optional().nullable(),
    allDay: z.boolean(),
    startDay: day,
    endDay: day,
    // Wall-clock times in the actor's timezone; ignored for all-day events.
    startTime: time.optional(),
    endTime: time.optional(),
  })
  .superRefine((v, ctx) => {
    if (!v.allDay && (!v.startTime || !v.endTime)) ctx.addIssue({ code: "custom", message: "Pick a start and end time", path: ["startTime"] });
  });

export type EventInput = z.input<typeof eventSchema>;

function toRange(input: z.output<typeof eventSchema>, timeZone: string) {
  if (input.allDay) {
    if (input.endDay < input.startDay) throw new UserFacingError("The event ends before it starts");
    return { startAt: new Date(`${input.startDay}T00:00:00.000Z`), endAt: new Date(`${input.endDay}T00:00:00.000Z`) };
  }
  const startAt = new Date(zonedInputToISOString(`${input.startDay}T${input.startTime}`, timeZone));
  const endAt = new Date(zonedInputToISOString(`${input.endDay}T${input.endTime}`, timeZone));
  if (endAt <= startAt) throw new UserFacingError("The event ends before it starts");
  return { startAt, endAt };
}

function parse(input: EventInput) {
  const result = eventSchema.safeParse(input);
  if (!result.success) throw new UserFacingError(result.error.issues[0]?.message ?? "Check the event's details");
  return result.data;
}

const blank = (v: string | null | undefined) => (v ? v : null);

export async function createEvent(actor: CalendarActor, input: EventInput) {
  const data = parse(input);
  return db.calendarEvent.create({
    data: { ownerId: actor.userId, title: data.title, notes: blank(data.notes), location: blank(data.location), allDay: data.allDay, ...toRange(data, actor.timeZone) },
  });
}

async function ownEvent(actor: CalendarActor, id: string) {
  const event = await db.calendarEvent.findFirst({ where: { id, ownerId: actor.userId } });
  if (!event) throw new UserFacingError("That event is gone — it may have just been deleted");
  return event;
}

export async function updateEvent(actor: CalendarActor, id: string, input: EventInput) {
  await ownEvent(actor, id);
  const data = parse(input);
  return db.calendarEvent.update({
    where: { id },
    data: { title: data.title, notes: blank(data.notes), location: blank(data.location), allDay: data.allDay, ...toRange(data, actor.timeZone) },
  });
}

export async function deleteEvent(actor: CalendarActor, id: string) {
  await ownEvent(actor, id);
  await db.calendarEvent.delete({ where: { id } });
}

/**
 * Drag and drop. An all-day event shifts by the days between `fromDay` (where
 * it was picked up) and `toDay`. A timed event starts on `toDay` at
 * `toMinutes` past midnight (actor's timezone), or keeps its time of day when
 * dropped on a day (month view, all-day row). Both keep their length.
 */
export async function moveEvent(actor: CalendarActor, id: string, fromDay: string, toDay: string, toMinutes: number | null) {
  if (!isDay(toDay) || !isDay(fromDay)) throw new UserFacingError("Pick a date");
  const event = await ownEvent(actor, id);
  const length = event.endAt.getTime() - event.startAt.getTime();
  if (event.allDay) {
    const startAt = new Date(event.startAt.getTime() + dayDiff(fromDay, toDay) * DAY_MS);
    return db.calendarEvent.update({ where: { id }, data: { startAt, endAt: new Date(startAt.getTime() + length) } });
  }
  const minutes = toMinutes ?? minutesInZone(event.startAt, actor.timeZone);
  const clamped = Math.max(0, Math.min(24 * 60 - 15, Math.round(minutes / 15) * 15));
  const hh = String(Math.floor(clamped / 60)).padStart(2, "0");
  const mm = String(clamped % 60).padStart(2, "0");
  const startAt = new Date(zonedInputToISOString(`${toDay}T${hh}:${mm}`, actor.timeZone));
  return db.calendarEvent.update({ where: { id }, data: { startAt, endAt: new Date(startAt.getTime() + length) } });
}

function minutesInZone(d: Date, timeZone: string) {
  const parts = new Intl.DateTimeFormat("en-US", { timeZone, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(d);
  const get = (t: string) => Number(parts.find((p) => p.type === t)?.value ?? 0);
  return get("hour") * 60 + get("minute");
}

/** Own events overlapping [from, to] (inclusive days in the actor's timezone, as instants). */
export async function eventsInRange(actor: CalendarActor, fromInstant: Date, toInstant: Date, fromDay: string, toDay: string) {
  return db.calendarEvent.findMany({
    where: {
      ownerId: actor.userId,
      OR: [
        { allDay: false, startAt: { lte: toInstant }, endAt: { gte: fromInstant } },
        { allDay: true, startAt: { lte: new Date(`${toDay}T00:00:00.000Z`) }, endAt: { gte: new Date(`${fromDay}T00:00:00.000Z`) } },
      ],
    },
    orderBy: { startAt: "asc" },
    take: 1000,
  });
}

/** Shift a work task's dates by whole days (start and due move together). */
export function shiftDays(d: Date | null, days: number) {
  return d ? addDays(d.toISOString().slice(0, 10), days) : null;
}

export function dayDiff(from: string, to: string) {
  return Math.round((new Date(`${to}T00:00:00Z`).getTime() - new Date(`${from}T00:00:00Z`).getTime()) / DAY_MS);
}
