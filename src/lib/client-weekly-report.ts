import { currentOrganization, db, runAsTenant, tenantDb } from "@/lib/db";
import { getOrgBySlug } from "@/lib/tenant";
import { getPicklists, picklistLabels } from "@/lib/picklists";
import { STATUS_LABELS, type ApplicationStatus } from "@/lib/status";
import { TASK_CLOSED_STATUSES } from "@/lib/task-status";
import { DEFAULT_TIMEZONE, dayRangeToInstants, toDateInputValue } from "@/lib/time-entries";
import { taskWhere, workScope } from "@/lib/work";
import { addDays, getWeekSummary, weekStartOf, type WeekSummary } from "@/lib/work-summary";
import { workspacesForClient, type AssignmentActor } from "@/lib/workspace-assignments";

// The client weekly report (docs/client-weekly-report-plan.md, Phase 1): one
// managing-company Client's week, Monday to Sunday in the managing
// company's timezone, gathered from both places the work happens:
//
// - this workspace (the CRM): applications and their stage/status moves,
//   licensing tasks completed (from the audit log), end-of-day lines shared
//   with the client, and client-visible correspondence;
// - each client workspace linked to the client (Organization.linkedClientId):
//   the same week summary the client sees there, plus checklist progress.
//
// Only what the client may see goes in (clientVisible everywhere, client
// comments, hours only where the workspace shows them), so the report can
// go to the client as-is. Plain data — the PDF is drawn elsewhere (Phase 2).
// Runs in the managing company's tenant (the request's, or runAsTenant).

export type ReportPlace =
  | { kind: "application"; id: string; name: string }
  | { kind: "client" }
  | { kind: "workspace"; workspaceId: string; workspaceName: string; projectId: string; projectName: string };

export type ReportMove = { at: Date; day: string; label: string };

export type ReportApplication = {
  id: string;
  name: string;
  status: string;
  stage: string | null;
  agency: string | null;
  /** Ball-is-with label; `waitingOnClient` when it's the client's move. */
  ballIsWith: string | null;
  waitingOnClient: boolean;
  deficiencyResponseDue: string | null;
  /** Stage and status changes this week, oldest first. */
  moves: ReportMove[];
};

/** Something done this week, for "Work completed" (grouped by day or by place in the PDF). */
export type ReportWorkItem = {
  day: string;
  at: Date | null;
  place: ReportPlace;
  /** The task's title. */
  title: string;
  /** What was done, when someone wrote it (end-of-day lines, team updates). */
  text: string | null;
  kind: "completed" | "update";
};

export type ReportCorrespondence = {
  day: string;
  at: Date;
  kind: string;
  direction: "INBOUND" | "OUTBOUND";
  subject: string;
  /** Who it was from (inbound) or to (outbound). */
  party: string | null;
  place: ReportPlace;
};

export type ReportUpcoming = {
  title: string;
  due: string | null;
  overdue: boolean;
  blocked: boolean;
  waitingOnClient: boolean;
  place: ReportPlace;
};

export type ReportChecklist = { workspaceName: string; projectId: string; name: string; done: number; total: number; doneThisWeek: number };

export type ReportWorkspace = {
  id: string;
  name: string;
  summary: WeekSummary;
  showsHours: boolean;
};

export type ClientWeekReport = {
  client: { id: string; name: string; businessName: string | null };
  week: { from: string; to: string; timeZone: string };
  /** The workspaces' week paragraphs (AI or written), one per workspace that has one. */
  weekNotes: { workspaceName: string; body: string }[];
  applications: ReportApplication[];
  work: ReportWorkItem[];
  checklists: ReportChecklist[];
  correspondence: ReportCorrespondence[];
  /** Open items due by the end of the next week, overdue ones, blocked ones and the client's to-dos — as they stand now. */
  upcoming: ReportUpcoming[];
  workspaces: ReportWorkspace[];
  totals: {
    completed: number;
    progressed: number;
    updates: number;
    correspondenceIn: number;
    correspondenceOut: number;
    files: number;
    /** Only from workspaces that show hours to the client; null when none do. */
    hours: number | null;
  };
  /** Nothing at all happened: the PDF prints "No activity recorded this week". */
  quiet: boolean;
};

const dayOf = (d: Date | null) => (d ? d.toISOString().slice(0, 10) : null);

/**
 * `monday` must be a Monday (YYYY-MM-DD). `actor` is the person asking, in
 * the managing company; access to the client is the caller's check.
 */
export async function getClientWeek(actor: AssignmentActor, clientId: string, monday: string, opts: { now?: Date } = {}): Promise<ClientWeekReport> {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(monday) || weekStartOf(monday) !== monday) throw new Error(`Not a Monday: ${monday}`);
  const now = opts.now ?? new Date();
  const home = await currentOrganization();
  if (home.id !== actor.orgId) throw new Error("Run the weekly report in the managing company's own workspace");
  const timeZone = home.timezone || DEFAULT_TIMEZONE;
  const sunday = addDays(monday, 6);
  const range = dayRangeToInstants(monday, sunday, timeZone);
  const inWeek = { gte: range.from, lte: range.to };
  const zday = (d: Date) => toDateInputValue(d, timeZone);
  const today = zday(now);
  const horizon = addDays(sunday, 7);

  const client = await db.client.findUniqueOrThrow({ where: { id: clientId }, select: { id: true, name: true, businessName: true } });

  // ---- CRM side --------------------------------------------------------------
  const [applications, picklists] = await Promise.all([
    db.application.findMany({
      where: { clientId, active: true },
      orderBy: { createdAt: "asc" },
      select: {
        id: true,
        name: true,
        status: true,
        agency: true,
        ballIsWith: true,
        deficiencyResponseDueDate: true,
        stage: { select: { name: true } },
        stageHistory: { where: { enteredAt: inWeek }, orderBy: { enteredAt: "asc" }, select: { enteredAt: true, stage: { select: { name: true } } } },
      },
    }),
    getPicklists(),
  ]);
  const ballLabels = picklistLabels(picklists.BALL_WITH);
  const agencyLabels = picklistLabels(picklists.AGENCY);
  const appIds = applications.map((a) => a.id);
  const appPlace = new Map<string, ReportPlace>(applications.map((a) => [a.id, { kind: "application", id: a.id, name: a.name }]));
  const placeOfApp = (id: string | null): ReportPlace => (id && appPlace.get(id)) || { kind: "client" };

  const clientTasks = { OR: [{ application: { clientId } }, { clientService: { clientId } }] };
  const [statusAudits, taskAudits, eodItems, letters, openTasks] = await Promise.all([
    appIds.length
      ? db.auditLog.findMany({
          where: { entityType: "Application", field: "status", entityId: { in: appIds }, createdAt: inWeek },
          orderBy: { createdAt: "asc" },
          select: { entityId: true, newValue: true, createdAt: true },
        })
      : Promise.resolve([]),
    db.auditLog.findMany({
      where: { entityType: "Task", field: "status", createdAt: inWeek },
      orderBy: { createdAt: "asc" },
      select: { entityId: true, newValue: true, createdAt: true },
    }),
    // Lines on workspace tasks (workOrgId) reach the client as that
    // workspace's team updates, below — only the CRM's own lines here.
    db.eodReportItem.findMany({
      where: {
        clientId,
        clientVisible: true,
        workOrgId: null,
        report: { status: "SUBMITTED", reportDate: { gte: new Date(`${monday}T00:00:00Z`), lte: new Date(`${sunday}T00:00:00Z`) } },
      },
      orderBy: [{ report: { reportDate: "asc" } }, { sortOrder: "asc" }],
      select: { title: true, workDone: true, applicationId: true, createdAt: true, report: { select: { reportDate: true } } },
    }),
    db.correspondence.findMany({
      where: { OR: [{ clientId }, { application: { clientId } }], clientVisible: true, direction: { not: "INTERNAL" }, occurredAt: inWeek },
      orderBy: { occurredAt: "asc" },
      select: { occurredAt: true, kind: true, direction: true, subject: true, fromParty: true, toParty: true, applicationId: true },
    }),
    db.task.findMany({
      where: { ...clientTasks, archived: false, parentTaskId: null, status: { notIn: [...TASK_CLOSED_STATUSES] } },
      select: { label: true, status: true, dueDate: true, applicationId: true },
    }),
  ]);

  const reportApps: ReportApplication[] = applications.map((a) => {
    const moves: ReportMove[] = [
      ...a.stageHistory.map((h) => ({ at: h.enteredAt, day: zday(h.enteredAt), label: `Moved to ${h.stage.name}` })),
      ...statusAudits
        .filter((s) => s.entityId === a.id && s.newValue)
        .map((s) => ({ at: s.createdAt, day: zday(s.createdAt), label: `Status: ${STATUS_LABELS[s.newValue as ApplicationStatus] ?? s.newValue}` })),
    ].sort((x, y) => x.at.getTime() - y.at.getTime());
    return {
      id: a.id,
      name: a.name,
      status: STATUS_LABELS[a.status as ApplicationStatus] ?? a.status,
      stage: a.stage?.name ?? null,
      agency: a.agency ? (agencyLabels[a.agency] ?? a.agency) : null,
      ballIsWith: a.ballIsWith ? (ballLabels[a.ballIsWith] ?? a.ballIsWith) : null,
      waitingOnClient: a.ballIsWith === "CLIENT",
      deficiencyResponseDue: dayOf(a.deficiencyResponseDueDate),
      moves,
    };
  });

  // Licensing tasks: a task counts where its last status change this week
  // is a finish (completed, then reopened, isn't news) or a start.
  const lastChange = new Map<string, { newValue: string | null; createdAt: Date }>();
  for (const c of taskAudits) lastChange.set(c.entityId, c);
  const changedTasks = lastChange.size
    ? await db.task.findMany({ where: { id: { in: [...lastChange.keys()] }, ...clientTasks }, select: { id: true, label: true, applicationId: true } })
    : [];
  const work: ReportWorkItem[] = [];
  let crmProgressed = 0;
  for (const t of changedTasks) {
    const c = lastChange.get(t.id)!;
    if (c.newValue === "COMPLETED") work.push({ day: zday(c.createdAt), at: c.createdAt, place: placeOfApp(t.applicationId), title: t.label, text: null, kind: "completed" });
    else if (c.newValue === "IN_PROGRESS") crmProgressed++;
  }
  for (const i of eodItems) {
    const text = i.workDone.trim();
    if (!text && !i.title.trim()) continue;
    work.push({ day: dayOf(i.report.reportDate)!, at: null, place: placeOfApp(i.applicationId), title: i.title, text: text || null, kind: "update" });
  }

  const correspondence: ReportCorrespondence[] = letters.map((l) => ({
    day: zday(l.occurredAt),
    at: l.occurredAt,
    kind: l.kind,
    direction: l.direction as "INBOUND" | "OUTBOUND",
    subject: l.subject,
    party: (l.direction === "INBOUND" ? l.fromParty : l.toParty) || null,
    place: placeOfApp(l.applicationId),
  }));

  const upcoming: ReportUpcoming[] = [];
  for (const t of openTasks) {
    const due = dayOf(t.dueDate);
    const blocked = t.status === "BLOCKED";
    if (!blocked && !(due && due <= horizon)) continue;
    upcoming.push({ title: t.label, due, overdue: Boolean(due && due < today), blocked, waitingOnClient: false, place: placeOfApp(t.applicationId) });
  }
  for (const a of reportApps) {
    if (a.waitingOnClient) upcoming.push({ title: `${a.name}: waiting on you`, due: null, overdue: false, blocked: false, waitingOnClient: true, place: appPlace.get(a.id)! });
    if (a.deficiencyResponseDue && a.deficiencyResponseDue >= today && a.deficiencyResponseDue <= horizon) {
      upcoming.push({ title: `${a.name}: deficiency response due`, due: a.deficiencyResponseDue, overdue: false, blocked: false, waitingOnClient: false, place: appPlace.get(a.id)! });
    }
  }

  // ---- Linked client workspaces ---------------------------------------------
  const linked = await workspacesForClient(actor, clientId);
  const workspaces: ReportWorkspace[] = [];
  const checklists: ReportChecklist[] = [];
  const weekNotes: ClientWeekReport["weekNotes"] = [];
  for (const w of linked) {
    const showsHours = Boolean((await getOrgBySlug(w.slug))?.workShowHoursToClient);
    const ws = { id: w.id, slug: w.slug };
    const scope = workScope({ userId: "", role: "CLIENT", isAssigned: false, orgKind: w.kind });
    const summary = await runAsTenant(ws, () => getWeekSummary({ monday, timeZone, orgKind: w.kind, withHours: showsHours }));
    workspaces.push({ id: w.id, name: w.name, summary, showsHours });
    if (summary.note?.body.trim()) weekNotes.push({ workspaceName: w.name, body: summary.note.body.trim() });

    const place = (r: { projectId: string; projectName: string }): ReportPlace => ({ kind: "workspace", workspaceId: w.id, workspaceName: w.name, projectId: r.projectId, projectName: r.projectName });
    for (const d of summary.days) {
      for (const c of d.completed) work.push({ day: d.date, at: c.at, place: place(c), title: c.title, text: null, kind: "completed" });
      for (const u of d.updates) work.push({ day: d.date, at: u.at, place: place(u), title: u.title, text: u.text || null, kind: "update" });
    }

    const t = tenantDb(w.id);
    const visible = taskWhere(scope);
    const [projects, open] = await Promise.all([
      t.workProject.findMany({
        where: { checklistName: { not: null }, status: { not: "ARCHIVED" }, clientVisible: true },
        orderBy: { createdAt: "asc" },
        select: { id: true, name: true, tasks: { where: { parentId: null, clientVisible: true }, select: { status: true, completedAt: true } } },
      }),
      t.workTask.findMany({
        where: { ...visible, parentId: null, status: { notIn: ["DONE", "CANCELLED"] } },
        select: { title: true, status: true, dueDate: true, isClientRequest: true, project: { select: { id: true, name: true } } },
      }),
    ]);
    for (const p of projects) {
      const counted = p.tasks.filter((x) => x.status !== "CANCELLED");
      // Done by the end of the week (a past week doesn't count later finishes).
      const doneBy = counted.filter((x) => x.status === "DONE" && x.completedAt && x.completedAt <= range.to);
      checklists.push({
        workspaceName: w.name,
        projectId: p.id,
        name: p.name,
        done: doneBy.length,
        total: counted.length,
        doneThisWeek: doneBy.filter((x) => x.completedAt! >= range.from).length,
      });
    }
    for (const o of open) {
      const due = dayOf(o.dueDate);
      const blocked = o.status === "BLOCKED";
      if (!blocked && !(due && due <= horizon)) continue;
      upcoming.push({ title: o.title, due, overdue: Boolean(due && due < today), blocked, waitingOnClient: false, place: place({ projectId: o.project.id, projectName: o.project.name }) });
    }
  }

  work.sort((a, b) => a.day.localeCompare(b.day) || (a.at?.getTime() ?? 0) - (b.at?.getTime() ?? 0));
  upcoming.sort((a, b) => Number(b.waitingOnClient) - Number(a.waitingOnClient) || (a.due ?? "9999").localeCompare(b.due ?? "9999"));

  const shown = workspaces.filter((w) => w.showsHours);
  const totals: ClientWeekReport["totals"] = {
    completed: work.filter((w) => w.kind === "completed").length,
    progressed: crmProgressed + workspaces.reduce((s, w) => s + w.summary.totals.progressed, 0),
    updates: work.filter((w) => w.kind === "update").length,
    correspondenceIn: correspondence.filter((c) => c.direction === "INBOUND").length,
    correspondenceOut: correspondence.filter((c) => c.direction === "OUTBOUND").length,
    files: workspaces.reduce((s, w) => s + w.summary.totals.files, 0),
    hours: shown.length ? Math.round(shown.reduce((s, w) => s + (w.summary.totals.hours ?? 0), 0) * 100) / 100 : null,
  };
  const quiet =
    totals.completed + totals.progressed + totals.updates + totals.correspondenceIn + totals.correspondenceOut + totals.files === 0 &&
    reportApps.every((a) => a.moves.length === 0) &&
    checklists.every((c) => c.doneThisWeek === 0) &&
    workspaces.every((w) => w.summary.totals.added + w.summary.totals.comments === 0);

  return {
    client,
    week: { from: monday, to: sunday, timeZone },
    weekNotes,
    applications: reportApps,
    work,
    checklists,
    correspondence,
    upcoming,
    workspaces,
    totals,
    quiet,
  };
}
