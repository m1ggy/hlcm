import { folderFilesForTask, liveTaskFolders } from "@/lib/file-folders";
import { db, currentOrganization, currentWorkspaceTimezone } from "@/lib/db";
import {
  activityWhere,
  commentWhere,
  isOpenStatus,
  isOverdue,
  projectWhere,
  taskWhere,
  type WorkScope,
  type WorkTaskStatus,
} from "@/lib/work";
import { hasCare } from "@/lib/workspace-kind";

// Reads for projects and tasks (docs/workspace-tasks-plan.md, Phase 2). Every
// query goes through the viewer's WorkScope (src/lib/work.ts), so client-side
// people never receive hidden projects or tasks, internal comments or
// internal activity — the filtering happens in the query, not the page.

const userName = { select: { id: true, name: true } } as const;

/** Today's date (YYYY-MM-DD) in the workspace's timezone. */
export async function workspaceToday(): Promise<string> {
  const timeZone = await currentWorkspaceTimezone();
  return new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
}

export type ProjectCard = Awaited<ReturnType<typeof listProjects>>[number];

export async function listProjects(scope: WorkScope) {
  const projects = await db.workProject.findMany({
    where: projectWhere(scope),
    orderBy: [{ sortOrder: "asc" }, { createdAt: "desc" }],
    include: { lead: userName },
  });
  if (projects.length === 0) return [];
  const ids = projects.map((p) => p.id);
  const [tasks, lastActivity, today] = await Promise.all([
    db.workTask.findMany({
      where: { ...taskWhere(scope), projectId: { in: ids }, parentId: null },
      select: { projectId: true, status: true, dueDate: true, assignees: { select: { user: userName } } },
    }),
    db.workTaskActivity.groupBy({
      by: ["projectId"],
      where: { projectId: { in: ids }, ...activityWhere(scope) },
      _max: { occurredAt: true },
    }),
    workspaceToday(),
  ]);
  return projects.map((p) => {
    const mine = tasks.filter((t) => t.projectId === p.id);
    const counted = mine.filter((t) => t.status !== "CANCELLED");
    const people = new Map<string, { id: string; name: string }>();
    for (const t of mine) for (const a of t.assignees) people.set(a.user.id, a.user);
    return {
      id: p.id,
      name: p.name,
      description: p.description,
      color: p.color,
      status: p.status,
      clientVisible: p.clientVisible,
      dueDate: p.dueDate,
      lead: p.lead,
      total: counted.length,
      done: counted.filter((t) => t.status === "DONE").length,
      open: mine.filter((t) => isOpenStatus(t.status as WorkTaskStatus)).length,
      overdue: mine.filter((t) => isOverdue({ status: t.status as WorkTaskStatus, dueDate: t.dueDate }, today)).length,
      lastActivityAt: lastActivity.find((a) => a.projectId === p.id)?._max.occurredAt ?? null,
      people: [...people.values()],
    };
  });
}

export type ProjectTask = NonNullable<Awaited<ReturnType<typeof getProject>>>["tasks"][number];

export async function getProject(scope: WorkScope, projectId: string) {
  const project = await db.workProject.findFirst({
    where: { id: projectId, ...projectWhere(scope) },
    include: { lead: userName },
  });
  if (!project) return null;
  const timeZone = await currentWorkspaceTimezone();
  const tasks = await db.workTask.findMany({
    where: { projectId, parentId: null, ...taskWhere(scope) },
    orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }],
    select: {
      id: true,
      title: true,
      description: true,
      section: true,
      status: true,
      priority: true,
      dueDate: true,
      completedAt: true,
      completedBy: userName,
      clientVisible: true,
      isClientRequest: true,
      approvedAt: true,
      sortOrder: true,
      needsFile: true,
      folderIds: true,
      assignees: { select: { user: userName } },
      subtasks: { where: taskWhere(scope), select: { status: true } },
      _count: { select: { comments: { where: commentWhere(scope) }, files: { where: { deletedAt: null } } } },
    },
  });
  // Tasks that need a file: which of their folders already hold one.
  const folderIdsToCheck = [...new Set(tasks.filter((t) => t.needsFile && t._count.files === 0).flatMap((t) => t.folderIds))];
  const filledFolders = new Set(
    folderIdsToCheck.length
      ? (
          await db.fileAsset.groupBy({
            by: ["folderId"],
            where: { folderId: { in: folderIdsToCheck }, library: true, deletedAt: null, folder: { deletedAt: null } },
          })
        ).map((r) => r.folderId)
      : []
  );
  return {
    project,
    tasks: tasks.map((t) => ({
      id: t.id,
      title: t.title,
      description: t.description,
      section: t.section,
      status: t.status as WorkTaskStatus,
      priority: t.priority,
      dueDate: t.dueDate ? t.dueDate.toISOString().slice(0, 10) : null,
      // The workspace's calendar day it was finished, and by whom (checklist view).
      completedDay: t.status === "DONE" && t.completedAt ? new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(t.completedAt) : null,
      completedBy: t.status === "DONE" ? (t.completedBy?.name ?? null) : null,
      clientVisible: t.clientVisible,
      isClientRequest: t.isClientRequest,
      // A client request no manager has accepted yet (Phase 5 approval queue).
      needsApproval: t.isClientRequest && !t.approvedAt && t.status !== "CANCELLED",
      sortOrder: t.sortOrder,
      assignees: t.assignees.map((a) => a.user),
      subtaskCount: t.subtasks.length,
      subtasksDone: t.subtasks.filter((s) => s.status === "DONE").length,
      commentCount: t._count.comments,
      fileCount: t._count.files,
      // "Needs a file to finish" and nothing on it or in its folders yet.
      waitingOnFile: t.needsFile && t.status !== "DONE" && t.status !== "CANCELLED" && t._count.files === 0 && !t.folderIds.some((id) => filledFolders.has(id)),
    })),
  };
}

export async function listProjectActivity(scope: WorkScope, projectId: string, take = 100) {
  return db.workTaskActivity.findMany({
    where: { projectId, ...activityWhere(scope), task: taskWhere(scope) },
    orderBy: { occurredAt: "desc" },
    take,
    include: { actor: userName, task: { select: { id: true, title: true } } },
  });
}

export type TaskDetail = NonNullable<Awaited<ReturnType<typeof getTaskDetail>>>;

export async function getTaskDetail(scope: WorkScope, taskId: string) {
  const task = await db.workTask.findFirst({
    where: { id: taskId, ...taskWhere(scope) },
    include: {
      project: { select: { id: true, name: true, clientVisible: true } },
      parent: { select: { id: true, title: true } },
      createdBy: userName,
      completedBy: userName,
      careRecipient: { select: { id: true, name: true } },
      caregiver: userName,
      assignees: { select: { user: userName } },
      subtasks: {
        where: taskWhere(scope),
        orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }],
        select: { id: true, title: true, status: true, dueDate: true, assignees: { select: { user: userName } } },
      },
      comments: { where: commentWhere(scope), orderBy: { createdAt: "asc" }, include: { author: userName } },
      activities: { where: activityWhere(scope), orderBy: { occurredAt: "desc" }, take: 50, include: { actor: userName } },
      files: {
        // Trashed from Files (a folder-linked upload): gone from the task too.
        where: { deletedAt: null },
        orderBy: { createdAt: "desc" },
        select: { id: true, fileName: true, description: true, mimeType: true, sizeBytes: true, createdAt: true, uploadedBy: userName },
      },
    },
  });
  if (!task) return null;
  // Tracked hours are internal (hours reach clients only through the weekly
  // summary, and only when the workspace turns that on — Phase 3).
  let trackedHours: number | null = null;
  if (scope.canSeeInternal) {
    const entries = await db.taskTimeEntry.findMany({ where: { workTaskId: taskId }, select: { startedAt: true, endedAt: true } });
    const ms = entries.reduce((sum, e) => sum + ((e.endedAt ?? new Date()).getTime() - e.startedAt.getTime()), 0);
    trackedHours = Math.round((ms / 3_600_000) * 100) / 100;
  }
  // A care agency's workspace (docs/client-care-plan.md): who the task can be
  // tagged with. Null where there are no clients and caregivers.
  let careOptions: { clients: { id: string; name: string }[]; caregivers: { id: string; name: string }[] } | null = null;
  const org = await currentOrganization();
  if (org.kind === "TASKS" && hasCare(org) && scope.canEditTasks) {
    const [clients, caregivers] = await Promise.all([
      db.careRecipient.findMany({ where: { active: true }, select: { id: true, name: true }, orderBy: { name: "asc" } }),
      db.user.findMany({ where: { role: "CAREGIVER", active: true, isSupport: false, assignedFromUserId: null }, select: { id: true, name: true }, orderBy: { name: "asc" } }),
    ]);
    careOptions = { clients, caregivers };
  }
  // Where its uploads can also land (a checklist task's folders in Files).
  const folders = await liveTaskFolders(task.folderIds);
  // Files put straight into those folders on the Files page count too.
  const folderFiles = (await folderFilesForTask(task.id, folders.map((f) => f.id))).map((f) => ({ ...f, folderName: folders.find((x) => x.id === f.folderId)?.name ?? null }));
  const waitingOnFile = task.needsFile && task.status !== "DONE" && task.status !== "CANCELLED" && task.files.length === 0 && folderFiles.length === 0;
  // Listed for the team only: clients and caregivers can't open the Files library.
  return { ...task, trackedHours, careOptions, folders, folderFiles: scope.side === "team" ? folderFiles : [], waitingOnFile };
}

export async function listMyWorkTasks(scope: WorkScope, userId: string) {
  if (scope.side !== "team") return [];
  return db.workTask.findMany({
    where: { assignees: { some: { userId } }, status: { in: ["TODO", "IN_PROGRESS", "IN_REVIEW", "BLOCKED"] }, project: { status: { not: "ARCHIVED" } } },
    orderBy: [{ dueDate: { sort: "asc", nulls: "last" } }, { createdAt: "asc" }],
    select: {
      id: true,
      title: true,
      status: true,
      priority: true,
      dueDate: true,
      clientVisible: true,
      project: { select: { id: true, name: true, color: true, clientVisible: true } },
      parent: { select: { title: true } },
    },
  });
}

/**
 * People a task can be assigned to: the team side. In a client's tasks-only
 * workspace, the managing company's linked accounts; in a full workspace,
 * active staff (no clients, caregivers or hidden support accounts).
 */
export async function listAssignableUsers(orgKind: "FULL" | "TASKS") {
  return db.user.findMany({
    where: {
      active: true,
      isSupport: false,
      role: { notIn: ["CLIENT", "CAREGIVER"] },
      ...(orgKind === "TASKS" ? { assignedFromUserId: { not: null } } : {}),
    },
    orderBy: { name: "asc" },
    select: { id: true, name: true },
  });
}

/** Projects a client can file a request under (for the request form). */
export async function listRequestableProjects(scope: WorkScope) {
  return db.workProject.findMany({
    where: { ...projectWhere(scope), status: { in: ["ACTIVE", "ON_HOLD"] } },
    orderBy: [{ sortOrder: "asc" }, { createdAt: "desc" }],
    select: { id: true, name: true },
  });
}

/**
 * Open project tasks tagged with a client (docs/client-care-plan.md, Phase 3),
 * by client id — for the Clients page. Through the viewer's scope, like every
 * other task read.
 */
export async function listOpenTasksByCareRecipient(scope: WorkScope) {
  if (scope.side === "none") return {};
  const tasks = await db.workTask.findMany({
    where: { ...taskWhere(scope), careRecipientId: { not: null }, status: { notIn: ["DONE", "CANCELLED"] } },
    orderBy: [{ dueDate: { sort: "asc", nulls: "last" } }, { createdAt: "asc" }],
    select: { id: true, title: true, dueDate: true, careRecipientId: true, caregiver: { select: { name: true } } },
    take: 500,
  });
  const byRecipient: Record<string, { id: string; title: string; dueDate: Date | null; caregiverName: string | null }[]> = {};
  for (const t of tasks) {
    (byRecipient[t.careRecipientId!] ??= []).push({ id: t.id, title: t.title, dueDate: t.dueDate, caregiverName: t.caregiver?.name ?? null });
  }
  return byRecipient;
}
