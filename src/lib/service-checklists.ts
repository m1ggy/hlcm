import { z } from "zod";
import { db, runAsTenant, tenantDb } from "@/lib/db";
import { getOrgBySlug } from "@/lib/tenant";
import { DEFAULT_TIMEZONE } from "@/lib/time-entries";
import { recordAudit } from "@/lib/audit";
import { UserFacingError } from "@/lib/user-facing-error";
import { MAX_CHECKLIST_ITEMS, NO_MOVEMENT_WORKING_DAYS, addDays, checklistProgress, parseOutline, workingDaysBetween, type ChecklistRow, type OutlineItem } from "@/lib/checklist-outline";
import { RETIRED_STARTER_NAMES, STARTER_CHECKLISTS, starterTaskFolders } from "@/lib/checklist-starters";
import { isOverdue, type WorkTaskStatus } from "@/lib/work";
import { LIBRARY_ID, cleanFolderName, makeChecklistFolders, removeChecklistFolders } from "@/lib/file-folders";
import {
  checklistAccess,
  checklistAccessBySlug,
  checklistCompletionAudience,
  checklistWorkspaces,
  workspacesForClient,
  homeUserIdOfLinked,
  workspaceTeam,
  type AssignmentActor,
} from "@/lib/workspace-assignments";
import type { WorkNotification } from "@/lib/work-service";

// Service checklists (docs/service-checklists-plan.md, Phase 1).
//
// - Templates live in the managing company's workspace (CTK): a name and an
//   ordered list of items, each with an optional section and due offset.
// - "Add checklist" turns one into a client-visible project in a client's
//   workspace, one task per item, created as the adder's linked account there.
// - Finishing one of those tasks tells the managing company's managers who
//   did it, in their own workspace, and the client's owner in theirs.
//
// No session or Next.js imports: server actions in
// src/lib/actions/service-checklists.ts pass the actor, and tests call these
// directly.

const MANAGERS = ["OWNER", "ADMIN", "DEVELOPER", "MANAGER"];

export type TemplateActor = { userId: string; role: string };

function requireTemplateManager(actor: TemplateActor) {
  if (!MANAGERS.includes(actor.role)) throw new UserFacingError("Only managers can change service checklists");
}

function parse<T extends z.ZodTypeAny>(schema: T, input: unknown): z.output<T> {
  const result = schema.safeParse(input);
  if (!result.success) throw new UserFacingError(result.error.issues[0]?.message ?? "Check the form and try again");
  return result.data;
}

function outlineItems(outline: string): OutlineItem[] {
  const { items, errors } = parseOutline(outline);
  if (errors.length) throw new UserFacingError(errors[0]);
  if (items.length === 0) throw new UserFacingError("Add at least one item");
  return items;
}

export const MAX_TASK_FOLDERS = 10;

// The editor's form sends items as a list; the starter checklists and older
// callers still send the text outline. Either becomes the same rows.
const itemSchema = z.object({
  section: z
    .string()
    .max(200, "Keep a section name under 200 characters")
    .nullable()
    .optional()
    .transform((s) => (s?.trim() ? s.trim() : null)),
  title: z.string().trim().min(1, "Every task needs a name").max(500, "Keep a task under 500 characters"),
  description: z
    .string()
    .max(4000, "Keep a task's details under 4,000 characters")
    .nullable()
    .optional()
    .transform((s) => (s?.trim() ? s.trim() : null)),
  dueOffsetDays: z.number().int().min(0, "Due days can't be negative").max(999, "Due days go up to 999").nullable().optional().transform((n) => n ?? null),
  /** Template folder names the task's uploads can land in (first = default). */
  folders: z
    .array(z.string().max(200))
    .max(MAX_TASK_FOLDERS, `A task can go to up to ${MAX_TASK_FOLDERS} folders`)
    .optional()
    .transform((list) => (list ?? []).map((n) => n.trim()).filter(Boolean)),
  /** The task can't be marked done until a file is added to it or its folders. */
  needsFile: z.boolean().optional().transform((b) => b ?? false),
});
const itemsSchema = z.array(itemSchema).max(MAX_CHECKLIST_ITEMS, `A checklist can have up to ${MAX_CHECKLIST_ITEMS} items`);

type ItemRow = OutlineItem & { folders?: string[]; needsFile?: boolean };

/** Keeps each item's folders that are among the template's (by name, ignoring case), once each, in order. */
function linkItemFolders<T extends ItemRow>(items: T[], folders: ChecklistFolder[]): T[] {
  const byName = new Map(folders.map((f) => [f.name.toLowerCase(), f.name]));
  return items.map((i) => ({ ...i, folders: [...new Set((i.folders ?? []).map((n) => byName.get(n.toLowerCase())).filter((n): n is string => Boolean(n)))] }));
}

function templateItems(input: { outline?: string; items?: unknown }): ItemRow[] | null {
  if (input.items !== undefined) {
    const items = parse(itemsSchema, input.items);
    if (items.length === 0) throw new UserFacingError("Add at least one task");
    return items;
  }
  return input.outline !== undefined ? outlineItems(input.outline) : null;
}

export type TemplateItemInput = z.input<typeof itemSchema>;

// ---- Premade folders --------------------------------------------------------
// A template's folders are made in the client's Files when it's added, inside
// a folder named after the checklist. Stored as JSON on the template.

export const MAX_CHECKLIST_FOLDERS = 50;
export type ChecklistFolder = { name: string; description: string | null };

const folderSchema = z.object({
  name: z.string().transform((n, ctx) => {
    try {
      return cleanFolderName(n);
    } catch (e) {
      ctx.addIssue({ code: "custom", message: e instanceof Error ? e.message : "Check the folder names" });
      return z.NEVER;
    }
  }),
  description: z
    .string()
    .max(500, "Keep what goes in a folder under 500 characters")
    .nullable()
    .optional()
    .transform((s) => (s?.trim() ? s.trim() : null)),
});
const foldersSchema = z
  .array(folderSchema)
  .max(MAX_CHECKLIST_FOLDERS, `A checklist can have up to ${MAX_CHECKLIST_FOLDERS} folders`)
  .superRefine((list, ctx) => {
    const seen = new Set<string>();
    for (const f of list) {
      const key = f.name.toLowerCase();
      if (seen.has(key)) ctx.addIssue({ code: "custom", message: `There are two folders called "${f.name}"` });
      seen.add(key);
    }
  });

export type TemplateFolderInput = z.input<typeof folderSchema>;

/** A template's stored folders, tolerating anything odd in the JSON. */
export function templateFolders(raw: unknown): ChecklistFolder[] {
  const r = foldersSchema.safeParse(raw);
  return r.success ? r.data : [];
}

// ---- Templates (the managing company's workspace) -------------------------

export async function listChecklistTemplates(opts: { includeInactive?: boolean } = {}) {
  const rows = await db.workChecklistTemplate.findMany({
    where: opts.includeInactive ? {} : { active: true },
    orderBy: [{ active: "desc" }, { name: "asc" }],
    select: { id: true, name: true, description: true, active: true, updatedAt: true, folders: true, items: { orderBy: { sortOrder: "asc" }, select: { id: true, section: true, title: true, dueOffsetDays: true, folders: true, needsFile: true } } },
  });
  return rows.map((r) => ({ ...r, folders: templateFolders(r.folders) }));
}

export async function getChecklistTemplate(id: string) {
  const t = await db.workChecklistTemplate.findUnique({
    where: { id },
    include: { items: { orderBy: { sortOrder: "asc" } } },
  });
  return t && { ...t, folders: templateFolders(t.folders) };
}

const templateSchema = z.object({
  name: z.string().trim().min(1, "Give the checklist a name").max(200),
  description: z
    .string()
    .max(2000)
    .optional()
    .nullable()
    .transform((s) => (s?.trim() ? s.trim() : null)),
  outline: z.string().max(100_000).optional(),
});

export async function createChecklistTemplate(
  actor: TemplateActor,
  input: z.input<typeof templateSchema> & { items?: TemplateItemInput[]; folders?: TemplateFolderInput[] }
) {
  requireTemplateManager(actor);
  const data = parse(templateSchema, input);
  const items = templateItems(input);
  if (!items) throw new UserFacingError("Add at least one task");
  const folders = parse(foldersSchema, input.folders ?? []);
  const linked = linkItemFolders(items, folders);
  const template = await db.$transaction(async (tx) => {
    const t = await tx.workChecklistTemplate.create({ data: { name: data.name, description: data.description, folders, createdById: actor.userId } });
    await tx.workChecklistItemTemplate.createMany({ data: linked.map((item, i) => ({ ...item, templateId: t.id, sortOrder: i + 1 })) });
    return t;
  });
  await recordAudit({ entityType: "WorkChecklistTemplate", entityId: template.id, action: "create", actorId: actor.userId, newValue: { name: template.name, items: items.length, folders: folders.length } });
  return template;
}

export async function updateChecklistTemplate(
  actor: TemplateActor,
  id: string,
  input: { name?: string; description?: string | null; outline?: string; items?: TemplateItemInput[]; folders?: TemplateFolderInput[]; active?: boolean }
) {
  requireTemplateManager(actor);
  const before = await db.workChecklistTemplate.findUnique({ where: { id }, include: { _count: { select: { items: true } } } });
  if (!before) throw new UserFacingError("That checklist doesn't exist");
  const data = parse(templateSchema.partial(), input);
  const items = templateItems(input);
  const folders = input.folders !== undefined ? parse(foldersSchema, input.folders) : undefined;
  await db.$transaction(async (tx) => {
    await tx.workChecklistTemplate.update({
      where: { id },
      data: {
        ...(data.name !== undefined && { name: data.name }),
        ...(data.description !== undefined && { description: data.description }),
        ...(input.active !== undefined && { active: input.active }),
        ...(folders !== undefined && { folders }),
      },
    });
    if (items) {
      // Projects already made from it keep their own tasks: only new checklists change.
      await tx.workChecklistItemTemplate.deleteMany({ where: { templateId: id } });
      const linked = linkItemFolders(items, folders ?? templateFolders(before.folders));
      await tx.workChecklistItemTemplate.createMany({ data: linked.map((item, i) => ({ ...item, templateId: id, sortOrder: i + 1 })) });
    }
  });
  await recordAudit({
    entityType: "WorkChecklistTemplate",
    entityId: id,
    action: "update",
    actorId: actor.userId,
    oldValue: { name: before.name, active: before.active, items: before._count.items, folders: templateFolders(before.folders).length },
    newValue: {
      name: data.name ?? before.name,
      active: input.active ?? before.active,
      items: items?.length ?? before._count.items,
      folders: (folders ?? templateFolders(before.folders)).length,
    },
  });
}

export async function deleteChecklistTemplate(actor: TemplateActor, id: string) {
  requireTemplateManager(actor);
  const t = await db.workChecklistTemplate.findUnique({ where: { id } });
  if (!t) throw new UserFacingError("That checklist is already gone");
  await db.workChecklistTemplate.delete({ where: { id } });
  await recordAudit({ entityType: "WorkChecklistTemplate", entityId: id, action: "delete", actorId: actor.userId, oldValue: t.name });
}

/**
 * Adds the starter checklists this workspace doesn't have yet (by name), and
 * gives a starter it already has its folders if it has none yet.
 */
export async function addStarterChecklists(actor: TemplateActor) {
  requireTemplateManager(actor);
  const have = new Map(
    (await db.workChecklistTemplate.findMany({ select: { id: true, name: true, folders: true, items: { select: { id: true, title: true, folders: true } } } })).map((t) => [
      t.name.toLowerCase(),
      t,
    ])
  );
  const added: string[] = [];
  for (const s of STARTER_CHECKLISTS) {
    const existing = have.get(s.name.toLowerCase());
    if (existing) {
      // An older copy: give it the folders, and link its unlinked tasks, without touching anything else.
      let changed = false;
      if (s.folders?.length && templateFolders(existing.folders).length === 0) {
        await updateChecklistTemplate(actor, existing.id, { folders: s.folders });
        changed = true;
      }
      const folderNames = new Set((s.folders ?? []).map((f) => f.name));
      for (const item of existing.items) {
        const wanted = starterTaskFolders(s, item.title).filter((f) => folderNames.has(f));
        // Unlinked, or linked only to some of the starter's folders (an older
        // copy): link it to all of them. Anything changed by hand stays.
        if (wanted.length <= item.folders.length || !item.folders.every((f) => wanted.includes(f))) continue;
        await db.workChecklistItemTemplate.update({ where: { id: item.id }, data: { folders: wanted } });
        changed = true;
      }
      if (changed) added.push(`${s.name} folders`);
      continue;
    }
    const items = parseOutline(s.outline).items.map((i) => ({ ...i, folders: starterTaskFolders(s, i.title) }));
    await createChecklistTemplate(actor, { name: s.name, description: s.description, items, folders: s.folders });
    added.push(s.name);
  }
  // The older CILA starters are replaced by the new ones: turn them off so the
  // "Add checklist" picker doesn't offer both. Checklists already added to
  // clients are copies and stay as they are.
  if (added.length) {
    await db.workChecklistTemplate.updateMany({ where: { name: { in: RETIRED_STARTER_NAMES }, active: true }, data: { active: false } });
  }
  return added;
}

// ---- Adding a checklist to a client's workspace -----------------------------

const addSchema = z.object({
  orgId: z.string().min(1),
  templateId: z.string().min(1, "Pick a checklist"),
  /** Template items to include (untick what isn't in the client's agreement). Omitted = all. */
  itemIds: z.array(z.string()).max(500).optional(),
  /** Home accounts of the people to assign every item to. */
  assigneeHomeUserIds: z.array(z.string()).max(50).default([]),
  startDate: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, "Use a date like 2026-12-11")
    .optional()
    .nullable()
    .or(z.literal("").transform(() => null)),
  name: z.string().trim().max(200).optional().nullable(),
  /** Make the template's folders in the client's Files. Default: yes. */
  makeFolders: z.boolean().default(true),
});

export type AddChecklistInput = z.input<typeof addSchema>;

/**
 * Makes a client-visible project in the client's workspace from a template,
 * one task per included item, as the adder's linked account there. Returns
 * the project and the assignment notifications to send (in that workspace).
 */
export async function addChecklistToWorkspace(actor: AssignmentActor, input: AddChecklistInput) {
  const data = parse(addSchema, input);
  const access = await checklistAccess(actor, data.orgId);
  const { org } = access;
  if (!access.myLinkedUserId) throw new UserFacingError(`Assign yourself to ${org.name} first: the checklist is added as you there`);
  const creatorId = access.myLinkedUserId;

  const template = await tenantDb(actor.orgId).workChecklistTemplate.findUnique({
    where: { id: data.templateId },
    include: { items: { orderBy: { sortOrder: "asc" } } },
  });
  if (!template || !template.active) throw new UserFacingError("That checklist isn't available");
  const wanted = data.itemIds ? new Set(data.itemIds) : null;
  const items = template.items.filter((i) => !wanted || wanted.has(i.id));
  if (items.length === 0) throw new UserFacingError("Keep at least one item");

  const team = await workspaceTeam(org.id);
  const byHome = new Map(team.map((t) => [t.homeUserId, t]));
  const assignees = [...new Set(data.assigneeHomeUserIds)].map((id) => {
    const person = byHome.get(id);
    if (!person) throw new UserFacingError(`Pick people assigned to ${org.name}`);
    return person;
  });

  const start = data.startDate || null;
  const due = (offset: number | null) => (start && offset != null ? new Date(`${addDays(start, offset)}T00:00:00Z`) : null);
  const lastDue = items.reduce<Date | null>((max, i) => {
    const d = due(i.dueOffsetDays);
    return d && (!max || d > max) ? d : max;
  }, null);
  const projectName = data.name?.trim() || template.name;
  const folders = data.makeFolders ? templateFolders(template.folders) : [];

  const result = await runAsTenant(org, async () => {
    const created = await db.$transaction(async (tx) => {
      const project = await tx.workProject.create({
        data: {
          name: projectName,
          description: template.description,
          color: "teal",
          clientVisible: true,
          checklistName: template.name,
          startDate: start ? new Date(`${start}T00:00:00Z`) : null,
          dueDate: lastDue,
          createdById: creatorId,
        },
      });
      // Premade folders, in the same transaction: all or nothing. Made
      // first so each task can point at its folders.
      let folderResult: Awaited<ReturnType<typeof makeChecklistFolders>> | null = null;
      if (folders.length) {
        folderResult = await makeChecklistFolders(tx, projectName, folders, creatorId);
        // Only one it made is its own (removed with it while empty): a folder
        // of that name someone made by hand stays theirs. A second copy of a
        // checklist gets a folder of its own, "Name (2)".
        if (folderResult.createdRoot) await tx.workProject.update({ where: { id: project.id }, data: { checklistFolderId: folderResult.rootId } });
      }
      const taskIds: string[] = [];
      for (const [i, item] of items.entries()) {
        const task = await tx.workTask.create({
          data: {
            projectId: project.id,
            title: item.title,
            description: item.description,
            section: item.section,
            folderIds: item.folders.map((n) => folderResult?.ids[n.toLowerCase()]).filter((id): id is string => Boolean(id)),
            needsFile: item.needsFile,
            dueDate: due(item.dueOffsetDays),
            clientVisible: true,
            sortOrder: i + 1,
            createdById: creatorId,
            assignees: { create: assignees.map((a) => ({ userId: a.linkedUserId })) },
          },
          select: { id: true },
        });
        taskIds.push(task.id);
      }
      return { project, taskIds, folderResult };
    });
    if (created.folderResult?.created) {
      await recordAudit({
        entityType: "WorkspaceLibrary",
        entityId: LIBRARY_ID,
        action: "create_folder",
        actorId: creatorId,
        field: "folder",
        newValue: `${created.folderResult.rootName}: ${created.folderResult.created} folder${created.folderResult.created === 1 ? "" : "s"} from the checklist`,
      });
    }
    await recordAudit({
      entityType: "WorkProject",
      entityId: created.project.id,
      action: "add_checklist",
      actorId: creatorId,
      newValue: { checklist: template.name, items: items.length, folders: folders.length, assignees: assignees.map((a) => a.name), startDate: start },
    });
    return created;
  });

  await recordAudit({
    entityType: "WorkspaceChecklist",
    entityId: result.project.id,
    action: "add_checklist",
    actorId: actor.userId,
    newValue: { workspace: org.name, checklist: template.name, items: items.length, assignees: assignees.map((a) => a.name) },
  });

  const notifications: WorkNotification[] = assignees
    .filter((a) => a.linkedUserId !== creatorId)
    .map((a) => ({
      userId: a.linkedUserId,
      type: "WORK_TASK_ASSIGNED",
      message: `You were assigned ${items.length} ${items.length === 1 ? "item" : "items"} in the "${projectName}" checklist (${org.name})`,
      entityType: "WorkTask",
      entityId: result.taskIds[0],
    }));
  return {
    project: { id: result.project.id, name: projectName },
    org,
    creatorId,
    notifications,
    itemCount: items.length,
    folderCount: result.folderResult ? folders.length : 0,
  };
}

// ---- Removing a checklist that hasn't started -------------------------------

/**
 * Whether anyone has started on a checklist: a task moved off To do, or any
 * update, comment, file or time on its tasks. Until then it can be removed
 * (added by mistake, or the wrong one); after, it stays.
 */
async function checklistStarted(orgId: string, projectId: string) {
  const t = tenantDb(orgId);
  const onTasks = { task: { projectId } };
  const [moved, comments, files, time, activity] = await Promise.all([
    t.workTask.count({ where: { projectId, status: { not: "TODO" } } }),
    t.workTaskComment.count({ where: onTasks }),
    t.fileAsset.count({ where: { workTask: { projectId } } }),
    t.taskTimeEntry.count({ where: { workTask: { projectId } } }),
    t.workTaskActivity.count({ where: { projectId, kind: { in: ["STATUS_CHANGED", "COMMENTED", "FILE_ADDED", "REPORTED", "APPROVED"] } } }),
  ]);
  return moved + comments + files + time + activity > 0;
}

/**
 * Removes a checklist from a client workspace, with all its tasks, while
 * nobody has started on it. Managers and that workspace's account managers.
 */
export async function removeWorkspaceChecklist(actor: AssignmentActor, orgId: string, projectId: string) {
  const { org, myLinkedUserId } = await checklistAccess(actor, orgId);
  const t = tenantDb(org.id);
  const project = await t.workProject.findFirst({ where: { id: projectId, checklistName: { not: null } }, select: { id: true, name: true, checklistName: true, checklistFolderId: true } });
  if (!project) throw new UserFacingError("That checklist wasn't found");
  if (await checklistStarted(org.id, project.id)) {
    throw new UserFacingError("Work has started on this checklist, so it can't be removed. Set it to On hold or Done instead.");
  }
  const taskIds = (await t.workTask.findMany({ where: { projectId: project.id }, select: { id: true } })).map((x) => x.id);
  const foldersRemoved = await runAsTenant(org, async () => {
    const gone = await db.$transaction(async (tx) => {
      // The "you were assigned" notices point at its tasks.
      await tx.notification.deleteMany({ where: { entityType: "WorkTask", entityId: { in: taskIds } } });
      await tx.workProject.delete({ where: { id: project.id } });
      // Its premade folders go too, unless someone has put a file in them.
      return project.checklistFolderId ? removeChecklistFolders(tx, project.checklistFolderId) : false;
    });
    if (myLinkedUserId) {
      await recordAudit({ entityType: "WorkProject", entityId: project.id, action: "remove_checklist", actorId: myLinkedUserId, oldValue: { name: project.name, items: taskIds.length, foldersRemoved: gone } });
    }
    return gone;
  });
  await recordAudit({
    entityType: "WorkspaceChecklist",
    entityId: project.id,
    action: "remove_checklist",
    actorId: actor.userId,
    oldValue: { workspace: org.name, name: project.name, checklist: project.checklistName, items: taskIds.length },
  });
  return { name: project.name, foldersRemoved, foldersKept: Boolean(project.checklistFolderId) && !foldersRemoved };
}

// ---- Reading checklists from the managing company ---------------------------

/** A completion instant as the workspace's calendar day. */
export function dayIn(d: Date, timeZone: string) {
  return new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(d);
}

function todayIn(timeZone: string) {
  return dayIn(new Date(), timeZone);
}

async function orgTimeZone(slug: string) {
  return (await getOrgBySlug(slug))?.timezone || DEFAULT_TIMEZONE;
}

/** The checklist projects in a client workspace, with progress, for the Client workspaces page. */
export async function listWorkspaceChecklists(actor: AssignmentActor, orgId: string) {
  const { org, myLinkedUserId } = await checklistAccess(actor, orgId);
  const t = tenantDb(org.id);
  const [projects, timeZone] = await Promise.all([
    t.workProject.findMany({
      where: { checklistName: { not: null }, status: { not: "ARCHIVED" } },
      orderBy: { createdAt: "desc" },
      select: {
        id: true,
        name: true,
        checklistName: true,
        status: true,
        createdAt: true,
        tasks: {
          where: { parentId: null },
          select: { status: true, dueDate: true, completedAt: true, completedBy: { select: { name: true } } },
        },
      },
    }),
    orgTimeZone(org.slug),
  ]);
  const today = todayIn(timeZone);
  const started = await Promise.all(projects.map((p) => checklistStarted(org.id, p.id)));
  return {
    org,
    canOpen: Boolean(myLinkedUserId),
    checklists: projects.map((p, i) => {
      const last = p.tasks.filter((x) => x.status === "DONE" && x.completedAt).sort((a, b) => b.completedAt!.getTime() - a.completedAt!.getTime())[0];
      return {
        id: p.id,
        name: p.name,
        checklistName: p.checklistName,
        status: p.status,
        ...checklistProgress(p.tasks),
        overdue: p.tasks.filter((x) => isOverdue({ status: x.status as WorkTaskStatus, dueDate: x.dueDate }, today)).length,
        lastCompleted: last ? { day: dayIn(last.completedAt!, timeZone), by: last.completedBy?.name ?? null } : null,
        /** Nobody has started on it, so it can still be removed. */
        removable: !started[i],
      };
    }),
  };
}

/** One checklist in a client workspace, read from the managing company (read-only there). */
export async function getWorkspaceChecklist(actor: AssignmentActor, slug: string, projectId: string) {
  const { org, myLinkedUserId } = await checklistAccessBySlug(actor, slug);
  const t = tenantDb(org.id);
  const project = await t.workProject.findFirst({ where: { id: projectId, checklistName: { not: null } } });
  if (!project) return null;
  const [tasks, timeZone] = await Promise.all([
    t.workTask.findMany({
      where: { projectId, parentId: null },
      orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }],
      select: {
        id: true,
        title: true,
        description: true,
        section: true,
        status: true,
        dueDate: true,
        completedAt: true,
        clientVisible: true,
        completedBy: { select: { name: true } },
        assignees: { select: { user: { select: { id: true, name: true } } } },
        _count: { select: { files: { where: { deletedAt: null } } } },
      },
    }),
    orgTimeZone(org.slug),
  ]);
  const rows: ChecklistRow[] = tasks.map((x) => ({
    id: x.id,
    title: x.title,
    description: x.description,
    section: x.section,
    status: x.status as WorkTaskStatus,
    dueDate: x.dueDate ? x.dueDate.toISOString().slice(0, 10) : null,
    completedDay: x.status === "DONE" && x.completedAt ? dayIn(x.completedAt, timeZone) : null,
    completedBy: x.status === "DONE" ? (x.completedBy?.name ?? null) : null,
    assignees: x.assignees.map((a) => a.user),
    fileCount: x._count.files,
    clientVisible: x.clientVisible,
  }));
  return { org, canOpen: Boolean(myLinkedUserId), project: { id: project.id, name: project.name, checklistName: project.checklistName, description: project.description }, rows, today: todayIn(timeZone) };
}

// ---- Named completion notices ----------------------------------------------

/**
 * A checklist task was just finished in the current workspace by `actorId`:
 * the managing company's managers hear it by name in their own workspace,
 * and — when the client can see the task — the client's owner in theirs.
 * FYI notices (the bell, then the evening digest), never emailed one by one.
 * Never the person who finished it.
 */
export async function notifyChecklistCompletion(
  task: { id: string; title: string; clientVisible: boolean; project: { id: string; name: string; clientVisible: boolean } },
  actorId: string,
  orgId: string
) {
  const [actor, audience] = await Promise.all([
    db.user.findUnique({ where: { id: actorId }, select: { name: true } }),
    checklistCompletionAudience(orgId),
  ]);
  if (!audience) return { home: 0, client: 0 };
  const by = actor?.name ?? "Someone";
  const actorHome = await homeUserIdOfLinked(actorId);

  const homeIds = audience.homeUserIds.filter((id) => id !== actorHome);
  if (homeIds.length) {
    const message = `${by} completed "${task.title}" — ${audience.workspace.name} · ${task.project.name}`;
    const entityId = `${audience.workspace.slug}:${task.project.id}:${task.id}`;
    await runAsTenant(audience.home, () =>
      db.notification.createMany({ data: homeIds.map((userId) => ({ userId, type: "WORK_TASK_COMPLETED" as const, message, entityType: "ClientChecklist", entityId })) })
    );
  }

  let client = 0;
  if (task.clientVisible && task.project.clientVisible) {
    const owners = await db.user.findMany({
      where: { id: { not: actorId }, role: "OWNER", active: true, assignedFromUserId: null },
      select: { id: true },
    });
    if (owners.length) {
      const message = `${by} completed "${task.title}" in ${task.project.name}`;
      await db.notification.createMany({ data: owners.map((o) => ({ userId: o.id, type: "WORK_TASK_COMPLETED" as const, message, entityType: "WorkTask", entityId: task.id })) });
      client = owners.length;
    }
  }
  return { home: homeIds.length, client };
}

// ---- Client progress (Phase 2b) ---------------------------------------------

export type ChecklistSummary = {
  workspace: { id: string; slug: string; name: string };
  projectId: string;
  name: string;
  status: string;
  done: number;
  total: number;
  pct: number;
  completedThisWeek: number;
  overdue: number;
  /** Started (not "to do") open items with no activity for NO_MOVEMENT_WORKING_DAYS+ working days. */
  noMovement: number;
  lastUpdate: { at: Date; day: string; by: string | null } | null;
};

const MOVEMENT_KINDS = ["STATUS_CHANGED", "REPORTED", "FILE_ADDED", "COMMENTED", "CREATED"] as const;

/**
 * Every checklist in one client workspace with its progress — no access
 * check; callers decide who may see it. `now` for tests.
 */
export async function summarizeWorkspaceChecklists(workspace: { id: string; slug: string; name: string }, now = new Date()): Promise<ChecklistSummary[]> {
  const t = tenantDb(workspace.id);
  const timeZone = await orgTimeZone(workspace.slug);
  const today = dayIn(now, timeZone);
  const weekStart = addDays(today, -((new Date(`${today}T00:00:00Z`).getUTCDay() + 6) % 7));
  const projects = await t.workProject.findMany({
    where: { checklistName: { not: null }, status: { not: "ARCHIVED" } },
    orderBy: { createdAt: "asc" },
    select: {
      id: true,
      name: true,
      status: true,
      tasks: { where: { parentId: null }, select: { id: true, status: true, dueDate: true, completedAt: true, createdAt: true } },
    },
  });
  if (projects.length === 0) return [];
  const ids = projects.map((p) => p.id);
  const [lastByTask, latest] = await Promise.all([
    t.workTaskActivity.groupBy({ by: ["taskId"], where: { projectId: { in: ids }, kind: { in: [...MOVEMENT_KINDS] } }, _max: { occurredAt: true } }),
    Promise.all(
      ids.map((projectId) =>
        t.workTaskActivity.findFirst({
          where: { projectId, kind: { in: [...MOVEMENT_KINDS] } },
          orderBy: { occurredAt: "desc" },
          select: { occurredAt: true, actor: { select: { name: true } } },
        })
      )
    ),
  ]);
  const lastActivity = new Map(lastByTask.map((r) => [r.taskId, r._max.occurredAt]));
  return projects.map((p, i) => {
    const open = p.tasks.filter((x) => x.status !== "DONE" && x.status !== "CANCELLED");
    const last = latest[i];
    return {
      workspace,
      projectId: p.id,
      name: p.name,
      status: p.status,
      ...checklistProgress(p.tasks),
      completedThisWeek: p.tasks.filter((x) => x.status === "DONE" && x.completedAt && dayIn(x.completedAt, timeZone) >= weekStart).length,
      overdue: p.tasks.filter((x) => isOverdue({ status: x.status as WorkTaskStatus, dueDate: x.dueDate }, today)).length,
      noMovement: open.filter((x) => {
        if (x.status === "TODO") return false;
        const at = lastActivity.get(x.id) ?? x.createdAt;
        return workingDaysBetween(dayIn(at, timeZone), today) >= NO_MOVEMENT_WORKING_DAYS;
      }).length,
      lastUpdate: last ? { at: last.occurredAt, day: dayIn(last.occurredAt, timeZone), by: last.actor.name } : null,
    };
  });
}

/** Client progress: every checklist across the workspaces `actor` follows (managers: all). */
export async function checklistOverview(actor: AssignmentActor, now = new Date()) {
  const workspaces = await checklistWorkspaces(actor);
  const rows = (await Promise.all(workspaces.map((w) => summarizeWorkspaceChecklists(w, now)))).flat();
  return { workspaces, rows };
}

/** The checklists of the workspaces linked to one of the managing company's clients. */
export async function checklistsForClient(actor: AssignmentActor, clientId: string, now = new Date()) {
  const workspaces = await workspacesForClient(actor, clientId);
  return Promise.all(workspaces.map(async (w) => ({ ...w, checklists: await summarizeWorkspaceChecklists(w, now) })));
}
