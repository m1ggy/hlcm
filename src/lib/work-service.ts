import { z } from "zod";
import { db } from "@/lib/db";
import { recordAudit } from "@/lib/audit";
import { UserFacingError } from "@/lib/user-facing-error";
import {
  PROJECT_COLORS,
  WORK_PROJECT_STATUSES,
  WORK_REPEATS,
  WORK_TASK_PRIORITIES,
  WORK_TASK_STATUSES,
  isOpenStatus,
  nextRepeatDate,
  projectWhere,
  taskWhere,
  type WorkScope,
  type WorkTaskStatus,
} from "@/lib/work";
import { listAssignableUsers } from "@/lib/work-data";
import { notifyChecklistCompletion } from "@/lib/service-checklists";
import { liveTaskFolders, taskHasFile } from "@/lib/file-folders";
import type { $Enums } from "@/generated/prisma/client";

// Changes to projects and tasks (docs/workspace-tasks-plan.md, Phase 2). No
// session or Next.js imports: the server actions in src/lib/actions/work.ts
// build the actor and send the returned notifications, and tests call these
// directly inside runAsTenant.

export type WorkActor = { userId: string; scope: WorkScope; orgKind: "FULL" | "TASKS" };

export type WorkNotification = {
  userId: string;
  type: $Enums.NotificationType;
  message: string;
  entityType: "WorkTask";
  entityId: string;
};

type ActivityKind = $Enums.WorkActivityKind;

function requireTeam(actor: WorkActor) {
  if (!actor.scope.canEditTasks) throw new UserFacingError("Only the team working on this can change tasks");
}

function requireManager(actor: WorkActor) {
  if (!actor.scope.canManageProjects) throw new UserFacingError("Only managers can change projects");
}

const dateOnly = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Use a date like 2026-11-30")
  .transform((s) => new Date(`${s}T00:00:00.000Z`));
const optionalDate = z.union([dateOnly, z.literal("").transform(() => null), z.null()]).optional();
const optionalText = z
  .string()
  .max(20_000)
  .optional()
  .nullable()
  .transform((s) => (s?.trim() ? s.trim() : null));

function parse<T extends z.ZodTypeAny>(schema: T, input: unknown): z.output<T> {
  const result = schema.safeParse(input);
  if (!result.success) throw new UserFacingError(result.error.issues[0]?.message ?? "Check the form and try again");
  return result.data;
}

async function logActivity(
  task: { id: string; projectId: string; clientVisible: boolean },
  actorId: string,
  kind: ActivityKind,
  opts: { from?: string | null; to?: string | null; clientVisible?: boolean } = {}
) {
  await db.workTaskActivity.create({
    data: {
      taskId: task.id,
      projectId: task.projectId,
      actorId,
      kind,
      from: opts.from ?? null,
      to: opts.to ?? null,
      clientVisible: opts.clientVisible ?? task.clientVisible,
    },
  });
}

async function findVisibleTask(actor: WorkActor, taskId: string) {
  const task = await db.workTask.findFirst({
    where: { id: taskId, ...taskWhere(actor.scope) },
    include: { project: { select: { id: true, name: true, clientVisible: true, leadId: true, checklistName: true } }, assignees: { select: { userId: true } } },
  });
  if (!task) throw new UserFacingError("That task doesn't exist or you can't see it");
  return task;
}

// ---- Projects -------------------------------------------------------------

const projectSchema = z.object({
  name: z.string().trim().min(1, "Give the project a name").max(200),
  description: optionalText,
  color: z.enum(Object.keys(PROJECT_COLORS) as [string, ...string[]]).optional(),
  status: z.enum(WORK_PROJECT_STATUSES).optional(),
  clientVisible: z.boolean().optional(),
  leadId: z.string().optional().nullable(),
  startDate: optionalDate,
  dueDate: optionalDate,
});

export type ProjectInput = z.input<typeof projectSchema>;

async function assertAssignable(actor: WorkActor, userIds: string[]) {
  if (userIds.length === 0) return;
  const allowed = new Set((await listAssignableUsers(actor.orgKind)).map((u) => u.id));
  if (userIds.some((id) => !allowed.has(id))) throw new UserFacingError("Pick people from the team");
}

export async function createProject(actor: WorkActor, input: ProjectInput) {
  if (!actor.scope.canCreateProjects) throw new UserFacingError("Only the team can create projects");
  const data = parse(projectSchema, input);
  if (data.leadId) await assertAssignable(actor, [data.leadId]);
  const project = await db.workProject.create({
    data: {
      name: data.name,
      description: data.description,
      color: data.color ?? "blue",
      status: data.status ?? "ACTIVE",
      clientVisible: data.clientVisible ?? true,
      leadId: data.leadId || null,
      startDate: data.startDate ?? null,
      dueDate: data.dueDate ?? null,
      createdById: actor.userId,
    },
  });
  await recordAudit({ entityType: "WorkProject", entityId: project.id, action: "create", actorId: actor.userId, newValue: project.name });
  return project;
}

export async function updateProject(actor: WorkActor, projectId: string, input: Partial<ProjectInput>) {
  const data = parse(projectSchema.partial(), input);
  const before = await db.workProject.findUnique({ where: { id: projectId } });
  if (!before) throw new UserFacingError("That project doesn't exist");
  // Managers change any project; the rest of the team, the ones they created.
  if (!(actor.scope.canManageProjects || (actor.scope.canCreateProjects && before.createdById === actor.userId))) {
    throw new UserFacingError("Only managers can change projects someone else created");
  }
  if (data.leadId) await assertAssignable(actor, [data.leadId]);
  const project = await db.workProject.update({
    where: { id: projectId },
    data: {
      ...(data.name !== undefined && { name: data.name }),
      ...(data.description !== undefined && { description: data.description }),
      ...(data.color !== undefined && { color: data.color }),
      ...(data.status !== undefined && { status: data.status }),
      ...(data.clientVisible !== undefined && { clientVisible: data.clientVisible }),
      ...(data.leadId !== undefined && { leadId: data.leadId || null }),
      ...(data.startDate !== undefined && { startDate: data.startDate }),
      ...(data.dueDate !== undefined && { dueDate: data.dueDate }),
    },
  });
  for (const field of ["name", "status", "clientVisible", "leadId"] as const) {
    if (data[field] !== undefined && before[field] !== project[field]) {
      await recordAudit({ entityType: "WorkProject", entityId: projectId, action: "update", actorId: actor.userId, field, oldValue: before[field], newValue: project[field] });
    }
  }
  return project;
}

// ---- Tasks ----------------------------------------------------------------

const taskSchema = z.object({
  projectId: z.string().min(1),
  parentId: z.string().optional().nullable(),
  title: z.string().trim().min(1, "Give the task a title").max(500),
  description: optionalText,
  section: z.string().trim().max(200).optional().nullable().transform((s) => (s ? s : null)),
  status: z.enum(WORK_TASK_STATUSES).optional(),
  priority: z.enum(WORK_TASK_PRIORITIES).optional(),
  startDate: optionalDate,
  dueDate: optionalDate,
  clientVisible: z.boolean().optional(),
  estimateHours: z.number().min(0).max(10_000).optional().nullable(),
  repeat: z.enum(WORK_REPEATS).optional().nullable(),
  assigneeIds: z.array(z.string()).max(50).optional(),
  // Who it's about, in a care agency's workspace (docs/client-care-plan.md, Phase 3).
  careRecipientId: z.string().optional().nullable(),
  caregiverId: z.string().optional().nullable(),
  // Only on a change: a manager lifting (or setting) "needs a file to finish".
  needsFile: z.boolean().optional(),
});

export type TaskInput = z.input<typeof taskSchema>;

/** A client / caregiver tag must be this workspace's own (the tenant client keeps lookups in the workspace). */
async function assertCareTags(data: { careRecipientId?: string | null; caregiverId?: string | null }) {
  if (data.careRecipientId) {
    const found = await db.careRecipient.findUnique({ where: { id: data.careRecipientId }, select: { id: true } });
    if (!found) throw new UserFacingError("That client doesn't exist");
  }
  if (data.caregiverId) {
    const found = await db.user.findUnique({ where: { id: data.caregiverId }, select: { role: true } });
    if (found?.role !== "CAREGIVER") throw new UserFacingError("That caregiver doesn't exist");
  }
}

function assignedMessage(title: string, projectName: string) {
  return `You were assigned "${title}" in ${projectName}`;
}

export async function createTask(actor: WorkActor, input: TaskInput) {
  requireTeam(actor);
  const data = parse(taskSchema, input);
  const project = await db.workProject.findFirst({ where: { id: data.projectId, ...projectWhere(actor.scope) } });
  if (!project) throw new UserFacingError("That project doesn't exist");
  if (project.status === "ARCHIVED") throw new UserFacingError("Unarchive the project to add tasks");
  if (data.parentId) {
    const parent = await db.workTask.findUnique({ where: { id: data.parentId }, select: { projectId: true, parentId: true } });
    if (!parent || parent.projectId !== project.id) throw new UserFacingError("A subtask has to be in the same project");
    if (parent.parentId) throw new UserFacingError("Subtasks can't have their own subtasks");
  }
  const assigneeIds = [...new Set(data.assigneeIds ?? [])];
  await assertAssignable(actor, assigneeIds);
  await assertCareTags(data);
  const last = await db.workTask.aggregate({ where: { projectId: project.id, parentId: data.parentId ?? null }, _max: { sortOrder: true } });
  const status = data.status ?? "TODO";
  const task = await db.workTask.create({
    data: {
      projectId: project.id,
      parentId: data.parentId || null,
      title: data.title,
      description: data.description,
      section: data.section ?? null,
      status,
      priority: data.priority ?? "NORMAL",
      startDate: data.startDate ?? null,
      dueDate: data.dueDate ?? null,
      clientVisible: data.clientVisible ?? project.clientVisible,
      estimateHours: data.estimateHours ?? null,
      repeat: data.repeat ?? null,
      careRecipientId: data.careRecipientId || null,
      caregiverId: data.caregiverId || null,
      sortOrder: (last._max.sortOrder ?? 0) + 1,
      createdById: actor.userId,
      ...(status === "DONE" && { completedAt: new Date(), completedById: actor.userId }),
      assignees: { create: assigneeIds.map((userId) => ({ userId })) },
    },
  });
  await logActivity(task, actor.userId, "CREATED", { to: task.title });
  await recordAudit({ entityType: "WorkTask", entityId: task.id, action: "create", actorId: actor.userId, newValue: task.title });
  const notifications: WorkNotification[] = assigneeIds
    .filter((id) => id !== actor.userId)
    .map((userId) => ({ userId, type: "WORK_TASK_ASSIGNED", message: assignedMessage(task.title, project.name), entityType: "WorkTask", entityId: task.id }));
  return { task, notifications };
}

const taskPatchSchema = taskSchema.omit({ projectId: true, parentId: true, assigneeIds: true }).partial();
export type TaskPatch = z.input<typeof taskPatchSchema>;

const day = (d: Date | null) => (d ? d.toISOString().slice(0, 10) : null);

export async function updateTask(actor: WorkActor, taskId: string, patch: TaskPatch) {
  requireTeam(actor);
  const data = parse(taskPatchSchema, patch);
  const before = await findVisibleTask(actor, taskId);
  const statusChanged = data.status !== undefined && data.status !== before.status;
  if (statusChanged && isPendingRequest(before)) throw new UserFacingError("Accept or decline the client's request first");
  if (data.needsFile !== undefined && data.needsFile !== before.needsFile && !actor.scope.canManageProjects) {
    throw new UserFacingError("Only managers can change whether a task needs a file");
  }
  if (statusChanged && data.status === "DONE" && (data.needsFile ?? before.needsFile)) {
    const live = await liveTaskFolders(before.folderIds);
    if (!(await taskHasFile(taskId, live.map((f) => f.id)))) {
      throw new UserFacingError(`"${before.title}" needs a file before it's done: add one to the task${live.length ? " or its folder" : ""} first`);
    }
  }
  await assertCareTags(data);
  const task = await db.workTask.update({
    where: { id: taskId },
    data: {
      ...(data.title !== undefined && { title: data.title }),
      ...(data.description !== undefined && { description: data.description }),
      ...(data.section !== undefined && { section: data.section }),
      ...(data.priority !== undefined && { priority: data.priority }),
      ...(data.startDate !== undefined && { startDate: data.startDate }),
      ...(data.dueDate !== undefined && { dueDate: data.dueDate }),
      ...(data.clientVisible !== undefined && { clientVisible: data.clientVisible }),
      ...(data.estimateHours !== undefined && { estimateHours: data.estimateHours }),
      ...(data.repeat !== undefined && { repeat: data.repeat }),
      ...(data.careRecipientId !== undefined && { careRecipientId: data.careRecipientId || null }),
      ...(data.caregiverId !== undefined && { caregiverId: data.caregiverId || null }),
      ...(data.needsFile !== undefined && { needsFile: data.needsFile }),
      ...(statusChanged && {
        status: data.status,
        ...(data.status === "DONE" ? { completedAt: new Date(), completedById: actor.userId } : { completedAt: null, completedById: null }),
      }),
    },
  });
  if (statusChanged) {
    await logActivity(task, actor.userId, "STATUS_CHANGED", { from: before.status, to: task.status });
    if (task.status === "DONE" && task.repeat) await createNextOccurrence(actor, task.id);
    if (task.status === "DONE" && before.project.checklistName && actor.orgKind === "TASKS") {
      // Named completion notice (docs/service-checklists-plan.md). A failed
      // notice never undoes the change itself.
      try {
        await notifyChecklistCompletion({ id: task.id, title: task.title, clientVisible: task.clientVisible, project: before.project }, actor.userId, task.organizationId);
      } catch (error) {
        console.error("Failed to send checklist completion notices:", error);
      }
    }
  }
  if (data.dueDate !== undefined && day(before.dueDate) !== day(task.dueDate)) {
    await logActivity(task, actor.userId, "DUE_CHANGED", { from: day(before.dueDate), to: day(task.dueDate) });
  }
  for (const field of ["title", "status", "priority", "dueDate", "clientVisible", "repeat", "careRecipientId", "caregiverId", "needsFile"] as const) {
    if (data[field] !== undefined && String(before[field]) !== String(task[field])) {
      await recordAudit({ entityType: "WorkTask", entityId: taskId, action: "update", actorId: actor.userId, field, oldValue: before[field], newValue: task[field] });
    }
  }
  return task;
}

// ---- Recurring tasks (Phase 5) -------------------------------------------------

/**
 * Finishing a recurring task makes the next one: same details and people,
 * due one period after this one's due date (or after today). Once per task —
 * reopening and finishing it again doesn't make a second copy.
 */
async function createNextOccurrence(actor: WorkActor, taskId: string) {
  const task = await db.workTask.findUnique({
    where: { id: taskId },
    include: { repeatedBy: { select: { id: true } }, assignees: { select: { userId: true } } },
  });
  if (!task?.repeat || task.repeatedBy) return null;
  const today = new Date().toISOString().slice(0, 10);
  const from = task.dueDate ? task.dueDate.toISOString().slice(0, 10) : today;
  const due = nextRepeatDate(from, task.repeat);
  const shift = task.dueDate ? new Date(`${due}T00:00:00Z`).getTime() - task.dueDate.getTime() : 0;
  const last = await db.workTask.aggregate({ where: { projectId: task.projectId, parentId: task.parentId }, _max: { sortOrder: true } });
  const next = await db.workTask.create({
    data: {
      projectId: task.projectId,
      parentId: task.parentId,
      title: task.title,
      description: task.description,
      priority: task.priority,
      clientVisible: task.clientVisible,
      estimateHours: task.estimateHours,
      repeat: task.repeat,
      repeatedFromId: task.id,
      careRecipientId: task.careRecipientId,
      caregiverId: task.caregiverId,
      startDate: task.startDate && task.dueDate ? new Date(task.startDate.getTime() + shift) : null,
      dueDate: new Date(`${due}T00:00:00Z`),
      sortOrder: (last._max.sortOrder ?? 0) + 1,
      createdById: actor.userId,
      assignees: { create: task.assignees.map((a) => ({ userId: a.userId })) },
    },
  });
  await logActivity(next, actor.userId, "CREATED", { to: next.title });
  await recordAudit({ entityType: "WorkTask", entityId: next.id, action: "repeat", actorId: actor.userId, oldValue: task.id, newValue: due });
  return next;
}

// ---- Task templates (Phase 5) ---------------------------------------------------

export async function listTemplates(scope: WorkScope, projectId: string) {
  if (!scope.canEditTasks) return [];
  return db.workTaskTemplate.findMany({ where: { projectId }, orderBy: { title: "asc" } });
}

/** Saves a task (and its subtasks' titles) as a template for its project. */
export async function saveTemplate(actor: WorkActor, taskId: string) {
  requireTeam(actor);
  const task = await findVisibleTask(actor, taskId);
  if (task.parentId) throw new UserFacingError("Save the main task as a template, not a subtask");
  const subtasks = await db.workTask.findMany({ where: { parentId: task.id }, orderBy: { sortOrder: "asc" }, select: { title: true } });
  const template = await db.workTaskTemplate.create({
    data: {
      projectId: task.projectId,
      title: task.title,
      description: task.description,
      priority: task.priority,
      clientVisible: task.clientVisible,
      repeat: task.repeat,
      subtasks: subtasks.map((s) => s.title),
      createdById: actor.userId,
    },
  });
  await recordAudit({ entityType: "WorkProject", entityId: task.projectId, action: "save_template", actorId: actor.userId, newValue: template.title });
  return template;
}

/** A new task (plus subtasks) from a template, due on `dueDate` if given. */
export async function createFromTemplate(actor: WorkActor, templateId: string, opts: { dueDate?: string | null; assigneeIds?: string[] } = {}) {
  requireTeam(actor);
  const template = await db.workTaskTemplate.findUnique({ where: { id: templateId } });
  if (!template) throw new UserFacingError("That template is gone");
  const { task, notifications } = await createTask(actor, {
    projectId: template.projectId,
    title: template.title,
    description: template.description,
    priority: template.priority,
    clientVisible: template.clientVisible,
    repeat: template.repeat,
    dueDate: opts.dueDate ?? null,
    assigneeIds: opts.assigneeIds ?? [],
  });
  for (const title of template.subtasks) {
    await createTask(actor, { projectId: template.projectId, parentId: task.id, title, clientVisible: template.clientVisible });
  }
  return { task, notifications };
}

export async function deleteTemplate(actor: WorkActor, templateId: string) {
  requireTeam(actor);
  const template = await db.workTaskTemplate.findUnique({ where: { id: templateId } });
  if (!template) throw new UserFacingError("That template is already gone");
  if (template.createdById !== actor.userId && !actor.scope.canManageProjects) throw new UserFacingError("Only a manager or whoever saved it can delete a template");
  await db.workTaskTemplate.delete({ where: { id: templateId } });
  await recordAudit({ entityType: "WorkProject", entityId: template.projectId, action: "delete_template", actorId: actor.userId, oldValue: template.title });
}

/**
 * Board drag: puts a task in `status` and renumbers that column in the
 * given order (ids of the column after the drop, the moved task included).
 */
export async function moveTask(actor: WorkActor, taskId: string, status: WorkTaskStatus, orderedIds: string[]) {
  requireTeam(actor);
  const task = await findVisibleTask(actor, taskId);
  if (task.status !== status) await updateTask(actor, taskId, { status });
  const siblings = await db.workTask.findMany({ where: { id: { in: orderedIds }, projectId: task.projectId, parentId: task.parentId }, select: { id: true } });
  const valid = new Set(siblings.map((s) => s.id));
  let order = 0;
  for (const id of orderedIds) {
    if (!valid.has(id)) continue;
    order += 1;
    await db.workTask.update({ where: { id }, data: { sortOrder: order } });
  }
}

export async function setAssignees(actor: WorkActor, taskId: string, userIds: string[]) {
  requireTeam(actor);
  const task = await findVisibleTask(actor, taskId);
  const next = [...new Set(userIds)];
  await assertAssignable(actor, next);
  const current = new Set(task.assignees.map((a) => a.userId));
  const added = next.filter((id) => !current.has(id));
  const removed = [...current].filter((id) => !next.includes(id));
  if (added.length === 0 && removed.length === 0) return { notifications: [] as WorkNotification[] };
  const names = new Map((await db.user.findMany({ where: { id: { in: [...added, ...removed] } }, select: { id: true, name: true } })).map((u) => [u.id, u.name]));
  if (removed.length) await db.workTaskAssignee.deleteMany({ where: { taskId, userId: { in: removed } } });
  if (added.length) await db.workTaskAssignee.createMany({ data: added.map((userId) => ({ taskId, userId })) });
  for (const id of added) await logActivity(task, actor.userId, "ASSIGNED", { to: names.get(id) ?? null });
  for (const id of removed) await logActivity(task, actor.userId, "UNASSIGNED", { from: names.get(id) ?? null });
  await recordAudit({ entityType: "WorkTask", entityId: taskId, action: "update", actorId: actor.userId, field: "assignees", oldValue: [...current], newValue: next });
  const notifications: WorkNotification[] = added
    .filter((id) => id !== actor.userId)
    .map((userId) => ({ userId, type: "WORK_TASK_ASSIGNED", message: assignedMessage(task.title, task.project.name), entityType: "WorkTask", entityId: taskId }));
  return { notifications };
}

export async function deleteTask(actor: WorkActor, taskId: string) {
  requireTeam(actor);
  const task = await findVisibleTask(actor, taskId);
  if (!actor.scope.canManageProjects && task.createdById !== actor.userId) {
    throw new UserFacingError("Only a manager or the person who created it can delete a task");
  }
  // Files that are also in the workspace's Files (a checklist task's folder)
  // stay there: only their link to the task goes, or the delete would
  // cascade them away.
  await db.fileAsset.updateMany({ where: { library: true, OR: [{ workTaskId: taskId }, { workTask: { parentId: taskId } }] }, data: { workTaskId: null } });
  await db.workTask.delete({ where: { id: taskId } });
  await recordAudit({ entityType: "WorkTask", entityId: taskId, action: "delete", actorId: actor.userId, oldValue: task.title });
  return task;
}

// ---- Nudge ----------------------------------------------------------------

/** One nudge per task in this long, so the people on it aren't spammed. */
export const NUDGE_COOLDOWN_MS = 4 * 60 * 60 * 1000;

const nudgeSchema = z.object({ note: z.string().trim().max(500, "Keep the note under 500 characters").optional() });

/**
 * A manager nudges the people on a task that's gone quiet: each gets an
 * in-app notification and an email (unless they turned email off). Logged
 * on the task's activity, team only. Never the manager themselves.
 */
export async function nudgeTask(actor: WorkActor, taskId: string, input: { note?: string } = {}) {
  if (!actor.scope.canManageProjects) throw new UserFacingError("Only managers can nudge");
  const { note } = parse(nudgeSchema, input);
  const task = await findVisibleTask(actor, taskId);
  if (!isOpenStatus(task.status as WorkTaskStatus)) throw new UserFacingError("This task is already finished");
  const recipientIds = task.assignees.map((a) => a.userId).filter((id) => id !== actor.userId);
  if (recipientIds.length === 0) throw new UserFacingError("Assign someone to the task first: there's no one to nudge");

  const last = await db.workTaskActivity.findFirst({ where: { taskId, kind: "NUDGED" }, orderBy: { occurredAt: "desc" }, select: { occurredAt: true } });
  if (last && Date.now() - last.occurredAt.getTime() < NUDGE_COOLDOWN_MS) {
    const mins = Math.max(1, Math.round((Date.now() - last.occurredAt.getTime()) / 60_000));
    const ago = mins < 60 ? `${mins} min` : `${Math.round(mins / 60)} h`;
    throw new UserFacingError(`Already nudged ${ago} ago. You can nudge again after 4 hours.`);
  }

  const [me, people] = await Promise.all([
    db.user.findUnique({ where: { id: actor.userId }, select: { name: true } }),
    db.user.findMany({ where: { id: { in: recipientIds }, active: true }, select: { id: true, name: true } }),
  ]);
  if (people.length === 0) throw new UserFacingError("No one active is assigned to this task");
  const by = me?.name ?? "A manager";
  const message = `${by} nudged you about "${task.title}" in ${task.project.name}${note ? `: ${note}` : ""}`;
  const names = people.map((p) => p.name).join(", ");
  await logActivity(task, actor.userId, "NUDGED", { to: note ? `${names}: "${note}"` : names, clientVisible: false });
  await recordAudit({ entityType: "WorkTask", entityId: taskId, action: "nudge", actorId: actor.userId, newValue: { to: people.map((p) => p.id), note: note ?? null } });
  const notifications: WorkNotification[] = people.map((p) => ({ userId: p.id, type: "WORK_TASK_NUDGED", message, entityType: "WorkTask", entityId: taskId }));
  return { notifications, nudged: people.map((p) => p.name) };
}

// ---- Comments -------------------------------------------------------------

const commentSchema = z.object({
  body: z.string().trim().min(1, "Write something first").max(10_000),
  visibility: z.enum(["INTERNAL", "CLIENT"]),
});

/** Who hears about a comment: assignees, the creator and the project lead — never the author, and never a client-side person for an internal note. */
async function commentRecipients(task: { createdById: string; assignees: { userId: string }[]; project: { leadId: string | null } }, internal: boolean) {
  const ids = new Set([task.createdById, ...task.assignees.map((a) => a.userId), ...(task.project.leadId ? [task.project.leadId] : [])]);
  if (!internal) return [...ids];
  const team = new Set((await db.user.findMany({ where: { id: { in: [...ids] } }, select: { id: true, role: true, assignedFromUserId: true } }))
    .filter((u) => u.role !== "CLIENT" && u.role !== "CAREGIVER")
    .map((u) => u.id));
  return [...ids].filter((id) => team.has(id));
}

export async function addComment(actor: WorkActor, taskId: string, input: { body: string; visibility?: "INTERNAL" | "CLIENT" }) {
  if (!actor.scope.canComment) throw new UserFacingError("You can't comment here");
  // Client-side people can only write client comments.
  const data = parse(commentSchema, { body: input.body, visibility: actor.scope.canSeeInternal ? (input.visibility ?? "INTERNAL") : "CLIENT" });
  const task = await findVisibleTask(actor, taskId);
  const comment = await db.workTaskComment.create({ data: { taskId, authorId: actor.userId, body: data.body, visibility: data.visibility } });
  await logActivity(task, actor.userId, "COMMENTED", { clientVisible: task.clientVisible && data.visibility === "CLIENT" });
  let recipients = await commentRecipients(task, data.visibility === "INTERNAL");
  if (actor.orgKind === "TASKS" && data.visibility === "INTERNAL") {
    // In a client's workspace, the client's own people are client-side
    // whatever their role: only linked accounts hear internal notes.
    const linked = new Set((await db.user.findMany({ where: { id: { in: recipients }, assignedFromUserId: { not: null } }, select: { id: true } })).map((u) => u.id));
    recipients = recipients.filter((id) => linked.has(id));
  }
  const notifications: WorkNotification[] = recipients
    .filter((id) => id !== actor.userId)
    .map((userId) => ({ userId, type: "WORK_TASK_COMMENTED", message: `New comment on "${task.title}"`, entityType: "WorkTask", entityId: taskId }));
  return { comment, notifications };
}

export async function deleteComment(actor: WorkActor, commentId: string) {
  const comment = await db.workTaskComment.findUnique({ where: { id: commentId } });
  if (!comment) throw new UserFacingError("That comment is already gone");
  if (comment.authorId !== actor.userId && !actor.scope.canManageProjects) throw new UserFacingError("You can only delete your own comments");
  await findVisibleTask(actor, comment.taskId);
  await db.workTaskComment.delete({ where: { id: commentId } });
  await recordAudit({ entityType: "WorkTask", entityId: comment.taskId, action: "delete_comment", actorId: actor.userId, oldValue: comment.body.slice(0, 200) });
}

// ---- Client requests ------------------------------------------------------

const requestSchema = z.object({
  projectId: z.string().min(1, "Pick a project"),
  title: z.string().trim().min(1, "Say what you need").max(500),
  details: optionalText,
  dueDate: optionalDate,
});

export type RequestInput = z.input<typeof requestSchema>;

export async function requestTask(actor: WorkActor, input: RequestInput) {
  if (!actor.scope.canRequestTasks) throw new UserFacingError("Only clients can request tasks");
  const data = parse(requestSchema, input);
  const project = await db.workProject.findFirst({ where: { id: data.projectId, ...projectWhere(actor.scope), status: { in: ["ACTIVE", "ON_HOLD"] } } });
  if (!project) throw new UserFacingError("Pick one of your active projects");
  const last = await db.workTask.aggregate({ where: { projectId: project.id, parentId: null }, _max: { sortOrder: true } });
  const task = await db.workTask.create({
    data: {
      projectId: project.id,
      title: data.title,
      description: data.details,
      dueDate: data.dueDate ?? null,
      clientVisible: true,
      isClientRequest: true,
      sortOrder: (last._max.sortOrder ?? 0) + 1,
      createdById: actor.userId,
    },
  });
  await logActivity(task, actor.userId, "REQUESTED", { to: task.title });
  await recordAudit({ entityType: "WorkTask", entityId: task.id, action: "request", actorId: actor.userId, newValue: task.title });
  // It waits in the approval queue (approvedAt null) until a manager accepts or declines it.
  // The project lead hears about it; with no lead, every manager on the team.
  const recipients = project.leadId
    ? [project.leadId]
    : (await db.user.findMany({
        where: {
          active: true,
          isSupport: false,
          role: { in: ["OWNER", "ADMIN", "MANAGER"] },
          ...(actor.orgKind === "TASKS" ? { assignedFromUserId: { not: null } } : {}),
        },
        select: { id: true },
      })).map((u) => u.id);
  const notifications: WorkNotification[] = recipients.map((userId) => ({
    userId,
    type: "WORK_TASK_REQUESTED",
    message: `New request to approve in ${project.name}: "${task.title}"`,
    entityType: "WorkTask",
    entityId: task.id,
  }));
  return { task, notifications };
}

/** A client request no manager has accepted or declined yet. */
export function isPendingRequest(task: { isClientRequest: boolean; approvedAt: Date | null; status: string }) {
  return task.isClientRequest && !task.approvedAt && task.status !== "CANCELLED";
}

/** The approval queue: client requests waiting on a manager, oldest first. */
export async function listPendingRequests(scope: WorkScope) {
  if (!scope.canManageProjects) return [];
  return db.workTask.findMany({
    where: { isClientRequest: true, approvedAt: null, status: { not: "CANCELLED" } },
    orderBy: { createdAt: "asc" },
    select: {
      id: true,
      title: true,
      description: true,
      dueDate: true,
      createdAt: true,
      createdBy: { select: { name: true } },
      project: { select: { id: true, name: true, color: true } },
    },
  });
}

/** Accepts a client's request: it joins the project's normal work, optionally with people on it. */
export async function approveRequest(actor: WorkActor, taskId: string, opts: { assigneeIds?: string[] } = {}) {
  requireManager(actor);
  const task = await findVisibleTask(actor, taskId);
  if (!isPendingRequest(task)) throw new UserFacingError("That request isn't waiting for approval");
  const updated = await db.workTask.update({ where: { id: taskId }, data: { approvedAt: new Date() } });
  await logActivity(updated, actor.userId, "APPROVED", { to: task.title });
  await recordAudit({ entityType: "WorkTask", entityId: taskId, action: "approve_request", actorId: actor.userId, newValue: task.title });
  const notifications: WorkNotification[] =
    task.createdById === actor.userId
      ? []
      : [{ userId: task.createdById, type: "WORK_TASK_COMMENTED", message: `Your request "${task.title}" was accepted`, entityType: "WorkTask", entityId: taskId }];
  if (opts.assigneeIds?.length) notifications.push(...(await setAssignees(actor, taskId, opts.assigneeIds)).notifications);
  return { notifications };
}

export async function declineRequest(actor: WorkActor, taskId: string, reason: string) {
  requireManager(actor);
  const why = reason.trim();
  if (!why) throw new UserFacingError("Tell the client why");
  const task = await findVisibleTask(actor, taskId);
  if (!task.isClientRequest) throw new UserFacingError("Only client requests can be declined");
  const updated = await db.workTask.update({ where: { id: taskId }, data: { status: "CANCELLED", declineReason: why, completedAt: null, completedById: null } });
  await logActivity(updated, actor.userId, "DECLINED", { from: task.status, to: why });
  await recordAudit({ entityType: "WorkTask", entityId: taskId, action: "decline_request", actorId: actor.userId, newValue: why });
  const notifications: WorkNotification[] =
    task.createdById === actor.userId
      ? []
      : [{ userId: task.createdById, type: "WORK_TASK_COMMENTED", message: `Your request "${task.title}" was declined: ${why}`, entityType: "WorkTask", entityId: taskId }];
  return { notifications };
}

// ---- End-of-day lines (Phase 5) ------------------------------------------------

/**
 * An update written on the task itself (docs/task-updates-plan.md): what was
 * done, optionally finishing the task or moving its status. Posted as a
 * REPORTED activity (the client sees it when shared and the task is visible
 * to them); the caller adds it to the person's end-of-day report.
 */
export async function postUpdate(
  actor: WorkActor,
  taskId: string,
  input: { text: string; shareWithClient?: boolean; status?: WorkTaskStatus | null; complete?: boolean }
) {
  requireTeam(actor);
  const text = input.text.trim();
  if (!text) throw new UserFacingError("Say what you did");
  if (text.length > 4000) throw new UserFacingError("Keep the update under 4,000 characters");
  const before = await findVisibleTask(actor, taskId);
  const target = input.complete ? "DONE" : (input.status ?? before.status);
  if (target !== before.status) await updateTask(actor, taskId, { status: target });
  // Only something the client can see at all is shared: the task and its project both visible to them.
  const shared = before.clientVisible && before.project.clientVisible && input.shareWithClient !== false;
  await logActivity(before, actor.userId, "REPORTED", { to: text, clientVisible: shared });
  return {
    task: { id: before.id, title: before.title, clientVisible: before.clientVisible, parentId: before.parentId },
    statusBefore: before.status as WorkTaskStatus,
    statusAfter: target as WorkTaskStatus,
    shared,
  };
}

/** What someone reported doing on the task in their end-of-day report; shown on the client's day card when shared. */
export async function recordReport(actor: WorkActor, taskId: string, text: string, shareWithClient: boolean) {
  requireTeam(actor);
  const task = await findVisibleTask(actor, taskId);
  await logActivity(task, actor.userId, "REPORTED", { to: text.slice(0, 4000), clientVisible: task.clientVisible && shareWithClient });
}

// ---- Files ----------------------------------------------------------------

/** Who may attach a file: the team, or a client on a task they can see. */
export async function assertCanAttach(actor: WorkActor, taskId: string) {
  if (actor.scope.side === "none") throw new UserFacingError("You can't add files here");
  return findVisibleTask(actor, taskId);
}

export async function recordFileAdded(actor: WorkActor, task: { id: string; projectId: string; clientVisible: boolean }, fileName: string) {
  await logActivity(task, actor.userId, "FILE_ADDED", { to: fileName });
}
