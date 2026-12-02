import { db } from "@/lib/db";
import { recordAudit, recordFieldChanges } from "@/lib/audit";
import { UserFacingError } from "@/lib/user-facing-error";
import { dayRangeToInstants, toDateInputValue } from "@/lib/time-entries";
import type { TaskStatusValue } from "@/lib/task-status";
import type { $Enums } from "@/generated/prisma/client";
import { applyEodLine, workTaskForLine, workTasksForDay, type WorkLineSeed } from "@/lib/work-everywhere";
import type { WorkTaskStatus } from "@/lib/work";

// End-of-day reports (docs/client-portal-eod-plan.md, Phase C).
//
// One report per person per day — the day in their own timezone. The page
// is one box ("What did you do today?", stored as the summary) plus what the
// app already captured: updates written on tasks (lines), and, worked out
// from the day itself, tasks they timed and statuses they changed
// (captureDay). Submitting saves those captures as lines, drops empty ones
// and locks the report. The author can reopen it the same day, managers any
// time (docs/eod-consolidation-plan.md).
//
// No Next imports here (tested directly); the actions in
// src/lib/actions/eod.ts dispatch the notifications this returns.

export type EodActor = { userId: string; role: string; timeZone: string };

export type EodNotification = {
  userId: string;
  type: $Enums.NotificationType;
  message: string;
  entityType: string;
  entityId: string;
};

/** Who writes EODs at all: not clients or caregivers (they have visit notes), decided D7. */
export function canWriteEod(role: string | null | undefined) {
  return !!role && role !== "CLIENT" && role !== "CAREGIVER";
}

/** Expected to submit one (reminders, "missing"): the person's setting, else STAFF yes, others no. */
export function eodRequiredFor(user: { role: string; eodRequired: boolean | null }) {
  if (!canWriteEod(user.role)) return false;
  return user.eodRequired ?? user.role === "STAFF";
}

/** Reads every report, reopens any, comments: OWNER / ADMIN / MANAGER (+ DEVELOPER). */
export function canManageEods(role: string | null | undefined) {
  return role === "OWNER" || role === "ADMIN" || role === "MANAGER" || role === "DEVELOPER";
}

export function eodToday(timeZone: string, now = new Date()) {
  return toDateInputValue(now, timeZone);
}

const asDate = (day: string) => new Date(`${day}T00:00:00Z`);

/** How far back someone can write a report they missed (a day they forgot, or were offline). */
export const EOD_BACKFILL_DAYS = 30;

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;

/** The earliest day a report can still be written for, counting from `today`. */
export function earliestEodDay(today: string) {
  const d = asDate(today);
  d.setUTCDate(d.getUTCDate() - EOD_BACKFILL_DAYS);
  return d.toISOString().slice(0, 10);
}

/** Whether a report can be started for `day`: today, or a past day within the backfill window. */
export function canStartEodFor(day: string, today: string) {
  return DAY_RE.test(day) && !Number.isNaN(Date.parse(day)) && day <= today && day >= earliestEodDay(today);
}

export const REPORT_INCLUDE = {
  user: { select: { id: true, name: true, email: true } },
  reopenedBy: { select: { name: true } },
  items: {
    orderBy: { sortOrder: "asc" as const },
    include: { correspondence: { include: { correspondence: { select: { id: true, subject: true, kind: true, occurredAt: true } } } } },
  },
  comments: { orderBy: { createdAt: "asc" as const }, include: { author: { select: { id: true, name: true } } } },
};

async function loadReport(reportId: string) {
  const report = await db.eodReport.findUnique({ where: { id: reportId }, include: REPORT_INCLUDE });
  if (!report) throw new UserFacingError("Report not found");
  return report;
}

export type EodReportFull = Awaited<ReturnType<typeof loadReport>>;

/** A report the actor may read: their own, or anyone's for managers. */
export async function getReport(actor: EodActor, reportId: string) {
  const report = await loadReport(reportId);
  if (report.userId !== actor.userId && !canManageEods(actor.role)) throw new UserFacingError("Report not found");
  return report;
}

export async function getReportFor(userId: string, day: string) {
  return db.eodReport.findUnique({ where: { userId_reportDate: { userId, reportDate: asDate(day) } }, include: REPORT_INCLUDE });
}

/** The actor's recent reports, newest first. */
export async function listMyReports(userId: string, take = 30) {
  return db.eodReport.findMany({
    where: { userId },
    orderBy: { reportDate: "desc" },
    take,
    select: { id: true, reportDate: true, status: true, submittedAt: true, _count: { select: { items: true, comments: true } } },
  });
}

/**
 * Past days in the backfill window (before today) when the person worked —
 * clocked in or timed a task — but has no report at all. Newest first. Drafts
 * aren't here: they're already in the recent reports list.
 */
export async function missedDays(actor: EodActor, now = new Date()) {
  const today = eodToday(actor.timeZone, now);
  const from = earliestEodDay(today);
  const range = dayRangeToInstants(from, today, actor.timeZone);
  const [clockIns, timers, reports] = await Promise.all([
    db.timeEntry.findMany({ where: { userId: actor.userId, clockIn: { gte: range.from, lte: range.to } }, select: { clockIn: true } }),
    db.taskTimeEntry.findMany({ where: { userId: actor.userId, startedAt: { gte: range.from, lte: range.to } }, select: { startedAt: true } }),
    db.eodReport.findMany({ where: { userId: actor.userId, reportDate: { gte: asDate(from), lte: asDate(today) } }, select: { reportDate: true } }),
  ]);
  const have = new Set(reports.map((r) => r.reportDate.toISOString().slice(0, 10)));
  const worked = new Set([...clockIns.map((e) => e.clockIn), ...timers.map((e) => e.startedAt)].map((d) => toDateInputValue(d, actor.timeZone)));
  return [...worked].filter((d) => d < today && d >= from && !have.has(d)).sort().reverse();
}

// Tasks the person can put on their report: assigned to them, created by
// them, or — for managers — any task.
async function assertCanReport(actor: EodActor, taskId: string) {
  const task = await db.task.findUnique({
    where: { id: taskId },
    select: {
      id: true,
      label: true,
      status: true,
      createdById: true,
      applicationId: true,
      application: { select: { clientId: true } },
      clientService: { select: { clientId: true } },
      assignees: { select: { userId: true } },
    },
  });
  if (!task) throw new UserFacingError("That task no longer exists");
  const mine = task.createdById === actor.userId || task.assignees.some((a) => a.userId === actor.userId);
  if (!mine && !canManageEods(actor.role)) throw new UserFacingError("You can only report on your own tasks");
  return task;
}

const clientOf = (t: { application: { clientId: string } | null; clientService: { clientId: string } | null }) =>
  t.application?.clientId ?? t.clientService?.clientId ?? null;

/**
 * The report for `day` (today by default), started now if there isn't one.
 * Empty: what they did goes in the main box, and what the app already knows is
 * captured, not pre-filled. A past day within EOD_BACKFILL_DAYS can be started
 * too, for a report someone missed; its submittedAt shows it was written late.
 */
export async function startDay(actor: EodActor, now = new Date(), forDay?: string) {
  if (!canWriteEod(actor.role)) throw new UserFacingError("End-of-day reports aren't used for your role");
  const today = eodToday(actor.timeZone, now);
  const day = forDay ?? today;
  if (!canStartEodFor(day, today)) {
    throw new UserFacingError(day > today ? "You can't write a report for a day that hasn't happened yet" : `Reports can only be written up to ${EOD_BACKFILL_DAYS} days back`);
  }
  const existing = await getReportFor(actor.userId, day);
  if (existing) return existing;
  try {
    const report = await db.eodReport.create({ data: { userId: actor.userId, reportDate: asDate(day), startedAt: now }, include: REPORT_INCLUDE });
    await recordAudit({ entityType: "EodReport", entityId: report.id, action: day === today ? "start" : "start-late", actorId: actor.userId, newValue: day });
    return report;
  } catch (error) {
    // Started twice at once (two tabs, or a task update): the other one won.
    const again = await getReportFor(actor.userId, day);
    if (again) return again;
    throw error;
  }
}

/** Something the person did that day that the app already knows about. */
export type Capture =
  | {
      kind: "task";
      taskId: string;
      title: string;
      applicationId: string | null;
      clientId: string | null;
      minutes: number | null;
      /** Set when they changed the task's status that day: its status before the first change, and now. */
      statusBefore: TaskStatusValue | null;
      statusAfter: TaskStatusValue | null;
    }
  | { kind: "work"; seed: WorkLineSeed };

/**
 * What the app knows someone did on `day`: tasks they timed (minutes), tasks
 * whose status they changed, and client-workspace tasks they timed. Read-only;
 * shown on the editor and saved as lines on submit (materializeCaptures).
 */
export async function captureDay(actor: EodActor, day: string, now = new Date()): Promise<Capture[]> {
  const range = dayRangeToInstants(day, day, actor.timeZone);
  const [entries, changes, work] = await Promise.all([
    db.taskTimeEntry.findMany({
      where: { userId: actor.userId, taskId: { not: null }, startedAt: { gte: range.from, lte: range.to } },
      select: { taskId: true, startedAt: true, endedAt: true },
    }),
    db.auditLog.findMany({
      where: { entityType: "Task", field: "status", actorId: actor.userId, createdAt: { gte: range.from, lte: range.to } },
      orderBy: { createdAt: "asc" },
      select: { entityId: true, oldValue: true },
    }),
    workTasksForDay(actor.userId, day, actor.timeZone, now),
  ]);
  const ms = new Map<string, number>();
  for (const e of entries) ms.set(e.taskId!, (ms.get(e.taskId!) ?? 0) + Math.max(0, (e.endedAt ?? now).getTime() - e.startedAt.getTime()));
  const firstBefore = new Map<string, string | null>();
  for (const c of changes) if (!firstBefore.has(c.entityId)) firstBefore.set(c.entityId, c.oldValue);

  const ids = [...new Set([...ms.keys(), ...firstBefore.keys()])];
  const tasks = ids.length
    ? await db.task.findMany({
        where: { id: { in: ids } },
        select: { id: true, label: true, status: true, applicationId: true, application: { select: { clientId: true } }, clientService: { select: { clientId: true } } },
      })
    : [];
  const out: Capture[] = [];
  for (const t of tasks) {
    const time = ms.get(t.id);
    const before = firstBefore.has(t.id) ? (firstBefore.get(t.id) as TaskStatusValue | null) : undefined;
    const moved = before !== undefined && before !== t.status;
    if (!time && !moved) continue;
    out.push({
      kind: "task",
      taskId: t.id,
      title: t.label,
      applicationId: t.applicationId,
      clientId: clientOf(t),
      minutes: time ? Math.max(1, Math.round(time / 60_000)) : null,
      statusBefore: moved ? before : null,
      statusAfter: moved ? (t.status as TaskStatusValue) : null,
    });
  }
  for (const seed of work) if (seed.minutes) out.push({ kind: "work", seed });
  return out;
}

const captureKey = (c: Capture) => (c.kind === "task" ? `t:${c.taskId}` : `w:${c.seed.orgId}:${c.seed.taskId}`);
const lineKey = (i: { taskId: string | null; workOrgId: string | null; workTaskId: string | null }) =>
  i.taskId ? `t:${i.taskId}` : i.workOrgId && i.workTaskId ? `w:${i.workOrgId}:${i.workTaskId}` : null;

/**
 * Saves the day's captures on the report as lines: a new line for each one not
 * on it yet, or the timer minutes on a line that has none. A captured status
 * change is recorded as already made (statusAfter is the task's current status),
 * so submitting doesn't apply or announce it again.
 */
async function materializeCaptures(actor: EodActor, report: { id: string; reportDate: Date; items: { id: string; taskId: string | null; workOrgId: string | null; workTaskId: string | null; minutes: number | null }[] }, now: Date) {
  const captures = await captureDay(actor, report.reportDate.toISOString().slice(0, 10), now);
  const lines = new Map(report.items.flatMap((i) => { const k = lineKey(i); return k ? [[k, i] as const] : []; }));
  let order = report.items.length;
  for (const c of captures) {
    const minutes = c.kind === "task" ? c.minutes : c.seed.minutes;
    const line = lines.get(captureKey(c));
    if (line) {
      if (line.minutes === null && minutes) await db.eodReportItem.update({ where: { id: line.id }, data: { minutes } });
      continue;
    }
    if (c.kind === "task") {
      await db.eodReportItem.create({
        data: {
          reportId: report.id,
          taskId: c.taskId,
          title: c.title,
          applicationId: c.applicationId,
          clientId: c.clientId,
          statusBefore: c.statusBefore ?? c.statusAfter,
          statusAfter: c.statusAfter,
          minutes,
          clientVisible: false,
          sortOrder: order++,
        },
      });
    } else {
      await db.eodReportItem.create({ data: { reportId: report.id, ...workLineData(c.seed), minutes, clientVisible: false, sortOrder: order++ } });
    }
  }
}

function workLineData(w: { orgId: string; workspaceName: string; taskId: string; title: string; status: WorkTaskStatus; clientVisible: boolean }) {
  return {
    workOrgId: w.orgId,
    workTaskId: w.taskId,
    workspaceName: w.workspaceName,
    title: w.title,
    workStatusBefore: w.status,
    workStatusAfter: w.status,
    clientVisible: w.clientVisible,
  };
}

export type EodLineInput = {
  id?: string;
  taskId?: string | null;
  /** A task in a client workspace instead (Phase 5). */
  work?: { orgId: string; taskId: string } | null;
  workStatusAfter?: WorkTaskStatus | null;
  title?: string;
  statusAfter?: TaskStatusValue | null;
  workDone?: string;
  internalNote?: string | null;
  minutes?: number | null;
  clientVisible?: boolean;
  /** Correspondence on the line's task or its application (Phase B); omitted = unchanged. */
  correspondenceIds?: string[];
};

export type EodDraftInput = {
  summary?: string | null;
  blockers?: string | null;
  tomorrowPlan?: string | null;
  items: EodLineInput[];
  /**
   * Only the lines sent are saved; others are left as they are, except
   * `removeIds`. The editor uses this so a line added on the server meanwhile
   * (an update written on a task) isn't dropped by a page that hasn't seen it.
   * Without it, `items` is the whole report and missing lines are removed.
   */
  partial?: boolean;
  removeIds?: string[];
};

const clean = (s: string | null | undefined) => {
  const t = s?.trim();
  return t ? t : null;
};

function checkMinutes(m: number | null | undefined) {
  if (m === null || m === undefined) return null;
  if (!Number.isFinite(m) || m < 0 || m > 24 * 60) throw new UserFacingError("Minutes must be between 0 and 1440");
  return Math.round(m);
}

async function ownDraft(actor: EodActor, reportId: string) {
  const report = await db.eodReport.findUnique({ where: { id: reportId }, include: { items: true } });
  if (!report || report.userId !== actor.userId) throw new UserFacingError("Report not found");
  if (report.status !== "DRAFT") throw new UserFacingError("This report was submitted — reopen it to change it");
  return report;
}

/** Saves the draft as a whole (autosave): header fields, and the lines in order (missing ones are removed). */
type Tx = Parameters<Parameters<typeof db.$transaction>[0]>[0];

/**
 * Points a line at correspondence (replacing what it had). Only entries on
 * the line's own task or that task's application; ad-hoc lines have none.
 */
async function linkCorrespondence(tx: Tx, item: { id: string; taskId: string | null; applicationId: string | null }, ids: string[] | undefined) {
  if (ids === undefined) return;
  const wanted = [...new Set(ids)];
  if (wanted.length && !item.taskId) throw new UserFacingError("Only a line on a task can point at correspondence");
  const allowed = wanted.length
    ? await tx.correspondence.findMany({
        where: { id: { in: wanted }, OR: [{ taskId: item.taskId }, ...(item.applicationId ? [{ applicationId: item.applicationId }] : [])] },
        select: { id: true },
      })
    : [];
  if (allowed.length !== wanted.length) throw new UserFacingError("That correspondence isn't on this task");
  await tx.eodItemCorrespondence.deleteMany({ where: { itemId: item.id } });
  if (allowed.length) await tx.eodItemCorrespondence.createMany({ data: allowed.map((c) => ({ itemId: item.id, correspondenceId: c.id })) });
}

export async function saveDraft(actor: EodActor, reportId: string, input: EodDraftInput) {
  const report = await ownDraft(actor, reportId);
  const existing = new Map(report.items.map((i) => [i.id, i]));
  const keep = new Set<string>();
  // New lines on client-workspace tasks: checked before the transaction (other workspaces' data).
  const workSeeds = new Map<number, Awaited<ReturnType<typeof workTaskForLine>>>();
  for (const [index, line] of input.items.entries()) {
    if (!line.id && line.work) workSeeds.set(index, await workTaskForLine(actor.userId, line.work.orgId, line.work.taskId));
  }

  await db.$transaction(async (tx) => {
    for (const [index, line] of input.items.entries()) {
      const fields = {
        workDone: line.workDone?.trim() ?? "",
        internalNote: clean(line.internalNote),
        minutes: checkMinutes(line.minutes),
        clientVisible: Boolean(line.clientVisible),
        ...((!input.partial || !line.id) && { sortOrder: input.partial ? report.items.length + index : index }),
      };
      const current = line.id ? existing.get(line.id) : undefined;
      if (current) {
        keep.add(current.id);
        await tx.eodReportItem.update({
          where: { id: current.id },
          data: {
            ...fields,
            // An ad-hoc line's title is its own; a task line keeps the task's.
            ...(!current.taskId && line.title !== undefined && { title: line.title.trim() || current.title }),
            ...(current.taskId && line.statusAfter !== undefined && { statusAfter: line.statusAfter }),
            ...(current.workTaskId && line.workStatusAfter !== undefined && { workStatusAfter: line.workStatusAfter }),
          },
        });
        await linkCorrespondence(tx, current, line.correspondenceIds);
      } else if (workSeeds.has(index)) {
        const seed = workSeeds.get(index)!;
        const row = await tx.eodReportItem.create({
          data: {
            reportId,
            ...workLineData(seed),
            ...fields,
            ...(line.workStatusAfter && { workStatusAfter: line.workStatusAfter }),
            clientVisible: line.clientVisible ?? seed.clientVisible,
          },
        });
        keep.add(row.id);
      } else if (line.taskId) {
        const task = await assertCanReport(actor, line.taskId);
        const clientId = clientOf(task);
        const row = await tx.eodReportItem.create({
          data: {
            reportId,
            taskId: task.id,
            title: task.label,
            applicationId: task.applicationId,
            clientId,
            statusBefore: task.status,
            statusAfter: line.statusAfter ?? task.status,
            ...fields,
            clientVisible: line.clientVisible ?? Boolean(clientId),
          },
        });
        await linkCorrespondence(tx, row, line.correspondenceIds);
        keep.add(row.id);
      } else {
        const title = line.title?.trim();
        if (!title) throw new UserFacingError("Give the extra line a short title");
        const row = await tx.eodReportItem.create({ data: { reportId, title, ...fields, clientVisible: false } });
        keep.add(row.id);
      }
    }
    const removed = input.partial
      ? report.items.filter((i) => input.removeIds?.includes(i.id) && !keep.has(i.id)).map((i) => i.id)
      : report.items.filter((i) => !keep.has(i.id)).map((i) => i.id);
    if (removed.length) await tx.eodReportItem.deleteMany({ where: { id: { in: removed } } });
    await tx.eodReport.update({
      where: { id: reportId },
      data: { summary: clean(input.summary), blockers: clean(input.blockers), tomorrowPlan: clean(input.tomorrowPlan) },
    });
  });
  return loadReport(reportId);
}

/**
 * Submits the report: the day's captures are saved as lines, lines that say
 * nothing (no text, no status change, no time) are dropped, status changes
 * made in the report go to the tasks, and the report locks.
 * Returns notifications for the changed tasks' reviewers.
 */
export async function submitReport(actor: EodActor, reportId: string, now = new Date()) {
  await materializeCaptures(actor, await ownDraft(actor, reportId), now);
  const report = await ownDraft(actor, reportId);
  const changed = (i: (typeof report.items)[number]) =>
    Boolean(i.taskId && i.statusAfter && i.statusAfter !== i.statusBefore) ||
    Boolean(i.workTaskId && i.workStatusAfter && i.workStatusAfter !== i.workStatusBefore);
  // Nothing written, no status change and no time: a line that says nothing.
  const untouched = report.items.filter((i) => !i.workDone.trim() && !changed(i) && !i.minutes);
  const kept = report.items.filter((i) => !untouched.includes(i));
  if (kept.length === 0 && !report.summary) throw new UserFacingError("Write what you did that day before submitting");

  const notifications: EodNotification[] = [];
  // Client-workspace lines: applied in their own workspace (status, and the line on the client's day card).
  for (const item of kept.filter((i) => i.workOrgId && i.workTaskId)) {
    await applyEodLine(actor.userId, {
      orgId: item.workOrgId!,
      taskId: item.workTaskId!,
      // Only a status the report itself changed: the task may have moved on since.
      statusAfter: item.workStatusAfter && item.workStatusAfter !== item.workStatusBefore ? (item.workStatusAfter as WorkTaskStatus) : null,
      workDone: item.workDone,
      clientVisible: item.clientVisible,
      fromTaskUpdate: item.fromTaskUpdate,
    });
  }

  for (const item of kept.filter((i) => i.taskId && changed(i))) {
    const task = await db.task.findUnique({
      where: { id: item.taskId! },
      select: { id: true, label: true, status: true, createdById: true, assignees: { select: { userId: true } }, reviewers: { select: { userId: true } } },
    });
    if (!task) continue; // deleted since — the line still records what was done
    // Already there (a captured change, made on the task itself): nothing to apply.
    if (task.status === item.statusAfter) continue;
    const mine = task.createdById === actor.userId || task.assignees.some((a) => a.userId === actor.userId);
    if (!mine && !canManageEods(actor.role)) throw new UserFacingError(`You can't change the status of "${task.label}"`);
    await db.task.update({
      where: { id: task.id },
      data: { status: item.statusAfter!, ...(item.statusAfter !== "BLOCKED" && { blockedReason: null }) },
    });
    await recordFieldChanges({
      entityType: "Task",
      entityId: task.id,
      actorId: actor.userId,
      action: "update",
      before: { status: task.status },
      after: { status: item.statusAfter },
    });
    for (const r of task.reviewers) {
      notifications.push({ userId: r.userId, type: "TASK_STATUS_CHANGED", message: `"${task.label}" changed to ${item.statusAfter}`, entityType: "Task", entityId: task.id });
    }
  }

  await db.$transaction(async (tx) => {
    await tx.eodReportItem.deleteMany({ where: { id: { in: untouched.map((i) => i.id) } } });
    await tx.eodReport.update({ where: { id: reportId }, data: { status: "SUBMITTED", submittedAt: now } });
  });
  await recordAudit({ entityType: "EodReport", entityId: reportId, action: "submit", actorId: actor.userId, newValue: `${kept.length} lines` });
  return { report: await loadReport(reportId), notifications };
}

// ---- Updates written on the task (docs/task-updates-plan.md) -------------------

export type TaskUpdateLine =
  | { kind: "work"; orgId: string; workspaceName: string; taskId: string; title: string; status: WorkTaskStatus; text: string; minutes: number | null; clientVisible: boolean }
  | { kind: "task"; taskId: string; status: TaskStatusValue; text: string; minutes: number | null; clientVisible: boolean };

/**
 * Puts an update someone just wrote on a task into their report for today
 * (call in their home workspace): starting the report if there isn't one,
 * adding to the task's line if it already has one from updates (or an
 * untouched one from Start day), else a new line. The update is already on
 * the task, so the line is marked and submitting won't post it again; its
 * status is recorded as unchanged for the same reason. Lands in a submitted
 * report too, marked as added after submitting.
 */
export async function addTaskUpdateLine(actor: EodActor, line: TaskUpdateLine, now = new Date()) {
  if (!canWriteEod(actor.role)) return null;
  const day = eodToday(actor.timeZone, now);
  const report = (await getReportFor(actor.userId, day)) ?? (await startDay(actor, now));
  const afterSubmit = report.status === "SUBMITTED";
  const text = line.text.trim();
  const minutes = checkMinutes(line.minutes);
  const sameTask = (i: (typeof report.items)[number]) =>
    line.kind === "work" ? i.workOrgId === line.orgId && i.workTaskId === line.taskId : i.taskId === line.taskId;
  // Join a line only if nothing hand-written would be swallowed by the merge.
  const existing = report.items.find((i) => sameTask(i) && (i.fromTaskUpdate || !i.workDone.trim()));
  const status =
    line.kind === "work" ? { workStatusBefore: line.status, workStatusAfter: line.status } : { statusBefore: line.status, statusAfter: line.status };

  if (existing) {
    await db.eodReportItem.update({
      where: { id: existing.id },
      data: {
        workDone: existing.workDone.trim() ? `${existing.workDone.trim()}
${text}` : text,
        // Start day's timer minutes are replaced; minutes from earlier updates add up.
        minutes: existing.fromTaskUpdate ? (existing.minutes ?? 0) + (minutes ?? 0) || null : (minutes ?? existing.minutes),
        clientVisible: existing.clientVisible || line.clientVisible,
        fromTaskUpdate: true,
        addedAfterSubmit: existing.addedAfterSubmit || afterSubmit,
        ...status,
      },
    });
  } else {
    const base = { reportId: report.id, workDone: text, minutes, clientVisible: line.clientVisible, fromTaskUpdate: true, addedAfterSubmit: afterSubmit, sortOrder: report.items.length };
    if (line.kind === "work") {
      await db.eodReportItem.create({ data: { ...base, workOrgId: line.orgId, workTaskId: line.taskId, workspaceName: line.workspaceName, title: line.title, ...status } });
    } else {
      const task = await assertCanReport(actor, line.taskId);
      await db.eodReportItem.create({ data: { ...base, taskId: task.id, title: task.label, applicationId: task.applicationId, clientId: clientOf(task), ...status } });
    }
  }
  return { reportId: report.id, afterSubmit };
}

/** Back to draft: the author on the report's own day, managers any time (audited). */
export async function reopenReport(actor: EodActor, reportId: string, now = new Date()) {
  const report = await loadReport(reportId);
  const own = report.userId === actor.userId;
  if (!own && !canManageEods(actor.role)) throw new UserFacingError("Report not found");
  if (report.status !== "SUBMITTED") return report;
  const day = report.reportDate.toISOString().slice(0, 10);
  if (own && !canManageEods(actor.role) && day !== eodToday(actor.timeZone, now)) {
    throw new UserFacingError("You can reopen a report until the end of its day — ask a manager after that");
  }
  await db.eodReport.update({ where: { id: reportId }, data: { status: "DRAFT", reopenedAt: now, reopenedById: actor.userId } });
  await recordAudit({ entityType: "EodReport", entityId: reportId, action: "reopen", actorId: actor.userId, newValue: day });
  return loadReport(reportId);
}

/** Manager feedback, or the author's reply. Notifies the other side. */
export async function addReportComment(actor: EodActor, reportId: string, body: string) {
  const report = await getReport(actor, reportId);
  const text = body.trim();
  if (!text) throw new UserFacingError("Write a comment first");
  await db.eodReportComment.create({ data: { reportId, authorId: actor.userId, body: text } });
  const day = report.reportDate.toISOString().slice(0, 10);
  const notifications: EodNotification[] = [];
  const recipients =
    actor.userId === report.userId
      ? [...new Set(report.comments.map((c) => c.author.id))].filter((id) => id !== actor.userId)
      : [report.userId];
  for (const userId of recipients) {
    notifications.push({
      userId,
      type: "EOD_COMMENTED",
      message: actor.userId === report.userId ? `${report.user.name} replied on their ${day} report` : `New comment on your ${day} report`,
      entityType: "EodReport",
      entityId: reportId,
    });
  }
  return notifications;
}

export type TeamRow = {
  userId: string;
  name: string;
  role: string;
  required: boolean;
  state: "SUBMITTED" | "DRAFT" | "MISSING" | "NOT_EXPECTED";
  report: {
    id: string;
    submittedAt: Date | null;
    lines: number;
    minutes: number;
    comments: number;
    /** The start of what they wrote in the main box, for scanning the team at a glance. */
    preview: string | null;
  } | null;
};

const PREVIEW_CHARS = 160;

function previewOf(summary: string | null) {
  const text = summary?.replace(/\s+/g, " ").trim();
  if (!text) return null;
  return text.length > PREVIEW_CHARS ? `${text.slice(0, PREVIEW_CHARS - 1).trimEnd()}…` : text;
}

/** Everyone who writes EODs, and where their report for `day` stands. */
export async function teamDay(day: string, clientId?: string | null): Promise<TeamRow[]> {
  const [people, reports] = await Promise.all([
    db.user.findMany({
      where: { active: true, isSupport: false, assignedFromUserId: null, role: { notIn: ["CLIENT", "CAREGIVER"] } },
      orderBy: { name: "asc" },
      select: { id: true, name: true, role: true, eodRequired: true },
    }),
    db.eodReport.findMany({
      where: { reportDate: asDate(day), ...(clientId && { items: { some: { clientId } } }) },
      select: { id: true, userId: true, status: true, submittedAt: true, summary: true, items: { select: { minutes: true } }, _count: { select: { comments: true } } },
    }),
  ]);
  const byUser = new Map(reports.map((r) => [r.userId, r]));
  return people
    .map((p): TeamRow => {
      const r = byUser.get(p.id);
      const required = eodRequiredFor(p);
      return {
        userId: p.id,
        name: p.name,
        role: p.role,
        required,
        state: r ? r.status : required ? "MISSING" : "NOT_EXPECTED",
        report: r
          ? {
              id: r.id,
              submittedAt: r.submittedAt,
              lines: r.items.length,
              minutes: r.items.reduce((s, i) => s + (i.minutes ?? 0), 0),
              comments: r._count.comments,
              preview: previewOf(r.summary),
            }
          : null,
      };
    })
    .filter((row) => !clientId || row.report); // filtering by client: only reports that touch it
}

/**
 * Every submitted report's own text (what they did, blockers, plan) in a date
 * range, for the team export. Half of reports are written only here, with no
 * task lines (docs/eod-consolidation-plan.md).
 */
export async function reportsForExport(from: string, to: string) {
  return db.eodReport.findMany({
    where: { status: "SUBMITTED", reportDate: { gte: asDate(from), lte: asDate(to) } },
    orderBy: [{ reportDate: "asc" }, { user: { name: "asc" } }],
    select: { reportDate: true, submittedAt: true, summary: true, blockers: true, tomorrowPlan: true, user: { select: { name: true } }, _count: { select: { items: true } } },
  });
}

/** Every line of every submitted report in a date range, for the team export. */
export async function linesForExport(from: string, to: string) {
  return db.eodReportItem.findMany({
    where: { report: { status: "SUBMITTED", reportDate: { gte: asDate(from), lte: asDate(to) } } },
    orderBy: [{ report: { reportDate: "asc" } }, { report: { user: { name: "asc" } } }, { sortOrder: "asc" }],
    include: { report: { select: { reportDate: true, user: { select: { name: true } } } } },
  });
}
