import { db } from "@/lib/db";
import type { Capture, EodReportFull } from "@/lib/eod";
import type { CapturedRow, EodReportData } from "@/components/eod/eod-types";
import type { TaskStatusValue } from "@/lib/task-status";

/** A report as the EOD pages pass it to their client components. */
export function toReportData(r: EodReportFull, clientNames: Map<string, string> = new Map()): EodReportData {
  return {
    id: r.id,
    reportDate: r.reportDate.toISOString().slice(0, 10),
    status: r.status,
    startedAt: r.startedAt,
    submittedAt: r.submittedAt,
    summary: r.summary,
    blockers: r.blockers,
    tomorrowPlan: r.tomorrowPlan,
    reopenedAt: r.reopenedAt,
    reopenedByName: r.reopenedBy?.name ?? null,
    author: { id: r.user.id, name: r.user.name },
    items: r.items.map((i) => ({
      id: i.id,
      taskId: i.taskId,
      title: i.title,
      clientId: i.clientId,
      clientName: i.clientId ? (clientNames.get(i.clientId) ?? null) : null,
      statusBefore: i.statusBefore as TaskStatusValue | null,
      statusAfter: i.statusAfter as TaskStatusValue | null,
      workDone: i.workDone,
      internalNote: i.internalNote,
      minutes: i.minutes,
      clientVisible: i.clientVisible,
      correspondence: i.correspondence.map((l) => l.correspondence),
      work: i.workOrgId && i.workTaskId ? { orgId: i.workOrgId, taskId: i.workTaskId, workspaceName: i.workspaceName ?? "Client workspace" } : null,
      workStatusBefore: i.workStatusBefore,
      workStatusAfter: i.workStatusAfter,
      fromTaskUpdate: i.fromTaskUpdate,
      addedAfterSubmit: i.addedAfterSubmit,
    })),
    comments: r.comments.map((c) => ({ id: c.id, body: c.body, createdAt: c.createdAt, author: c.author })),
  };
}

/** toReportData with each line's client name looked up, so the pages can group lines by company. */
export async function loadReportData(r: EodReportFull): Promise<EodReportData> {
  const ids = [...new Set(r.items.flatMap((i) => (i.clientId ? [i.clientId] : [])))];
  const clients = ids.length ? await db.client.findMany({ where: { id: { in: ids } }, select: { id: true, name: true } }) : [];
  return toReportData(r, new Map(clients.map((c) => [c.id, c.name])));
}

/** captureDay's results as the editor shows them, with client names. */
export async function capturedRows(captures: Capture[]): Promise<CapturedRow[]> {
  const ids = [...new Set(captures.flatMap((c) => (c.kind === "task" && c.clientId ? [c.clientId] : [])))];
  const names = new Map((ids.length ? await db.client.findMany({ where: { id: { in: ids } }, select: { id: true, name: true } }) : []).map((c) => [c.id, c.name]));
  return captures.map((c) =>
    c.kind === "task"
      ? { key: `t:${c.taskId}`, taskId: c.taskId, work: null, title: c.title, where: c.clientId ? (names.get(c.clientId) ?? null) : null, minutes: c.minutes, statusBefore: c.statusBefore, statusAfter: c.statusAfter }
      : {
          key: `w:${c.seed.orgId}:${c.seed.taskId}`,
          taskId: null,
          work: { orgId: c.seed.orgId, taskId: c.seed.taskId, workspaceName: c.seed.workspaceName },
          title: c.seed.title,
          where: c.seed.workspaceName,
          minutes: c.seed.minutes,
          statusBefore: null,
          statusAfter: null,
        }
  );
}
