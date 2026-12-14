import { db } from "@/lib/db";
import { applicationVisibilityFilter, canAccessInvoices, isManagement } from "@/lib/rbac";
import { dayRangeToInstants, effectiveTimezone, toDateInputValue, zonedInputToISOString } from "@/lib/time-entries";
import { displayInvoiceNumber, invoiceInstallments } from "@/lib/invoice-format";
import { formatMoney } from "@/lib/money";
import { taskWhere, workScope } from "@/lib/work";
import { addDays, daysBetween, weekday } from "@/lib/calendar-dates";
import { hasCare } from "@/lib/workspace-kind";
import { eventsInRange } from "@/lib/calendar-events";
import type { CalendarItem, CalendarLayer } from "@/lib/calendar-shared";

export { CALENDAR_LAYERS, CALENDAR_LAYER_LABELS, type CalendarItem, type CalendarLayer } from "@/lib/calendar-shared";

// The calendar (docs/calendar-plan.md, Phase 1): everything the CRM already
// knows has a date, drawn as one shape per item. Read-only. Every layer
// applies the same access rules as its own page, plus the person filter:
// "me" by default, a teammate or everyone for management only.
//
// No Next imports here (tested directly); the page builds the actor.

export type CalendarActor = {
  userId: string;
  role: string;
  timeZone: string;
  orgKind: "FULL" | "TASKS";
  /** A linked account (a managing company's person) — decides the project-task scope. */
  isAssigned: boolean;
  /** A tasks-only workspace with clients and caregivers turned on (full workspaces always have them). */
  careEnabled?: boolean;
};

/** "me", "everyone", or a user id. */
export type CalendarPerson = string;

const CRM_ROLES = ["DEVELOPER", "OWNER", "ADMIN", "ACCOUNTANT", "MANAGER", "STAFF"];

/** Which layers this person can see in this workspace — the rest are hidden, not just off. */
export function layersFor(actor: CalendarActor): CalendarLayer[] {
  if (actor.role === "CAREGIVER" || actor.role === "CLIENT") return [];
  const scope = workScope({ userId: actor.userId, role: actor.role, isAssigned: actor.isAssigned, orgKind: actor.orgKind });
  const work = scope.side === "team";
  // Visits are the care office's: scheduled shifts are about other people,
  // so only those who may look at other people's calendars get the layer.
  const visits = hasCare({ kind: actor.orgKind, careEnabled: actor.careEnabled }) && canViewOthers(actor.role);
  if (actor.orgKind === "TASKS") {
    const layers: CalendarLayer[] = [];
    if (work) layers.push("work");
    if (visits) layers.push("visits");
    return layers.length ? ["events", ...layers] : [];
  }
  if (!CRM_ROLES.includes(actor.role)) return [];
  const layers: CalendarLayer[] = ["events", "tasks"];
  if (work) layers.push("work");
  layers.push("meetings", "deadlines");
  if (visits) layers.push("visits");
  // Managers see when invoices fall due too, but only invoice roles open them.
  if (canAccessInvoices(actor.role) || isManagement(actor.role)) layers.push("invoices");
  return layers;
}

/** Only management may look at someone else's calendar, or everyone's (decided 2026-12-02). */
export function canViewOthers(role: string) {
  return isManagement(role);
}

/** The person filter the actor is allowed: anything not permitted falls back to "me". */
export function resolvePerson(actor: CalendarActor, person: string | null | undefined): CalendarPerson {
  if (!person || person === "me" || person === actor.userId) return "me";
  return canViewOthers(actor.role) ? person : "me";
}

const dayOf = (d: Date) => d.toISOString().slice(0, 10);
const utcDay = (day: string) => new Date(`${day}T00:00:00.000Z`);

const TASK_STATUS: Record<string, string> = {
  NOT_STARTED: "Not started",
  IN_PROGRESS: "In progress",
  BLOCKED: "Blocked",
  COMPLETED: "Completed",
  NA: "N/A",
  CLOSED: "Closed",
};
const WORK_STATUS: Record<string, string> = {
  TODO: "To do",
  IN_PROGRESS: "In progress",
  IN_REVIEW: "In review",
  BLOCKED: "Blocked",
  DONE: "Done",
  CANCELLED: "Cancelled",
};
const LEAD_STAGE: Record<string, string> = {
  BOOKED: "Booked",
  HELD: "Held",
  NO_SHOW: "No-show",
  MISSED: "Missed",
  FOLLOW_UP_SENT: "Follow-up sent",
  REBOOKED: "Rebooked",
  CONVERTED: "Converted",
  LOST: "Lost",
};

const userName = { select: { id: true, name: true } } as const;

/**
 * Everything on the calendar from `from` to `to` (inclusive "YYYY-MM-DD"
 * days in the actor's timezone). All-day dates are stored as UTC midnight
 * (date inputs) and compared as calendar days; meetings are real instants.
 */
export async function calendarItems(
  actor: CalendarActor,
  opts: { from: string; to: string; person?: CalendarPerson; layers?: CalendarLayer[] },
): Promise<CalendarItem[]> {
  const person = resolvePerson(actor, opts.person);
  const who = person === "me" ? actor.userId : person === "everyone" ? null : person;
  const allowed = layersFor(actor);
  const layers = (opts.layers ?? allowed).filter((l) => allowed.includes(l));
  const dayFrom = utcDay(opts.from);
  const dayTo = utcDay(addDays(opts.to, 1)); // exclusive
  const instants = dayRangeToInstants(opts.from, opts.to, actor.timeZone);

  const parts = await Promise.all(
    layers.map((layer) => {
      switch (layer) {
        case "events":
          // Private: only ever on their owner's own calendar.
          return person === "me" ? ownEvents(actor, instants.from, instants.to, opts.from, opts.to) : Promise.resolve([]);
        case "tasks":
          return licensingTasks(actor, who, dayFrom, dayTo);
        case "work":
          return workTasks(actor, who, opts.from, opts.to);
        case "meetings":
          return meetings(who, instants.from, instants.to);
        case "deadlines":
          return deadlines(actor, who, dayFrom, dayTo);
        case "visits":
          return visitShifts(actor, who, opts.from, opts.to, instants.from, instants.to);
        case "invoices":
          // Invoices belong to the company, not a person: not on a teammate's calendar.
          return who === null || who === actor.userId ? invoices(dayFrom, dayTo, toDateInputValue(new Date(), actor.timeZone), canAccessInvoices(actor.role)) : Promise.resolve([]);
      }
    }),
  );
  return parts.flat().sort((a, b) => (a.start < b.start ? -1 : a.start > b.start ? 1 : a.title.localeCompare(b.title)));
}

async function ownEvents(actor: CalendarActor, from: Date, to: Date, fromDay: string, toDay: string): Promise<CalendarItem[]> {
  const events = await eventsInRange(actor, from, to, fromDay, toDay);
  return events.map((e) => ({
    id: `event:${e.id}`,
    layer: "events",
    title: e.title,
    context: null,
    allDay: e.allDay,
    start: e.allDay ? dayOf(e.startAt) : e.startAt.toISOString(),
    end: e.allDay ? (dayOf(e.endAt) > dayOf(e.startAt) ? dayOf(e.endAt) : null) : e.endAt.toISOString(),
    href: "/calendar",
    joinUrl: e.location && /^https?:\/\//i.test(e.location) ? e.location : null,
    people: [],
    status: null,
    done: false,
    editable: true,
    notes: e.notes,
    location: e.location,
  }));
}

async function licensingTasks(actor: CalendarActor, who: string | null, from: Date, to: Date): Promise<CalendarItem[]> {
  const tasks = await db.task.findMany({
    where: {
      dueDate: { gte: from, lt: to },
      archived: false,
      OR: [{ applicationId: null }, { application: { active: true } }],
      ...(who ? { assignees: { some: { userId: who } } } : {}),
    },
    select: {
      id: true,
      label: true,
      status: true,
      dueDate: true,
      application: { select: { name: true, client: { select: { name: true } } } },
      clientService: { select: { client: { select: { name: true } } } },
      assignees: { select: { user: userName } },
    },
    take: 1000,
  });
  return tasks.map((t) => ({
    id: `task:${t.id}`,
    layer: "tasks",
    title: t.label,
    context: t.application ? `${t.application.client.name} · ${t.application.name}` : (t.clientService?.client.name ?? null),
    allDay: true,
    start: dayOf(t.dueDate!),
    end: null,
    href: `/tasks/${t.id}`,
    joinUrl: null,
    people: t.assignees.map((a) => a.user),
    status: TASK_STATUS[t.status] ?? t.status,
    done: ["COMPLETED", "NA", "CLOSED"].includes(t.status),
    // The task's own rule (assertCanEditTask) has the final say when it's moved.
    editable: isManagement(actor.role) || t.assignees.some((a) => a.user.id === actor.userId),
  }));
}

async function workTasks(actor: CalendarActor, who: string | null, from: string, to: string): Promise<CalendarItem[]> {
  const scope = workScope({ userId: actor.userId, role: actor.role, isAssigned: actor.isAssigned, orgKind: actor.orgKind });
  const fromDay = utcDay(from);
  const toDay = utcDay(to);
  // A task spans startDate..dueDate; either may be missing (then it's one day).
  const tasks = await db.workTask.findMany({
    where: {
      ...taskWhere(scope),
      status: { not: "CANCELLED" },
      project: { status: { not: "ARCHIVED" } },
      // Waiting client requests aren't on anyone's plate yet.
      NOT: { isClientRequest: true, approvedAt: null },
      OR: [
        { startDate: { lte: toDay }, dueDate: { gte: fromDay } },
        { startDate: null, dueDate: { gte: fromDay, lte: toDay } },
        { dueDate: null, startDate: { gte: fromDay, lte: toDay } },
      ],
      ...(who ? { assignees: { some: { userId: who } } } : {}),
    },
    select: {
      id: true,
      title: true,
      status: true,
      startDate: true,
      dueDate: true,
      project: { select: { name: true } },
      assignees: { select: { user: userName } },
    },
    take: 1000,
  });
  return tasks.map((t) => {
    const start = dayOf((t.startDate ?? t.dueDate)!);
    const end = dayOf((t.dueDate ?? t.startDate)!);
    return {
      id: `work:${t.id}`,
      layer: "work",
      title: t.title,
      context: t.project.name,
      allDay: true,
      // A start after the due date (bad data) is drawn on the due date alone.
      start: start <= end ? start : end,
      end: start < end ? end : null,
      href: `/work/tasks/${t.id}`,
      joinUrl: null,
      people: t.assignees.map((a) => a.user),
      status: WORK_STATUS[t.status] ?? t.status,
      done: t.status === "DONE",
      editable: scope.canEditTasks,
    };
  });
}

async function meetings(who: string | null, from: Date, to: Date): Promise<CalendarItem[]> {
  // "Mine" = I'm the lead's assignee (decided 2026-12-02).
  const leads = await db.lead.findMany({
    where: { meetingStartAt: { gte: from, lte: to }, ...(who ? { assignedToId: who } : {}) },
    select: {
      id: true,
      inviteeName: true,
      stage: true,
      meetingStartAt: true,
      meetingEndAt: true,
      meetingJoinUrl: true,
      client: { select: { name: true } },
      assignedTo: userName,
    },
    take: 1000,
  });
  return leads.map((l) => ({
    id: `meeting:${l.id}`,
    layer: "meetings",
    title: `Meeting: ${l.inviteeName}`,
    context: l.client?.name ?? null,
    allDay: false,
    start: l.meetingStartAt.toISOString(),
    end: (l.meetingEndAt ?? new Date(l.meetingStartAt.getTime() + 30 * 60 * 1000)).toISOString(),
    href: `/leads?open=${l.id}`,
    joinUrl: l.meetingJoinUrl,
    people: l.assignedTo ? [l.assignedTo] : [],
    status: LEAD_STAGE[l.stage] ?? l.stage,
    done: false,
    editable: false,
  }));
}

async function deadlines(actor: CalendarActor, who: string | null, from: Date, to: Date): Promise<CalendarItem[]> {
  const mine = who ? { OR: [{ assignedUserId: who }, { assignedManagerId: who }] } : {};
  const visible = applicationVisibilityFilter({ user: { id: actor.userId, role: actor.role } } as Parameters<typeof applicationVisibilityFilter>[0]);
  const [apps, mcoDeficiency, mcoRecred] = await Promise.all([
    db.application.findMany({
      where: { AND: [visible, mine], active: true, deficiencyResponseDueDate: { gte: from, lt: to }, deficiencyResponseSubmittedDate: null },
      select: { id: true, name: true, deficiencyResponseDueDate: true, client: { select: { name: true } }, assignedUser: userName },
      take: 500,
    }),
    db.mcoCredential.findMany({
      where: { ...mine, deficiencyResponseDueDate: { gte: from, lt: to }, deficiencyResponseSubmittedDate: null },
      select: { id: true, mcoName: true, clientId: true, deficiencyResponseDueDate: true, client: { select: { name: true } }, assignedUser: userName },
      take: 500,
    }),
    db.mcoCredential.findMany({
      where: { ...mine, recredentialingDueDate: { gte: from, lt: to } },
      select: { id: true, mcoName: true, clientId: true, recredentialingDueDate: true, client: { select: { name: true } }, assignedUser: userName },
      take: 500,
    }),
  ]);
  const base = { layer: "deadlines" as const, allDay: true, end: null, joinUrl: null, status: null, done: false, editable: false };
  return [
    ...apps.map((a) => ({
      ...base,
      id: `app-deficiency:${a.id}`,
      title: `Deficiency response due: ${a.name}`,
      context: a.client.name,
      start: dayOf(a.deficiencyResponseDueDate!),
      href: `/applications/${a.id}`,
      people: [a.assignedUser],
    })),
    ...mcoDeficiency.map((c) => ({
      ...base,
      id: `mco-deficiency:${c.id}`,
      title: `MCO deficiency response due: ${c.mcoName}`,
      context: c.client.name,
      start: dayOf(c.deficiencyResponseDueDate!),
      href: `/clients/${c.clientId}?tab=licensing`,
      people: c.assignedUser ? [c.assignedUser] : [],
    })),
    ...mcoRecred.map((c) => ({
      ...base,
      id: `mco-recred:${c.id}`,
      title: `Recredentialing due: ${c.mcoName}`,
      context: c.client.name,
      start: dayOf(c.recredentialingDueDate!),
      href: `/clients/${c.clientId}?tab=licensing`,
      people: c.assignedUser ? [c.assignedUser] : [],
    })),
  ];
}

/**
 * Weekly visit shifts, drawn on every matching day. A shift's weekday and
 * minutes are wall-clock in the caregiver's own timezone (VisitShift), so
 * each one becomes real instants there, then lands wherever that falls for
 * the viewer. One day either side is checked so a shift near midnight in
 * another zone isn't missed.
 */
async function visitShifts(actor: CalendarActor, who: string | null, fromDay: string, toDay: string, from: Date, to: Date): Promise<CalendarItem[]> {
  const shifts = await db.visitShift.findMany({
    where: { careRecipient: { active: true }, caregiver: { active: true }, ...(who ? { caregiverId: who } : {}) },
    select: {
      id: true,
      weekday: true,
      startMinute: true,
      endMinute: true,
      caregiver: { select: { id: true, name: true, timezone: true } },
      careRecipient: { select: { id: true, name: true, clientId: true } },
    },
    take: 2000,
  });
  const days = daysBetween(addDays(fromDay, -1), addDays(toDay, 1));
  const at = (day: string, minute: number, tz: string) => {
    const extra = Math.floor(minute / (24 * 60));
    const m = minute % (24 * 60);
    const hh = String(Math.floor(m / 60)).padStart(2, "0");
    const mm = String(m % 60).padStart(2, "0");
    return new Date(zonedInputToISOString(`${addDays(day, extra)}T${hh}:${mm}`, tz));
  };
  const items: CalendarItem[] = [];
  for (const s of shifts) {
    const tz = effectiveTimezone(s.caregiver.timezone);
    // An end at or before the start runs past midnight.
    const endMinute = s.endMinute > s.startMinute ? s.endMinute : s.endMinute + 24 * 60;
    for (const day of days) {
      if (weekday(day) !== s.weekday) continue;
      const start = at(day, s.startMinute, tz);
      const end = at(day, endMinute, tz);
      if (end < from || start > to) continue;
      items.push({
        id: `visit:${s.id}:${day}`,
        layer: "visits",
        title: `Visit: ${s.careRecipient.name}`,
        context: s.caregiver.name,
        allDay: false,
        start: start.toISOString(),
        end: end.toISOString(),
        href: actor.orgKind === "TASKS" ? `/care-recipients?open=${s.careRecipient.id}` : s.careRecipient.clientId ? `/clients/${s.careRecipient.clientId}#care-recipients` : "/care-recipients",
        joinUrl: null,
        people: [{ id: s.caregiver.id, name: s.caregiver.name }],
        status: "Scheduled",
        done: false,
        editable: false,
      });
    }
  }
  return items;
}

async function invoices(from: Date, to: Date, today: string, canOpen: boolean): Promise<CalendarItem[]> {
  // Every open invoice, then one entry per installment in range: a retainer
  // added ahead of time sits on its own date, not the invoice's.
  const rows = await db.invoice.findMany({
    where: { status: { in: ["SENT", "PARTIALLY_PAID", "OVERDUE"] } },
    select: {
      id: true,
      seq: true,
      stripeInvoiceNumber: true,
      invoiceNumber: true,
      status: true,
      total: true,
      amountPaid: true,
      issueDate: true,
      dueDate: true,
      client: { select: { id: true, name: true, businessName: true } },
      lineItems: { select: { id: true, quantity: true, unitPrice: true, lineDate: true }, orderBy: { sortOrder: "asc" } },
      payments: { select: { amount: true, lineItemId: true } },
    },
    take: 1000,
  });
  const fromDay = dayOf(from);
  const toDay = dayOf(to); // exclusive
  return rows.flatMap((i) =>
    invoiceInstallments(i)
      .filter((inst) => inst.day >= fromDay && inst.day < toDay)
      .map((inst) => {
        const overdue = inst.day < today;
        return {
          id: `invoice:${i.id}:${inst.day}`,
          layer: "invoices" as const,
          // "$1,200.00 · Sunrise Home Care": how much is due that day, and by whom.
          title: `${overdue ? "Overdue: " : ""}${formatMoney(inst.amount)} · ${i.client.businessName ?? i.client.name}`,
          context: `Invoice ${displayInvoiceNumber(i)}`,
          allDay: true,
          start: inst.day,
          end: null,
          // Invoices are accountant-only (rbac.ts): a manager opens the client.
          href: canOpen ? `/invoices/${i.id}` : `/clients/${i.client.id}`,
          joinUrl: null,
          people: [],
          status: overdue ? "Overdue" : inst.day > today ? "Upcoming" : i.status === "PARTIALLY_PAID" ? "Partially paid" : "Due",
          done: false,
          editable: false,
        };
      })
  );
}

/** People a manager can pick in the person filter: the team side, plus caregivers when visits are on. */
export async function calendarPeople(actor: CalendarActor) {
  if (!canViewOthers(actor.role)) return [];
  const withCaregivers = layersFor(actor).includes("visits");
  const people = await db.user.findMany({
    where: {
      active: true,
      isSupport: false,
      OR: [
        { role: { notIn: ["CLIENT", "CAREGIVER"] }, ...(actor.orgKind === "TASKS" ? { assignedFromUserId: { not: null } } : {}) },
        ...(withCaregivers ? [{ role: "CAREGIVER" as const, assignedFromUserId: null }] : []),
      ],
    },
    orderBy: { name: "asc" },
    select: { id: true, name: true, role: true },
  });
  return people.map((p) => ({ id: p.id, name: p.role === "CAREGIVER" ? `${p.name} (caregiver)` : p.name }));
}

/**
 * The home page's "Up next" (Phase 3): what's left of my day — timed items
 * not over yet (soonest first) and today's open all-day items. Uses the same
 * calendarItems as the page, so they always agree.
 */
export function selectUpNext(items: CalendarItem[], now: Date, today: string, limit = 3) {
  const nowMs = now.getTime();
  const timed = items
    .filter((i) => !i.allDay && Date.parse(i.end ?? i.start) > nowMs)
    .sort((a, b) => Date.parse(a.start) - Date.parse(b.start));
  const dueToday = items.filter((i) => i.allDay && !i.done && i.start <= today && (i.end ?? i.start) >= today);
  return { next: timed.slice(0, limit), moreTimed: Math.max(0, timed.length - limit), dueToday };
}

export async function upNext(actor: CalendarActor, today: string, now = new Date()) {
  const items = await calendarItems(actor, { from: today, to: today, person: "me" });
  return selectUpNext(items, now, today);
}
