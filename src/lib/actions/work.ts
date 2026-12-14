"use server";

import { revalidatePath } from "next/cache";
import { db, currentOrganization, runAsTenant } from "@/lib/db";
import { actorIn, linkedWorkspaces } from "@/lib/work-everywhere";
import { requireSession } from "@/lib/rbac";
import { toActionResult } from "@/lib/action-result";
import { notify } from "@/lib/notifications";
import { recordAudit } from "@/lib/audit";
import { saveUploadedFile, deleteStoredFile } from "@/lib/storage";
import { MAX_FILE_BYTES, cleanFileDescription, fileTooLargeMessage } from "@/lib/file-limits";
import { UserFacingError } from "@/lib/user-facing-error";
import { LIBRARY_ID, liveTaskFolders, pickUploadFolder } from "@/lib/file-folders";
import { trashFiles } from "@/lib/file-trash";
import { hasCare } from "@/lib/workspace-kind";
import { INCIDENT_CATEGORY_LABELS } from "@/lib/visits";
import { workScope, type WorkTaskStatus } from "@/lib/work";
import { getTaskDetail, listAssignableUsers } from "@/lib/work-data";
import * as work from "@/lib/work-service";
import { sendUrgentTaskAlerts } from "@/lib/work-urgent";
import { startClientTaskTimer, startTaskTimer, stopTaskTimer } from "@/lib/actions/task-time-entries";
import { linkedWorkTaskUpdateDefaults, postLinkedWorkTaskUpdate, postWorkTaskUpdate, workTaskUpdateDefaults, type TaskUpdateInput } from "@/lib/task-updates";

// Server actions for projects and tasks (docs/workspace-tasks-plan.md,
// Phase 2). The rules live in src/lib/work-service.ts; these build the actor
// from the session and the workspace, send notifications, and refresh /work.

async function actor(): Promise<work.WorkActor> {
  const session = await requireSession();
  const org = await currentOrganization();
  const viewer = { userId: session.user.id, role: session.user.role, isAssigned: Boolean(session.user.isAssigned), orgKind: org.kind };
  return { userId: viewer.userId, scope: workScope(viewer), orgKind: org.kind };
}

async function send(notifications: work.WorkNotification[], actorId: string) {
  for (const n of notifications) await notify(n, actorId);
}

function refresh() {
  revalidatePath("/work", "layout");
  revalidatePath("/client-work");
}

/**
 * Runs `fn` as the caller's work actor: here, or — with `orgId`, from the
 * Client work page in their home workspace — as their linked account inside
 * that client workspace (the same rules as switching in; nothing extra is
 * allowed). Notifications are sent inside `fn`, so they land in that
 * workspace.
 */
async function inWorkspace<T>(orgId: string | undefined, fn: (a: work.WorkActor) => Promise<T>): Promise<T> {
  const session = await requireSession();
  if (!orgId || orgId === session.user.organizationId) return fn(await actor());
  if (session.user.isAssigned) throw new UserFacingError("Open that task from its own workspace");
  const ws = (await linkedWorkspaces(session.user.id)).find((w) => w.orgId === orgId);
  if (!ws) throw new UserFacingError("You're no longer assigned to that workspace");
  return runAsTenant({ id: ws.orgId, slug: ws.slug }, () => fn(actorIn(ws)));
}

export async function createProjectAction(input: work.ProjectInput) {
  return toActionResult(async () => {
    const project = await work.createProject(await actor(), input);
    refresh();
    return { id: project.id };
  });
}

export async function updateProjectAction(projectId: string, input: Partial<work.ProjectInput>) {
  return toActionResult(async () => {
    await work.updateProject(await actor(), projectId, input);
    refresh();
  });
}

export async function createTaskAction(input: work.TaskInput, orgId?: string) {
  return toActionResult(async () => {
    const id = await inWorkspace(orgId, async (a) => {
      const { task, notifications } = await work.createTask(a, input);
      await send(notifications, a.userId);
      if (task.priority === "URGENT") await sendUrgentTaskAlerts(a.userId, task.id);
      return task.id;
    });
    refresh();
    return { id };
  });
}

export async function updateTaskAction(taskId: string, patch: work.TaskPatch, orgId?: string) {
  return toActionResult(async () => {
    await inWorkspace(orgId, async (a) => {
      const before = patch.priority === "URGENT" ? await db.workTask.findUnique({ where: { id: taskId }, select: { priority: true } }) : null;
      const task = await work.updateTask(a, taskId, patch);
      if (before && before.priority !== "URGENT" && task.priority === "URGENT") await sendUrgentTaskAlerts(a.userId, task.id);
    });
    refresh();
  });
}

export async function moveTaskAction(taskId: string, status: WorkTaskStatus, orderedIds: string[]) {
  return toActionResult(async () => {
    await work.moveTask(await actor(), taskId, status, orderedIds);
    refresh();
  });
}

export async function setAssigneesAction(taskId: string, userIds: string[], orgId?: string) {
  return toActionResult(async () => {
    await inWorkspace(orgId, async (a) => {
      const { notifications } = await work.setAssignees(a, taskId, userIds);
      await send(notifications, a.userId);
    });
    refresh();
  });
}

export async function nudgeTaskAction(taskId: string, note?: string, orgId?: string) {
  return toActionResult(async () => {
    const names = await inWorkspace(orgId, async (a) => {
      const { notifications, nudged } = await work.nudgeTask(a, taskId, { note });
      await send(notifications, a.userId);
      return nudged;
    });
    refresh();
    return names;
  });
}

export async function deleteTaskAction(taskId: string, orgId?: string) {
  return toActionResult(async () => {
    await inWorkspace(orgId, async (a) => {
      const onTask = { OR: [{ workTaskId: taskId }, { workTask: { parentId: taskId } }] };
      const files = await db.fileAsset.findMany({ where: { ...onTask, library: false }, select: { storageKey: true } });
      await work.deleteTask(a, taskId);
      for (const f of files) await deleteStoredFile(f.storageKey);
    });
    refresh();
  });
}

export async function addCommentAction(taskId: string, input: { body: string; visibility?: "INTERNAL" | "CLIENT" }, orgId?: string) {
  return toActionResult(async () => {
    await inWorkspace(orgId, async (a) => {
      const { notifications } = await work.addComment(a, taskId, input);
      await send(notifications, a.userId);
    });
    refresh();
  });
}

export async function deleteCommentAction(commentId: string, orgId?: string) {
  return toActionResult(async () => {
    await inWorkspace(orgId, (a) => work.deleteComment(a, commentId));
    refresh();
  });
}

export async function requestTaskAction(input: work.RequestInput) {
  return toActionResult(async () => {
    const a = await actor();
    const { task, notifications } = await work.requestTask(a, input);
    await send(notifications, a.userId);
    refresh();
    return { id: task.id, projectId: task.projectId };
  });
}

export async function declineRequestAction(taskId: string, reason: string, orgId?: string) {
  return toActionResult(async () => {
    await inWorkspace(orgId, async (a) => {
      const { notifications } = await work.declineRequest(a, taskId, reason);
      await send(notifications, a.userId);
    });
    refresh();
  });
}

// ---- Phase 5: approval queue and templates ----------------------------------

export async function approveRequestAction(taskId: string, assigneeIds: string[] = [], orgId?: string) {
  return toActionResult(async () => {
    await inWorkspace(orgId, async (a) => {
      const { notifications } = await work.approveRequest(a, taskId, { assigneeIds });
      await send(notifications, a.userId);
    });
    refresh();
  });
}

export async function saveTemplateAction(taskId: string, orgId?: string) {
  return toActionResult(async () => {
    const template = await inWorkspace(orgId, (a) => work.saveTemplate(a, taskId));
    refresh();
    return { id: template.id, title: template.title };
  });
}

export async function listTemplatesAction(projectId: string) {
  return toActionResult(async () => {
    const a = await actor();
    return (await work.listTemplates(a.scope, projectId)).map((t) => ({ id: t.id, title: t.title, subtasks: t.subtasks.length, repeat: t.repeat }));
  });
}

export async function createFromTemplateAction(templateId: string, opts: { dueDate?: string | null } = {}) {
  return toActionResult(async () => {
    const a = await actor();
    const { task, notifications } = await work.createFromTemplate(a, templateId, opts);
    await send(notifications, a.userId);
    if (task.priority === "URGENT") await sendUrgentTaskAlerts(a.userId, task.id);
    refresh();
    return { id: task.id };
  });
}

export async function deleteTemplateAction(templateId: string) {
  return toActionResult(async () => {
    await work.deleteTemplate(await actor(), templateId);
    refresh();
  });
}

/** The task panel's data, filtered for whoever is looking. */
export async function getTaskDetailAction(taskId: string, orgId?: string) {
  return toActionResult(async () => {
    const detail = await inWorkspace(orgId, (a) => getTaskDetail(a.scope, taskId));
    if (!detail) throw new UserFacingError("That task doesn't exist or you can't see it");
    return detail;
  });
}

export async function uploadWorkTaskFileAction(taskId: string, formData: FormData) {
  return toActionResult(async () => {
    const a = await actor();
    const task = await work.assertCanAttach(a, taskId);
    const file = formData.get("file");
    if (!(file instanceof File) || file.size === 0) throw new UserFacingError("Choose a file to upload");
    if (file.size > MAX_FILE_BYTES) throw new UserFacingError(fileTooLargeMessage());
    const description = cleanFileDescription(formData.get("description"));
    // A checklist task with folders: the file also lands in one of them in
    // the workspace's Files (one file, shown in both places). The uploader
    // picks which (folderId); otherwise the task's first. There's no "task
    // only" while it has folders. Folders that are gone or trashed are skipped.
    const row = await db.workTask.findUnique({ where: { id: taskId }, select: { folderIds: true } });
    const live = await liveTaskFolders(row?.folderIds ?? []);
    const folderId = pickUploadFolder(live, formData.get("folderId"));
    const { storageKey, sizeBytes, generation } = await saveUploadedFile(file);
    const mimeType = file.type || "application/octet-stream";
    const asset = await db.fileAsset.create({
      data: {
        workTaskId: taskId,
        ...(folderId && { library: true, folderId }),
        fileName: file.name,
        description,
        storageKey,
        mimeType,
        sizeBytes,
        uploadedById: a.userId,
        versions: { create: { version: 1, generation, fileName: file.name, mimeType, sizeBytes, uploadedById: a.userId } },
      },
    });
    await work.recordFileAdded(a, task, file.name);
    await recordAudit({ entityType: "WorkTask", entityId: taskId, action: "upload_file", actorId: a.userId, field: "file", newValue: file.name });
    refresh();
    return { id: asset.id };
  });
}

export async function deleteWorkTaskFileAction(fileId: string) {
  return toActionResult(async () => {
    const a = await actor();
    const asset = await db.fileAsset.findUnique({
      where: { id: fileId },
      select: { id: true, workTaskId: true, uploadedById: true, storageKey: true, fileName: true, library: true, deletedAt: true },
    });
    if (!asset?.workTaskId || asset.deletedAt) throw new UserFacingError("That file is already gone");
    await work.assertCanAttach(a, asset.workTaskId);
    if (asset.uploadedById !== a.userId && !a.scope.canManageProjects) throw new UserFacingError("Only a manager or the person who added it can remove a file");
    if (asset.library) {
      // Also in Files: goes to the Trash there, so it can still be restored.
      await trashFiles({ kind: "library", id: LIBRARY_ID }, [fileId], a.userId);
      revalidatePath("/files");
    } else {
      await db.fileAsset.delete({ where: { id: fileId } });
      await deleteStoredFile(asset.storageKey);
    }
    await recordAudit({ entityType: "WorkTask", entityId: asset.workTaskId, action: "delete_file", actorId: a.userId, field: "file", oldValue: asset.fileName });
    refresh();
  });
}

// Free-form notes on a task's file. Anyone who can attach files to the task
// can describe them; blank clears it.
export async function updateWorkTaskFileDescriptionAction(fileId: string, raw: string) {
  return toActionResult(async () => {
    const a = await actor();
    const description = cleanFileDescription(raw);
    const asset = await db.fileAsset.findUnique({ where: { id: fileId }, select: { workTaskId: true, fileName: true, description: true } });
    if (!asset?.workTaskId) throw new UserFacingError("That file is already gone");
    await work.assertCanAttach(a, asset.workTaskId);
    if (asset.description === description) return;
    await db.fileAsset.update({ where: { id: fileId }, data: { description } });
    await recordAudit({ entityType: "WorkTask", entityId: asset.workTaskId, action: "update_file_description", actorId: a.userId, field: "file", newValue: asset.fileName });
    refresh();
  });
}

/** "Start timer" on a project task: the regular task timer, pointed at it. */
export async function startWorkTimerAction(taskId: string, orgId?: string) {
  return toActionResult(async () => {
    const session = await requireSession();
    const entry =
      orgId && orgId !== session.user.organizationId
        ? await startClientTaskTimer(orgId, taskId)
        : await startTaskTimer({ workTaskId: taskId });
    refresh();
    return { clockedIn: entry.clockedIn };
  });
}

/** Stops whatever task timer the caller has running, in any of their workspaces. */
export async function stopWorkTimerAction() {
  return toActionResult(async () => {
    await stopTaskTimer();
    refresh();
  });
}

/** What the task panel needs to show a client workspace's task from Client work: you there, and its team. */
export async function linkedTaskContextAction(orgId: string) {
  return toActionResult(() =>
    inWorkspace(orgId, async (a) => ({
      scope: a.scope,
      currentUserId: a.userId,
      people: a.scope.side === "team" ? await listAssignableUsers("TASKS") : [],
    }))
  );
}

// ---- Updates written on a task (docs/task-updates-plan.md) -----------------

/** "What did you do?" on a task here: posts it on the task (finishing it when ticked) and adds it to your end-of-day report. */
export async function postTaskUpdateAction(taskId: string, input: TaskUpdateInput) {
  return toActionResult(async () => {
    const [a, org] = await Promise.all([actor(), currentOrganization()]);
    const r = await postWorkTaskUpdate(a, { id: org.id, name: org.name }, taskId, input);
    refresh();
    revalidatePath("/eod");
    return { addedToReport: r.addedToReport, afterSubmit: r.afterSubmit };
  });
}

export async function taskUpdateDefaultsAction(taskId: string) {
  return toActionResult(async () => {
    const session = await requireSession();
    return workTaskUpdateDefaults(session.user.id, taskId);
  });
}

/** The same from the Client work page, for a task in one of your client workspaces. */
export async function postClientWorkUpdateAction(orgId: string, taskId: string, input: TaskUpdateInput) {
  return toActionResult(async () => {
    const session = await requireSession();
    const r = await postLinkedWorkTaskUpdate(session.user.id, orgId, taskId, input);
    revalidatePath("/client-work");
    revalidatePath("/eod");
    return { addedToReport: r.addedToReport, afterSubmit: r.afterSubmit };
  });
}

export async function clientWorkUpdateDefaultsAction(orgId: string, taskId: string) {
  return toActionResult(async () => {
    const session = await requireSession();
    return linkedWorkTaskUpdateDefaults(session.user.id, orgId, taskId);
  });
}

// ---- Care follow-ups (docs/client-care-plan.md, Phase 3) -----------------------

const CARE_PROJECT = "Care follow-ups";

/**
 * Turns a caregiver's concern into a task for the team, tagged with the
 * client (and the caregiver who raised it), in a "Care follow-ups" project
 * made on first use. Once per concern: asking again opens the same task.
 */
export async function createTaskFromConcernAction(incidentId: string) {
  return toActionResult(async () => {
    const a = await actor();
    if (!a.scope.canEditTasks) throw new UserFacingError("Only your team can turn a concern into a task");
    const org = await currentOrganization();
    if (org.kind !== "TASKS" || !hasCare(org)) throw new UserFacingError("Clients and caregivers aren't turned on for this workspace");
    const incident = await db.careIncident.findUnique({
      where: { id: incidentId },
      include: { careRecipient: { select: { id: true, name: true } }, reportedBy: { select: { id: true, role: true } } },
    });
    if (!incident) throw new UserFacingError("That concern doesn't exist");

    const marker = `From a caregiver's concern (${incident.id})`;
    const existing = await db.workTask.findFirst({ where: { careRecipientId: incident.careRecipientId, description: { contains: marker } }, select: { id: true } });
    if (existing) return { taskId: existing.id, created: false };

    const project =
      (await db.workProject.findFirst({ where: { name: CARE_PROJECT, status: { not: "ARCHIVED" } }, select: { id: true } })) ??
      (await db.workProject.create({
        data: { name: CARE_PROJECT, description: "Follow-ups on concerns caregivers raise.", color: "rose", createdById: a.userId },
        select: { id: true },
      }));
    const category = INCIDENT_CATEGORY_LABELS[incident.category];
    const { task, notifications } = await work.createTask(a, {
      projectId: project.id,
      title: `Follow up: ${category.toLowerCase()} — ${incident.careRecipient.name}`,
      description: `${incident.description}\n\n${marker}`,
      priority: incident.urgent ? "URGENT" : "HIGH",
      careRecipientId: incident.careRecipientId,
      caregiverId: incident.reportedBy.role === "CAREGIVER" ? incident.reportedBy.id : null,
      assigneeIds: [a.userId],
    });
    await send(notifications, a.userId);
    if (task.priority === "URGENT") await sendUrgentTaskAlerts(a.userId, task.id);
    refresh();
    revalidatePath("/care-recipients");
    return { taskId: task.id, created: true };
  });
}
