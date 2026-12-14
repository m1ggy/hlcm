import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

// The calendar (docs/calendar-plan.md, Phase 1): what each person sees, from
// which layer, on which day.

// Not importOriginal — the real module pulls in next-auth, which doesn't load outside Next.
vi.mock("@/lib/rbac", () => {
  const isSuperuser = (role: string) => role === "OWNER" || role === "DEVELOPER";
  const isAdmin = (role: string) => role === "ADMIN" || role === "ACCOUNTANT" || isSuperuser(role);
  return {
    isSuperuser,
    isAdmin,
    isManagement: (role: string) => isAdmin(role) || role === "MANAGER",
    canAccessInvoices: (role: string) => role === "ACCOUNTANT" || isSuperuser(role),
    applicationVisibilityFilter: (s: { user: { id: string; role: string } }) =>
      isAdmin(s.user.role) || s.user.role === "MANAGER"
        ? {}
        : { OR: [{ assignedUserId: s.user.id }, { accessGrants: { some: { userId: s.user.id } } }] },
  };
});

import { systemPrisma as prisma } from "@/lib/prisma";
import { runAsTenant, tenantDb } from "@/lib/db";
import { forgetOrg } from "@/lib/tenant";
import { calendarItems, layersFor, resolvePerson, selectUpNext, type CalendarActor, type CalendarItem } from "@/lib/calendar";
import { addMonths, viewRange, zonedDayAndMinutes } from "@/lib/calendar-dates";
import { createEvent, deleteEvent, moveEvent, updateEvent } from "@/lib/calendar-events";

const ORG = { id: "org_calendar", slug: "calendar-co", name: "Calendar Co" };
const TASKS_ORG = { id: "org_calendar_tasks", slug: "calendar-tasks", name: "Calendar Tasks Co" };
const inOrg = <T,>(fn: () => Promise<T>) => runAsTenant(ORG, fn);
const TZ = "America/Chicago";

let va: CalendarActor;
let other: CalendarActor;
let manager: CalendarActor;
let accountant: CalendarActor;
let caregiverId = "";

beforeAll(async () => {
  await prisma.organization.deleteMany({ where: { id: { in: [ORG.id, TASKS_ORG.id] } } });
  await prisma.organization.create({ data: { ...ORG, timezone: TZ } });
  await prisma.organization.create({ data: { ...TASKS_ORG, kind: "TASKS" } });
  forgetOrg(ORG.slug);
  forgetOrg(TASKS_ORG.slug);
  const t = tenantDb(ORG.id);
  const mk = (name: string, role: "STAFF" | "MANAGER" | "ACCOUNTANT") =>
    t.user.create({ data: { name, email: `${name.toLowerCase().replace(" ", ".")}@calendar.test`, passwordHash: "x", role } });
  const [v, o, m, a] = await Promise.all([mk("Val VA", "STAFF"), mk("Oz Other", "STAFF"), mk("Mo Manager", "MANAGER"), mk("Al Accountant", "ACCOUNTANT")]);
  const actor = (id: string, role: string): CalendarActor => ({ userId: id, role, timeZone: TZ, orgKind: "FULL", isAssigned: false });
  va = actor(v.id, "STAFF");
  other = actor(o.id, "STAFF");
  manager = actor(m.id, "MANAGER");
  accountant = actor(a.id, "ACCOUNTANT");

  const client = await t.client.create({ data: { name: "Sunrise Home", createdById: m.id } });

  // Licensing tasks: one each, due Dec 3; one archived; one outside the week.
  const task = async (label: string, due: string, userId: string, extra: object = {}) => {
    const row = await t.task.create({ data: { label, dueDate: new Date(due), createdById: m.id, ...extra } });
    await t.taskAssignee.create({ data: { taskId: row.id, userId } });
  };
  await task("Renew IDPH", "2026-12-03", v.id);
  await task("Other's task", "2026-12-03", o.id);
  await task("Archived task", "2026-12-03", v.id, { archived: true });
  await task("Next month", "2027-01-15", v.id);

  // Project task spanning Nov 28 → Dec 2.
  const project = await t.workProject.create({ data: { name: "Website", createdById: m.id } });
  const wt = await t.workTask.create({
    data: { projectId: project.id, title: "Draft copy", startDate: new Date("2026-11-28"), dueDate: new Date("2026-12-02"), createdById: m.id },
  });
  await t.workTaskAssignee.create({ data: { taskId: wt.id, userId: v.id } });

  // Meetings: Val's at 9am Chicago on Dec 4 (15:00Z); an unassigned one.
  const lead = (name: string, start: string, assignedToId: string | null) =>
    t.lead.create({
      data: {
        inviteeName: name,
        inviteeEmail: `${name.toLowerCase()}@x.test`,
        meetingStartAt: new Date(start),
        meetingEndAt: new Date(new Date(start).getTime() + 30 * 60 * 1000),
        meetingJoinUrl: "https://zoom.example/j/1",
        calendlyEventUri: `ev-${name}`,
        calendlyInviteeUri: `inv-${name}`,
        answers: [],
        assignedToId,
      },
    });
  await lead("Pat", "2026-12-04T15:00:00Z", v.id);
  await lead("Unassigned", "2026-12-04T16:00:00Z", null);
  // 11:30pm Chicago on Dec 5 is Dec 6 in UTC: still Dec 5 on the calendar.
  await lead("Late", "2026-12-06T05:30:00Z", v.id);

  // Deadlines: Val's application, Oz's application.
  await t.application.create({
    data: { name: "CILA license", clientId: client.id, assignedUserId: v.id, createdById: m.id, deficiencyResponseDueDate: new Date("2026-12-01") },
  });
  await t.application.create({
    data: { name: "Oz's case", clientId: client.id, assignedUserId: o.id, createdById: m.id, deficiencyResponseDueDate: new Date("2026-12-01") },
  });

  // Visits: a caregiver in New York, Thursdays 9–11am their time, and
  // Fridays 10pm–2am (overnight).
  const gabe = await t.user.create({ data: { name: "Gabe Caregiver", email: "gabe@calendar.test", passwordHash: "x", role: "CAREGIVER", timezone: "America/New_York" } });
  caregiverId = gabe.id;
  const recipient = await t.careRecipient.create({ data: { name: "Mrs. Lee", clientId: client.id, createdById: m.id } });
  await t.visitShift.create({ data: { careRecipientId: recipient.id, caregiverId: gabe.id, weekday: 4, startMinute: 9 * 60, endMinute: 11 * 60, createdById: m.id } });
  await t.visitShift.create({ data: { careRecipientId: recipient.id, caregiverId: gabe.id, weekday: 5, startMinute: 22 * 60, endMinute: 2 * 60, createdById: m.id } });

  // An unpaid invoice due Dec 5, and a paid one.
  await t.invoice.create({ data: { clientId: client.id, status: "SENT", total: 1200, amountPaid: 200, dueDate: new Date("2026-12-05"), createdById: a.id } });
  await t.invoice.create({ data: { clientId: client.id, status: "PAID", dueDate: new Date("2026-12-05"), createdById: a.id } });
});

afterAll(async () => {
  await prisma.$disconnect();
});

const WEEK = viewRange("week", "2026-12-02"); // Sun Nov 29 – Sat Dec 5
const titles = (items: { title: string }[]) => items.map((i) => i.title).sort();

describe("calendar dates", () => {
  it("weeks run Sunday to Saturday; months cover whole weeks", () => {
    expect(WEEK).toEqual({ from: "2026-11-29", to: "2026-12-05" });
    expect(viewRange("month", "2026-12-15")).toEqual({ from: "2026-11-29", to: "2027-01-02" });
    expect(addMonths("2027-01-31", 1)).toBe("2027-02-28");
  });

  it("reads an instant on the viewer's wall clock", () => {
    expect(zonedDayAndMinutes("2026-12-06T05:30:00Z", TZ)).toEqual({ day: "2026-12-05", minutes: 23 * 60 + 30 });
  });
});

describe("layers", () => {
  it("depend on the workspace and role", () => {
    expect(layersFor(va)).toEqual(["events", "tasks", "work", "meetings", "deadlines"]);
    expect(layersFor(manager)).toEqual(["events", "tasks", "work", "meetings", "deadlines", "visits", "invoices"]);
    expect(layersFor({ ...manager, orgKind: "TASKS", isAssigned: true })).toEqual(["events", "work"]);
    expect(layersFor({ ...manager, orgKind: "TASKS", isAssigned: true, careEnabled: true })).toEqual(["events", "work", "visits"]);
    expect(layersFor(accountant)).toContain("invoices");
    expect(layersFor({ ...va, role: "CAREGIVER" })).toEqual([]);
    expect(layersFor({ ...va, orgKind: "TASKS", isAssigned: true })).toEqual(["events", "work"]);
    expect(layersFor({ ...va, orgKind: "TASKS", role: "CLIENT" })).toEqual([]);
  });
});

describe("person filter", () => {
  it("only management can look at someone else's calendar", () => {
    expect(resolvePerson(va, "everyone")).toBe("me");
    expect(resolvePerson(va, other.userId)).toBe("me");
    expect(resolvePerson(manager, "everyone")).toBe("everyone");
    expect(resolvePerson(manager, va.userId)).toBe(va.userId);
  });
});

describe("calendarItems", () => {
  it("shows my own week: my tasks, my meetings, my deadlines", async () => {
    const items = await inOrg(() => calendarItems(va, { ...WEEK, layers: ["tasks", "work", "meetings", "deadlines"] }));
    expect(titles(items)).toEqual(
      ["Deficiency response due: CILA license", "Draft copy", "Meeting: Late", "Meeting: Pat", "Renew IDPH"].sort(),
    );
    const meeting = items.find((i) => i.title === "Meeting: Pat")!;
    expect(meeting).toMatchObject({ allDay: false, joinUrl: "https://zoom.example/j/1", href: expect.stringContaining("/leads?open=") });
    const span = items.find((i) => i.title === "Draft copy")!;
    expect(span).toMatchObject({ allDay: true, start: "2026-11-28", end: "2026-12-02" });
  });

  it("a staff member asking for everyone still gets only their own", async () => {
    const items = await inOrg(() => calendarItems(other, { ...WEEK, person: "everyone", layers: ["tasks", "deadlines"] }));
    expect(titles(items)).toEqual(["Deficiency response due: Oz's case", "Other's task"].sort());
  });

  it("a manager sees a teammate's calendar, or everyone's", async () => {
    const vals = await inOrg(() => calendarItems(manager, { ...WEEK, person: va.userId }));
    const notEvents = ["tasks", "work", "meetings", "deadlines", "visits"] as const;
    expect(titles(vals)).toEqual(titles(await inOrg(() => calendarItems(va, { ...WEEK, layers: [...notEvents] }))));

    const all = await inOrg(() => calendarItems(manager, { ...WEEK, person: "everyone" }));
    expect(titles(all)).toEqual(
      expect.arrayContaining(["Other's task", "Meeting: Unassigned", "Deficiency response due: Oz's case", "Renew IDPH"]),
    );
    expect(titles(all)).not.toContain("Archived task");
  });

  it("invoices: unpaid only, for invoice roles, never on a teammate's calendar", async () => {
    const mine = await inOrg(() => calendarItems(accountant, { ...WEEK, layers: ["invoices"] }));
    expect(mine).toHaveLength(1);
    // Past its due date (today is after Dec 5, 2026): marked overdue, with what's still owed.
    expect(mine[0]).toMatchObject({ start: "2026-12-05", status: "Overdue" });
    expect(mine[0].title).toMatch(/^Overdue: \$1,000\.00 · /);
    const theirs = await inOrg(() => calendarItems(accountant, { ...WEEK, person: va.userId, layers: ["invoices"] }));
    expect(theirs).toEqual([]);
    const staff = await inOrg(() => calendarItems(va, { ...WEEK, layers: ["invoices"] }));
    expect(staff).toEqual([]);
    expect(mine[0].href).toMatch(/^\/invoices\//);
    // A manager sees them too, but opens the client: invoices stay accountant-only.
    const managers = await inOrg(() => calendarItems(manager, { ...WEEK, layers: ["invoices"] }));
    expect(managers).toHaveLength(1);
    expect(managers[0].href).toMatch(/^\/clients\//);
  });

  it("a single day finds a project task spanning it", async () => {
    const day = await inOrg(() => calendarItems(va, { from: "2026-11-30", to: "2026-11-30", layers: ["work"] }));
    expect(titles(day)).toEqual(["Draft copy"]);
  });
});

describe("own events (Phase 2)", () => {
  it("are private, timed in the owner's timezone, and move with their length kept", async () => {
    const created = await inOrg(() =>
      createEvent(va, { title: "Call reviewer", allDay: false, startDay: "2026-12-03", endDay: "2026-12-03", startTime: "09:00", endTime: "10:30", location: "https://meet.example/x" }),
    );
    // 9am Chicago = 15:00 UTC.
    expect(created.startAt.toISOString()).toBe("2026-12-03T15:00:00.000Z");

    const mine = await inOrg(() => calendarItems(va, { ...WEEK, layers: ["events"] }));
    expect(mine).toMatchObject([{ title: "Call reviewer", allDay: false, editable: true, joinUrl: "https://meet.example/x" }]);
    // Not on a manager's view of Val's calendar, nor on everyone's.
    expect(await inOrg(() => calendarItems(manager, { ...WEEK, person: va.userId, layers: ["events"] }))).toEqual([]);
    expect(await inOrg(() => calendarItems(manager, { ...WEEK, person: "everyone", layers: ["events"] }))).toEqual([]);
    // Nobody else can change it.
    await expect(inOrg(() => updateEvent(manager, created.id, { title: "x", allDay: true, startDay: "2026-12-03", endDay: "2026-12-03" }))).rejects.toThrow();
    await expect(inOrg(() => deleteEvent(other, created.id))).rejects.toThrow();

    // Dragged to Friday 2:15pm.
    const moved = await inOrg(() => moveEvent(va, created.id, "2026-12-03", "2026-12-04", 14 * 60 + 15));
    expect(zonedDayAndMinutes(moved.startAt.toISOString(), TZ)).toEqual({ day: "2026-12-04", minutes: 14 * 60 + 15 });
    expect(moved.endAt.getTime() - moved.startAt.getTime()).toBe(90 * 60 * 1000);
    // Dropped on a day in month view: keeps its time.
    const again = await inOrg(() => moveEvent(va, created.id, "2026-12-04", "2026-12-01", null));
    expect(zonedDayAndMinutes(again.startAt.toISOString(), TZ)).toEqual({ day: "2026-12-01", minutes: 14 * 60 + 15 });

    await inOrg(() => deleteEvent(va, created.id));
    expect(await inOrg(() => calendarItems(va, { ...WEEK, layers: ["events"] }))).toEqual([]);
  });

  it("all-day events span days and shift by the days they were dragged", async () => {
    const trip = await inOrg(() => createEvent(va, { title: "Conference", allDay: true, startDay: "2026-11-30", endDay: "2026-12-01" }));
    const before = await inOrg(() => calendarItems(va, { from: "2026-12-01", to: "2026-12-01", layers: ["events"] }));
    expect(before).toMatchObject([{ allDay: true, start: "2026-11-30", end: "2026-12-01" }]);
    // Grabbed on its second day, dropped two days later.
    await inOrg(() => moveEvent(va, trip.id, "2026-12-01", "2026-12-03", null));
    const after = await inOrg(() => calendarItems(va, { ...WEEK, layers: ["events"] }));
    expect(after).toMatchObject([{ start: "2026-12-02", end: "2026-12-03" }]);
  });

  it("rejects an event that ends before it starts, or has no title", async () => {
    await expect(inOrg(() => createEvent(va, { title: "Oops", allDay: false, startDay: "2026-12-03", endDay: "2026-12-03", startTime: "10:00", endTime: "09:00" }))).rejects.toThrow(/ends before/);
    await expect(inOrg(() => createEvent(va, { title: "  ", allDay: true, startDay: "2026-12-03", endDay: "2026-12-03" }))).rejects.toThrow(/title/);
  });
});

describe("caregiver visits (Phase 3)", () => {
  it("weekly shifts land on each matching day, in the caregiver's timezone", async () => {
    const visits = await inOrg(() => calendarItems(manager, { ...WEEK, person: caregiverId, layers: ["visits"] }));
    expect(visits).toHaveLength(2);
    const [thu, fri] = visits;
    // 9am New York = 8am Chicago.
    expect(zonedDayAndMinutes(thu.start, TZ)).toEqual({ day: "2026-12-03", minutes: 8 * 60 });
    expect(thu).toMatchObject({ title: "Visit: Mrs. Lee", context: "Gabe Caregiver", editable: false });
    // Overnight: Friday 9pm → Saturday 1am Chicago.
    expect(zonedDayAndMinutes(fri.start, TZ)).toEqual({ day: "2026-12-04", minutes: 21 * 60 });
    expect(zonedDayAndMinutes(fri.end!, TZ)).toEqual({ day: "2026-12-05", minutes: 60 });
  });

  it("are on everyone's view, not on a staff member's", async () => {
    const all = await inOrg(() => calendarItems(manager, { ...WEEK, person: "everyone", layers: ["visits"] }));
    expect(all).toHaveLength(2);
    expect(await inOrg(() => calendarItems(va, { ...WEEK, person: "everyone", layers: ["visits"] }))).toEqual([]);
  });

  it("a month spans every matching week", async () => {
    const month = viewRange("month", "2026-12-15");
    const visits = await inOrg(() => calendarItems(manager, { ...month, person: caregiverId, layers: ["visits"] }));
    // Five Thursdays and five Fridays in Nov 29 – Jan 2.
    expect(visits).toHaveLength(10);
  });
});

describe("up next (Phase 3)", () => {
  const item = (id: string, over: Partial<CalendarItem>): CalendarItem => ({
    id, layer: "meetings", title: id, context: null, allDay: false, start: "", end: null, href: "/", joinUrl: null, people: [], status: null, done: false, editable: false, ...over,
  });
  it("keeps what isn't over yet, soonest first, and today's open all-day items", () => {
    const now = new Date("2026-12-02T16:00:00Z");
    const { next, moreTimed, dueToday } = selectUpNext(
      [
        item("later", { start: "2026-12-02T20:00:00Z", end: "2026-12-02T20:30:00Z" }),
        item("over", { start: "2026-12-02T14:00:00Z", end: "2026-12-02T15:00:00Z" }),
        item("now", { start: "2026-12-02T15:45:00Z", end: "2026-12-02T16:15:00Z" }),
        item("soon", { start: "2026-12-02T17:00:00Z", end: "2026-12-02T17:30:00Z" }),
        item("last", { start: "2026-12-02T22:00:00Z", end: "2026-12-02T22:30:00Z" }),
        item("due", { layer: "tasks", allDay: true, start: "2026-12-02" }),
        item("done", { layer: "tasks", allDay: true, start: "2026-12-02", done: true }),
        item("span", { layer: "work", allDay: true, start: "2026-11-30", end: "2026-12-04" }),
      ],
      now,
      "2026-12-02",
    );
    expect(next.map((i) => i.id)).toEqual(["now", "soon", "later"]);
    expect(moreTimed).toBe(1);
    expect(dueToday.map((i) => i.id)).toEqual(["due", "span"]);
  });
});
