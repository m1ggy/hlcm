import { db, tenantDb } from "@/lib/db";
import { dayRangeToInstants, toDateInputValue } from "@/lib/time-entries";
import { OPEN_WORK_STATUSES } from "@/lib/work";
import { eodRequiredFor } from "@/lib/eod";
import { homeOrgAssignments } from "@/lib/workspace-assignments";

// Team updates (docs/service-checklists-plan.md, Phase 2a): what each person
// in the managing company actually did, read from task activity in its own
// workspace and in every client workspace they work in, next to their
// end-of-day report: completions, updates, files, the clients they touched,
// EOD lines repeated with no progress, their open workload, and a week view
// for performance reviews.
//
// Each workspace is read with its own tenant client, as the person's account
// there (their linked account in a client workspace). Read-only.

// ---- Places and people ----------------------------------------------------

export type Place = { orgId: string; slug: string; name: string; own: boolean };

export type TeamPerson = { id: string; name: string; role: string; required: boolean };

/** Who the dashboard covers: everyone in the workspace who writes end-of-day reports. */
export async function teamPeople(): Promise<TeamPerson[]> {
  const people = await db.user.findMany({
    where: { active: true, isSupport: false, assignedFromUserId: null, role: { notIn: ["CLIENT", "CAREGIVER"] } },
    orderBy: { name: "asc" },
    select: { id: true, name: true, role: true, eodRequired: true },
  });
  return people.map((p) => ({ id: p.id, name: p.name, role: p.role, required: eodRequiredFor(p) }));
}

/** The home workspace and each client workspace, with who is who there (account id → home person). */
async function placesOf(home: { id: string; slug: string; name: string }, people: TeamPerson[]) {
  const ids = new Set(people.map((p) => p.id));
  const places: { place: Place; actorToHome: Map<string, string>; activeHome: Set<string> }[] = [
    { place: { orgId: home.id, slug: home.slug, name: home.name, own: true }, actorToHome: new Map(people.map((p) => [p.id, p.id])), activeHome: ids },
  ];
  const byOrg = new Map<string, (typeof places)[number]>();
  for (const a of await homeOrgAssignments(home.id)) {
    if (!ids.has(a.homeUserId)) continue;
    let entry = byOrg.get(a.org.id);
    if (!entry) {
      entry = { place: { orgId: a.org.id, slug: a.org.slug, name: a.org.name, own: false }, actorToHome: new Map(), activeHome: new Set() };
      byOrg.set(a.org.id, entry);
      places.push(entry);
    }
    entry.actorToHome.set(a.linkedUserId, a.homeUserId);
    if (a.active) entry.activeHome.add(a.homeUserId);
  }
  return places;
}

// ---- Events ---------------------------------------------------------------

export type TeamEventKind = "completed" | "status" | "update" | "file" | "comment" | "created";

export type TeamEvent = {
  at: Date;
  personId: string;
  place: Place;
  kind: TeamEventKind;
  taskId: string;
  taskTitle: string;
  /** Project (Projects & tasks) or the client's name (licensing). */
  projectName: string | null;
  projectId: string | null;
  /** A licensing task, not a Projects & tasks one. */
  licensing: boolean;
  /** A service checklist item (it has a read-only page for the managing company). */
  checklist: boolean;
  from: string | null;
  to: string | null;
  /** Due date of the task (YYYY-MM-DD), for on-time vs late. */
  due: string | null;
};

const KIND: Record<string, TeamEventKind | null> = {
  STATUS_CHANGED: "status",
  REPORTED: "update",
  FILE_ADDED: "file",
  COMMENTED: "comment",
  CREATED: "created",
  REQUESTED: null,
  ASSIGNED: null,
  UNASSIGNED: null,
  DUE_CHANGED: null,
  DECLINED: null,
  APPROVED: null,
  NUDGED: null,
};

async function collectEvents(home: { id: string; slug: string; name: string }, people: TeamPerson[], from: Date, to: Date, onlyOrgId?: string | null) {
  const places = (await placesOf(home, people)).filter((p) => !onlyOrgId || p.place.orgId === onlyOrgId);
  const events: TeamEvent[] = [];
  for (const { place, actorToHome } of places) {
    const t = tenantDb(place.orgId);
    const actorIds = [...actorToHome.keys()];
    if (actorIds.length === 0) continue;
    const acts = await t.workTaskActivity.findMany({
      where: { actorId: { in: actorIds }, occurredAt: { gte: from, lte: to }, kind: { in: ["STATUS_CHANGED", "REPORTED", "FILE_ADDED", "COMMENTED", "CREATED"] } },
      orderBy: { occurredAt: "asc" },
      select: {
        occurredAt: true,
        actorId: true,
        kind: true,
        from: true,
        to: true,
        task: { select: { id: true, title: true, dueDate: true } },
        project: { select: { id: true, name: true, checklistName: true } },
      },
    });
    for (const a of acts) {
      let kind = KIND[a.kind];
      if (!kind) continue;
      if (kind === "status" && a.to === "DONE") kind = "completed";
      events.push({
        at: a.occurredAt,
        personId: actorToHome.get(a.actorId)!,
        place,
        kind,
        taskId: a.task.id,
        taskTitle: a.task.title,
        projectName: a.project.name,
        projectId: a.project.id,
        licensing: false,
        checklist: Boolean(a.project.checklistName),
        from: a.from,
        to: kind === "update" ? (a.to ?? "").slice(0, 500) : a.to,
        due: a.task.dueDate ? a.task.dueDate.toISOString().slice(0, 10) : null,
      });
    }
    if (!place.own) continue;
    // Licensing tasks in the home workspace: status changes are in the audit log.
    const changes = await t.auditLog.findMany({
      where: { entityType: "Task", field: "status", actorId: { in: actorIds }, createdAt: { gte: from, lte: to } },
      orderBy: { createdAt: "asc" },
      select: { createdAt: true, actorId: true, entityId: true, oldValue: true, newValue: true },
    });
    if (changes.length === 0) continue;
    const tasks = new Map(
      (
        await t.task.findMany({
          where: { id: { in: [...new Set(changes.map((c) => c.entityId))] } },
          select: { id: true, label: true, dueDate: true, application: { select: { client: { select: { name: true } } } } },
        })
      ).map((x) => [x.id, x])
    );
    for (const c of changes) {
      const task = tasks.get(c.entityId);
      if (!task) continue;
      events.push({
        at: c.createdAt,
        personId: c.actorId,
        place,
        kind: c.newValue === "COMPLETED" ? "completed" : "status",
        taskId: task.id,
        taskTitle: task.label,
        projectName: task.application?.client?.name ?? null,
        projectId: null,
        licensing: true,
        checklist: false,
        from: c.oldValue,
        to: c.newValue,
        due: task.dueDate ? task.dueDate.toISOString().slice(0, 10) : null,
      });
    }
  }
  events.sort((a, b) => a.at.getTime() - b.at.getTime());
  return { events, places };
}

// ---- Workload -------------------------------------------------------------

export type OpenTask = {
  taskId: string;
  title: string;
  place: Place;
  projectName: string | null;
  projectId: string | null;
  licensing: boolean;
  checklist: boolean;
  status: string;
  due: string | null;
};

export type Workload = { open: number; overdue: number; dueThisWeek: number };

const OPEN_LICENSING = ["NOT_STARTED", "IN_PROGRESS", "BLOCKED"] as const;

/** Each person's open tasks right now, in every workspace (assigned to them). */
async function openTasks(places: Awaited<ReturnType<typeof placesOf>>, personIds: Set<string>) {
  const out = new Map<string, OpenTask[]>();
  const add = (personId: string, t: OpenTask) => {
    if (!personIds.has(personId)) return;
    const list = out.get(personId) ?? [];
    list.push(t);
    out.set(personId, list);
  };
  for (const { place, actorToHome, activeHome } of places) {
    const t = tenantDb(place.orgId);
    // Only current assignments count toward workload in a client workspace.
    const actorIds = [...actorToHome.entries()].filter(([, homeId]) => activeHome.has(homeId)).map(([id]) => id);
    if (actorIds.length === 0) continue;
    const work = await t.workTask.findMany({
      where: { status: { in: OPEN_WORK_STATUSES }, project: { status: { notIn: ["ARCHIVED", "DONE"] } }, assignees: { some: { userId: { in: actorIds } } }, NOT: { isClientRequest: true, approvedAt: null } },
      select: { id: true, title: true, status: true, dueDate: true, project: { select: { id: true, name: true, checklistName: true } }, assignees: { select: { userId: true } } },
    });
    for (const w of work) {
      for (const a of w.assignees) {
        const homeId = actorToHome.get(a.userId);
        if (!homeId || !activeHome.has(homeId)) continue;
        add(homeId, {
          taskId: w.id,
          title: w.title,
          place,
          projectName: w.project.name,
          projectId: w.project.id,
          licensing: false,
          checklist: Boolean(w.project.checklistName),
          status: w.status,
          due: w.dueDate ? w.dueDate.toISOString().slice(0, 10) : null,
        });
      }
    }
    if (!place.own) continue;
    const licensing = await t.task.findMany({
      where: { archived: false, status: { in: [...OPEN_LICENSING] }, assignees: { some: { userId: { in: actorIds } } } },
      select: { id: true, label: true, status: true, dueDate: true, assignees: { select: { userId: true } }, application: { select: { client: { select: { name: true } } } } },
    });
    for (const l of licensing) {
      for (const a of l.assignees) {
        add(a.userId, {
          taskId: l.id,
          title: l.label,
          place,
          projectName: l.application?.client?.name ?? null,
          projectId: null,
          licensing: true,
          checklist: false,
          status: l.status,
          due: l.dueDate ? toDay(l.dueDate) : null,
        });
      }
    }
  }
  return out;
}

const toDay = (d: Date) => d.toISOString().slice(0, 10);

export function addDays(day: string, n: number) {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

export function mondayOf(day: string) {
  return addDays(day, -((new Date(`${day}T00:00:00Z`).getUTCDay() + 6) % 7));
}

/** Open, overdue (due before today) and due in the next 7 days. */
export function workloadOf(tasks: { due: string | null }[], today: string): Workload {
  const weekEnd = addDays(today, 6);
  return {
    open: tasks.length,
    overdue: tasks.filter((t) => t.due && t.due < today).length,
    dueThisWeek: tasks.filter((t) => t.due && t.due >= today && t.due <= weekEnd).length,
  };
}

// ---- Repeated EOD items ---------------------------------------------------

type EodLine = {
  title: string;
  taskId: string | null;
  workOrgId: string | null;
  workTaskId: string | null;
  statusBefore: string | null;
  statusAfter: string | null;
  workStatusBefore: string | null;
  workStatusAfter: string | null;
};

const lineKey = (l: EodLine) =>
  l.taskId ? `t:${l.taskId}` : l.workTaskId ? `w:${l.workOrgId}:${l.workTaskId}` : `a:${l.title.trim().toLowerCase().replace(/\s+/g, " ")}`;

/** The line moved its task on (a status change), or finished it. */
function progressed(l: EodLine) {
  if (l.taskId) return Boolean(l.statusAfter && l.statusAfter !== l.statusBefore);
  if (l.workTaskId) return Boolean(l.workStatusAfter && l.workStatusAfter !== l.workStatusBefore);
  return false;
}

/** Repeated 2+ reports in a row; stuck from 3 (docs/service-checklists-plan.md, Phase 3). */
export const STUCK_AFTER_REPORTS = 3;

export type RepeatedLine = { title: string; /** Reports in a row it was on, unmoved, counting this one. */ reports: number };

/**
 * "Same agenda every day": for each line of the newest report, how many
 * reports in a row (newest first) carried it (same task, or the same words
 * for work not on a task) without moving its task on. Lines on 2+ in a row
 * come back; 3+ is "stuck". Pure. `reports[0]` is the day's report.
 */
export function lineStreaks(reports: EodLine[][]): RepeatedLine[] {
  const [today, ...earlier] = reports;
  if (!today) return [];
  const out: RepeatedLine[] = [];
  const seen = new Set<string>();
  for (const line of today) {
    const key = lineKey(line);
    if (seen.has(key) || progressed(line)) continue;
    seen.add(key);
    let n = 1;
    for (const r of earlier) {
      const same = r.find((l) => lineKey(l) === key);
      if (!same || progressed(same)) break;
      n++;
    }
    if (n >= 2) out.push({ title: line.title, reports: n });
  }
  return out.sort((a, b) => b.reports - a.reports);
}

/** Each person's repeated lines on their report for `day` (looking back up to three weeks). */
export async function repeatedByPerson(day: string, personIds: string[]) {
  const at = new Date(`${day}T00:00:00Z`);
  const lineSelect = { title: true, taskId: true, workOrgId: true, workTaskId: true, statusBefore: true, statusAfter: true, workStatusBefore: true, workStatusAfter: true } as const;
  const reports = await db.eodReport.findMany({
    where: { reportDate: { lte: at, gte: new Date(`${addDays(day, -21)}T00:00:00Z`) }, userId: { in: personIds } },
    orderBy: { reportDate: "desc" },
    select: { userId: true, reportDate: true, items: { select: lineSelect } },
  });
  // Newest first per person; only someone with a report for `day` itself has a streak.
  const byPerson = new Map<string, EodLine[][]>();
  for (const r of reports) {
    const list = byPerson.get(r.userId) ?? [];
    list.push(r.items);
    byPerson.set(r.userId, list);
  }
  const hasDay = new Set(reports.filter((r) => r.reportDate.getTime() === at.getTime()).map((r) => r.userId));
  const out = new Map<string, RepeatedLine[]>();
  for (const [userId, list] of byPerson) if (hasDay.has(userId)) out.set(userId, lineStreaks(list));
  return out;
}

// ---- The day ----------------------------------------------------------------

export type Counts = { completed: number; status: number; updates: number; files: number; comments: number; created: number };

export type PersonDay = {
  person: TeamPerson;
  eod: { state: "SUBMITTED" | "DRAFT" | "MISSING" | "NOT_EXPECTED"; reportId: string | null; submittedAt: Date | null; lines: number };
  counts: Counts;
  /** Done on or before the due date / after it, among today's completions with a due date. */
  onTime: number;
  late: number;
  clients: string[];
  repeated: RepeatedLine[];
  /** Repeated lines on STUCK_AFTER_REPORTS+ reports in a row. */
  stuck: number;
  lastActivity: Date | null;
  workload: Workload;
  /** Expected to report, but nothing completed, moved or updated today. */
  noProgress: boolean;
  /** No progress, or lines repeated from their previous report with no status change. */
  needsLook: boolean;
};

const emptyCounts = (): Counts => ({ completed: 0, status: 0, updates: 0, files: 0, comments: 0, created: 0 });

function countEvents(events: TeamEvent[], timeZone: string) {
  const counts = emptyCounts();
  let onTime = 0;
  let late = 0;
  for (const e of events) {
    if (e.kind === "completed") {
      counts.completed++;
      if (e.due) {
        if (toDateInputValue(e.at, timeZone) <= e.due) onTime++;
        else late++;
      }
    } else if (e.kind === "status") counts.status++;
    else if (e.kind === "update") counts.updates++;
    else if (e.kind === "file") counts.files++;
    else if (e.kind === "comment") counts.comments++;
    else counts.created++;
  }
  return { counts, onTime, late };
}

export type TeamDayOptions = { day: string; today: string; timeZone: string; home: { id: string; slug: string; name: string }; clientOrgId?: string | null };

/** Everyone's day: what they did, their report, repeated lines and workload. */
export async function teamUpdatesDay(opts: TeamDayOptions) {
  const allPeople = await teamPeople();
  const range = dayRangeToInstants(opts.day, opts.day, opts.timeZone);
  const { events, places } = await collectEvents(opts.home, allPeople, range.from, range.to, opts.clientOrgId);
  // Filtered to one client: the people who work there (now or that day).
  const inClient = opts.clientOrgId ? new Set([...(places[0]?.activeHome ?? []), ...events.map((e) => e.personId)]) : null;
  const people = inClient ? allPeople.filter((p) => inClient.has(p.id)) : allPeople;
  const ids = people.map((p) => p.id);
  const [reports, repeated, open] = await Promise.all([
    db.eodReport.findMany({
      where: { reportDate: new Date(`${opts.day}T00:00:00Z`), userId: { in: ids } },
      select: { id: true, userId: true, status: true, submittedAt: true, _count: { select: { items: true } } },
    }),
    repeatedByPerson(opts.day, ids),
    openTasks(places, new Set(ids)),
  ]);
  const reportBy = new Map(reports.map((r) => [r.userId, r]));
  const rows: PersonDay[] = people.map((person) => {
    const mine = events.filter((e) => e.personId === person.id);
    const { counts, onTime, late } = countEvents(mine, opts.timeZone);
    const r = reportBy.get(person.id);
    const rep = repeated.get(person.id) ?? [];
    const moved = counts.completed + counts.status + counts.updates;
    return {
      person,
      eod: { state: r ? r.status : person.required ? "MISSING" : "NOT_EXPECTED", reportId: r?.id ?? null, submittedAt: r?.submittedAt ?? null, lines: r?._count.items ?? 0 },
      counts,
      onTime,
      late,
      clients: [...new Set(mine.filter((e) => !e.place.own).map((e) => e.place.name))].sort(),
      repeated: rep,
      stuck: rep.filter((l) => l.reports >= STUCK_AFTER_REPORTS).length,
      lastActivity: mine.length ? mine[mine.length - 1].at : null,
      workload: workloadOf(open.get(person.id) ?? [], opts.today),
      noProgress: person.required && moved === 0,
      needsLook: (person.required && moved === 0) || rep.length > 0,
    };
  });
  const clientPlaces = (await placesOf(opts.home, allPeople)).filter((p) => !p.place.own).map((p) => p.place);
  return { rows, clientPlaces };
}

/** One person's day as a timeline, with their open tasks and repeated lines. */
export async function personDay(opts: TeamDayOptions & { personId: string }) {
  const person = (await teamPeople()).find((p) => p.id === opts.personId);
  if (!person) return null;
  const range = dayRangeToInstants(opts.day, opts.day, opts.timeZone);
  const { events, places } = await collectEvents(opts.home, [person], range.from, range.to);
  const [report, repeated, open] = await Promise.all([
    db.eodReport.findUnique({ where: { userId_reportDate: { userId: person.id, reportDate: new Date(`${opts.day}T00:00:00Z`) } }, select: { id: true, status: true, submittedAt: true, summary: true } }),
    repeatedByPerson(opts.day, [person.id]),
    openTasks(places, new Set([person.id])),
  ]);
  const tasks = (open.get(person.id) ?? []).sort((a, b) => (a.due ?? "9999").localeCompare(b.due ?? "9999") || a.title.localeCompare(b.title));
  return {
    person,
    events,
    ...countEvents(events, opts.timeZone),
    report,
    repeated: repeated.get(person.id) ?? [],
    openTasks: tasks,
    workload: workloadOf(tasks, opts.today),
  };
}

// ---- The week ---------------------------------------------------------------

export type PersonWeek = {
  person: TeamPerson;
  /** Per day (Mon → Sun): completions and whether the report was submitted. */
  days: { day: string; completed: number; updates: number; eod: "SUBMITTED" | "DRAFT" | null }[];
  totals: Counts;
  onTime: number;
  late: number;
  reportsSubmitted: number;
  workload: Workload;
};

/** People × the week of `day`: the weekly performance review sheet. */
export async function teamUpdatesWeek(opts: TeamDayOptions) {
  const monday = mondayOf(opts.day);
  const days = Array.from({ length: 7 }, (_, i) => addDays(monday, i));
  const people = await teamPeople();
  const range = dayRangeToInstants(monday, days[6], opts.timeZone);
  const { events, places } = await collectEvents(opts.home, people, range.from, range.to);
  const ids = people.map((p) => p.id);
  const [reports, open] = await Promise.all([
    db.eodReport.findMany({
      where: { userId: { in: ids }, reportDate: { gte: new Date(`${monday}T00:00:00Z`), lte: new Date(`${days[6]}T00:00:00Z`) } },
      select: { userId: true, reportDate: true, status: true },
    }),
    openTasks(places, new Set(ids)),
  ]);
  const rows: PersonWeek[] = people.map((person) => {
    const mine = events.filter((e) => e.personId === person.id);
    const { counts, onTime, late } = countEvents(mine, opts.timeZone);
    const myReports = reports.filter((r) => r.userId === person.id);
    return {
      person,
      days: days.map((day) => {
        const that = mine.filter((e) => toDateInputValue(e.at, opts.timeZone) === day);
        const r = myReports.find((x) => toDay(x.reportDate) === day);
        return { day, completed: that.filter((e) => e.kind === "completed").length, updates: that.filter((e) => e.kind === "update").length, eod: r ? r.status : null };
      }),
      totals: counts,
      onTime,
      late,
      reportsSubmitted: myReports.filter((r) => r.status === "SUBMITTED").length,
      workload: workloadOf(open.get(person.id) ?? [], opts.today),
    };
  });
  return { monday, days, rows };
}
