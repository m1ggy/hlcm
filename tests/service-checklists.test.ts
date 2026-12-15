import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { systemPrisma as prisma } from "@/lib/prisma";
import { runAsTenant, tenantDb } from "@/lib/db";
import { forgetOrg } from "@/lib/tenant";
import { assignToWorkspace } from "@/lib/workspace-assignments";
import { workScope } from "@/lib/work";
import { createProject, createTask, deleteTask, updateTask, type WorkActor } from "@/lib/work-service";
import { addDays, checklistProgress, formatOutline, groupBySection, parseOutline } from "@/lib/checklist-outline";
import { STARTER_CHECKLISTS } from "@/lib/checklist-starters";
import {
  addChecklistToWorkspace,
  addStarterChecklists,
  createChecklistTemplate,
  getWorkspaceChecklist,
  listChecklistTemplates,
  listWorkspaceChecklists,
  removeWorkspaceChecklist,
  updateChecklistTemplate,
} from "@/lib/service-checklists";
import { notificationPath } from "@/lib/notifications";
import { listFolders, liveTaskFolders, pickUploadFolder, taskHasFile, versionAuditTarget, LIBRARY_ID } from "@/lib/file-folders";
import { getProject, getTaskDetail } from "@/lib/work-data";

// Service checklists (docs/service-checklists-plan.md, Phase 1): templates in
// the managing company, "Add checklist" into a client workspace, the
// checklist reads, and named completion notices.

const HOME = { id: "org_sc_home", slug: "sc-home", name: "SC Home" };
const CLIENT = { id: "org_sc_client", slug: "sc-client", name: "Precious Test Home" };
const inHome = <T,>(fn: () => Promise<T>) => runAsTenant(HOME, fn);
const inClient = <T,>(fn: () => Promise<T>) => runAsTenant(CLIENT, fn);

let ada = ""; // home ADMIN, not assigned to the client
let mo = ""; // home STAFF, the client workspace's account manager
let val = ""; // home STAFF, assigned
let sam = ""; // home STAFF, not assigned
let clientOwner = "";
let valActor: WorkActor;
let moActor: WorkActor;
const by = () => ({ userId: ada, orgId: HOME.id, role: "ADMIN", name: "Ada Admin" });
const asMo = () => ({ userId: mo, orgId: HOME.id, role: "STAFF", name: "Mo Manager" });

beforeAll(async () => {
  await prisma.workspaceAssignment.deleteMany({ where: { homeOrgId: HOME.id } });
  await prisma.organization.deleteMany({ where: { id: { in: [CLIENT.id, HOME.id] } } });
  await prisma.organization.create({ data: { ...HOME, timezone: "UTC" } });
  await prisma.organization.create({ data: { ...CLIENT, kind: "TASKS", managedByOrgId: HOME.id, timezone: "UTC" } });
  for (const o of [HOME, CLIENT]) forgetOrg(o.slug);
  const h = tenantDb(HOME.id);
  ada = (await h.user.create({ data: { name: "Ada Admin", email: "ada@sc-home.test", passwordHash: "x", role: "ADMIN" } })).id;
  mo = (await h.user.create({ data: { name: "Mo Manager", email: "mo@sc-home.test", passwordHash: "x", role: "STAFF" } })).id;
  val = (await h.user.create({ data: { name: "Val VA", email: "val@sc-home.test", passwordHash: "x", role: "STAFF" } })).id;
  sam = (await h.user.create({ data: { name: "Sam Staff", email: "sam@sc-home.test", passwordHash: "x", role: "STAFF" } })).id;
  clientOwner = (await tenantDb(CLIENT.id).user.create({ data: { name: "Cat Client", email: "cat@sc-client.test", passwordHash: "x", role: "OWNER" } })).id;
  await assignToWorkspace(by(), { orgId: CLIENT.id, homeUserId: mo, role: "MANAGER", canAssign: true });
  await assignToWorkspace(by(), { orgId: CLIENT.id, homeUserId: val, role: "STAFF", canAssign: false });
  const c = tenantDb(CLIENT.id);
  const linked = async (email: string) => (await c.user.findFirstOrThrow({ where: { email } })).id;
  const mk = (userId: string, role: string): WorkActor => ({ userId, scope: workScope({ userId, role, isAssigned: true, orgKind: "TASKS" }), orgKind: "TASKS" });
  moActor = mk(await linked("mo@sc-home.test"), "MANAGER");
  valActor = mk(await linked("val@sc-home.test"), "STAFF");
});

afterAll(async () => {
  await prisma.workspaceAssignment.deleteMany({ where: { homeOrgId: HOME.id } });
  await prisma.$disconnect();
});

describe("the outline format", () => {
  it("reads sections, details and due offsets", () => {
    const { items, errors } = parseOutline("# One\nFirst [+7d]\n> more\n> and more\n- Second\n\n# Two\nThird [14]");
    expect(errors).toEqual([]);
    expect(items).toEqual([
      { section: "One", title: "First", description: "more\nand more", dueOffsetDays: 7 },
      { section: "One", title: "Second", description: null, dueOffsetDays: null },
      { section: "Two", title: "Third", description: null, dueOffsetDays: 14 },
    ]);
    expect(parseOutline(formatOutline(items)).items).toEqual(items);
    expect(parseOutline("> orphan").errors[0]).toMatch(/item above/);
  });

  it("ships the five starter checklists, all parsing cleanly", () => {
    const counts = STARTER_CHECKLISTS.map((c) => {
      const { items, errors } = parseOutline(c.outline);
      expect(errors).toEqual([]);
      return [c.name, items.length];
    });
    expect(counts).toEqual([["CILA Step I", 39], ["CILA Step II", 43], ["CILA Step III", 24], ["Home care agency opening", 51], ["Payer & MCO enrollment", 21]]);
    const step2 = groupBySection(parseOutline(STARTER_CHECKLISTS[1].outline).items);
    expect(step2.find((g) => g.section === "Policies & procedures (Rule 115)")?.rows).toHaveLength(23);
    expect(STARTER_CHECKLISTS.map((c) => c.outline).join("\n")).not.toMatch(/password|passwd/i);
  });

  it("counts progress without cancelled items", () => {
    expect(checklistProgress([{ status: "DONE" }, { status: "TODO" }, { status: "CANCELLED" }])).toEqual({ done: 1, total: 2, pct: 50 });
    expect(addDays("2026-12-28", 7)).toBe("2027-01-04");
  });
});

describe("templates", () => {
  it("adds the starter checklists once, managers only", async () => {
    await inHome(async () => {
      await expect(addStarterChecklists({ userId: val, role: "STAFF" })).rejects.toThrow(/Only managers/);
      const old = await createChecklistTemplate({ userId: ada, role: "ADMIN" }, { name: "CILA Step II application", outline: "Old item" });
      expect(await addStarterChecklists({ userId: ada, role: "ADMIN" })).toEqual(STARTER_CHECKLISTS.map((c) => c.name));
      expect(await addStarterChecklists({ userId: ada, role: "ADMIN" })).toEqual([]);
      const list = await listChecklistTemplates({ includeInactive: true });
      expect(list.find((t) => t.name === "CILA Step II")?.items).toHaveLength(43);
      expect(list.find((t) => t.id === old.id)?.active).toBe(false);
      expect(list.find((t) => t.name === "CILA Step III")?.items[0]).toMatchObject({ title: "Confirm or obtain the agency NPI", dueOffsetDays: 7 });
    });
  });

  it("edits a template's items and hides inactive ones", async () => {
    await inHome(async () => {
      const t = await createChecklistTemplate({ userId: ada, role: "ADMIN" }, { name: "Small one", outline: "A\nB" });
      await updateChecklistTemplate({ userId: ada, role: "ADMIN" }, t.id, { outline: "# S\nB [+3d]\nA\nC" });
      const items = (await listChecklistTemplates()).find((x) => x.id === t.id)!.items;
      expect(items.map((i) => [i.section, i.title, i.dueOffsetDays])).toEqual([
        ["S", "B", 3],
        ["S", "A", null],
        ["S", "C", null],
      ]);
      await updateChecklistTemplate({ userId: ada, role: "ADMIN" }, t.id, { active: false });
      expect((await listChecklistTemplates()).some((x) => x.id === t.id)).toBe(false);
      expect((await listChecklistTemplates({ includeInactive: true })).some((x) => x.id === t.id)).toBe(true);
    });
    // The client workspace never sees the managing company's templates.
    expect(await tenantDb(CLIENT.id).workChecklistTemplate.count()).toBe(0);
  });

  it("saves the editor form's tasks as a list, characters and all", async () => {
    await inHome(async () => {
      const t = await createChecklistTemplate(
        { userId: ada, role: "ADMIN" },
        {
          name: "From the form",
          items: [
            { section: "  Kickoff ", title: "# Not a section", description: "> not details\nsecond line", dueOffsetDays: 0 },
            { section: "", title: "Ends like a due date [+3d]", description: "  ", dueOffsetDays: null },
          ],
        }
      );
      const saved = (await listChecklistTemplates()).find((x) => x.id === t.id)!.items;
      expect(saved.map((i) => [i.section, i.title, i.dueOffsetDays])).toEqual([
        ["Kickoff", "# Not a section", 0],
        [null, "Ends like a due date [+3d]", null],
      ]);
      await updateChecklistTemplate({ userId: ada, role: "ADMIN" }, t.id, { items: [{ section: null, title: "Only one", dueOffsetDays: 5 }] });
      expect((await listChecklistTemplates()).find((x) => x.id === t.id)!.items.map((i) => [i.title, i.dueOffsetDays])).toEqual([["Only one", 5]]);
      await expect(updateChecklistTemplate({ userId: ada, role: "ADMIN" }, t.id, { items: [] })).rejects.toThrow(/at least one task/);
      await expect(updateChecklistTemplate({ userId: ada, role: "ADMIN" }, t.id, { items: [{ title: "  " }] })).rejects.toThrow(/needs a name/);
      await expect(updateChecklistTemplate({ userId: ada, role: "ADMIN" }, t.id, { items: [{ title: "X", dueOffsetDays: -1 }] })).rejects.toThrow(/negative/);
      await expect(createChecklistTemplate({ userId: val, role: "STAFF" }, { name: "Nope", items: [{ title: "X" }] })).rejects.toThrow(/Only managers/);
      await updateChecklistTemplate({ userId: ada, role: "ADMIN" }, t.id, { active: false });
    });
  });
});

describe("adding a checklist to a client workspace", () => {
  let projectId = "";
  let templateId = "";

  it("needs a manager or account manager, assigned there", async () => {
    templateId = (await inHome(() => listChecklistTemplates())).find((t) => t.name === "CILA Step II")!.id;
    await inHome(async () => {
      await expect(addChecklistToWorkspace({ userId: sam, orgId: HOME.id, role: "STAFF" }, { orgId: CLIENT.id, templateId })).rejects.toThrow(/Only managers/);
      await expect(addChecklistToWorkspace(by(), { orgId: CLIENT.id, templateId })).rejects.toThrow(/Assign yourself/);
    });
  });

  it("makes a client-visible project, one task per kept item, with sections, people and due dates", async () => {
    const template = (await inHome(() => listChecklistTemplates())).find((t) => t.id === templateId)!;
    const dropped = template.items.find((i) => i.title.startsWith("Sex education"))!;
    const r = await inHome(() =>
      addChecklistToWorkspace(asMo(), {
        orgId: CLIENT.id,
        templateId,
        itemIds: template.items.filter((i) => i.id !== dropped.id).map((i) => i.id),
        assigneeHomeUserIds: [val],
        startDate: "2026-12-11",
      })
    );
    projectId = r.project.id;
    expect(r.itemCount).toBe(42);
    // Val hears once, about all of them; Mo (who added it) doesn't.
    expect(r.notifications).toEqual([expect.objectContaining({ userId: valActor.userId, type: "WORK_TASK_ASSIGNED", message: expect.stringContaining("42 items") })]);

    const c = tenantDb(CLIENT.id);
    const project = await c.workProject.findUniqueOrThrow({ where: { id: projectId } });
    expect(project).toMatchObject({ name: "CILA Step II", checklistName: "CILA Step II", clientVisible: true, createdById: moActor.userId });
    const tasks = await c.workTask.findMany({ where: { projectId }, orderBy: { sortOrder: "asc" }, include: { assignees: true } });
    expect(tasks).toHaveLength(42);
    expect(tasks[0]).toMatchObject({ section: "Start Step II", title: "Confirm the Step II agreement and payment", clientVisible: true });
    expect(tasks[10].section).toBe("Policies & procedures (Rule 115)");
    expect(tasks.some((t) => t.title.startsWith("Sex education"))).toBe(false);
    expect(tasks.every((t) => t.assignees.map((a) => a.userId).join() === valActor.userId)).toBe(true);
    // The audit trail is in both workspaces.
    expect(await c.auditLog.count({ where: { entityId: projectId, action: "add_checklist" } })).toBe(1);
    expect(await tenantDb(HOME.id).auditLog.count({ where: { entityId: projectId, action: "add_checklist" } })).toBe(1);
  });

  it("sets due dates from the start date", async () => {
    const r = await inHome(async () => {
      const t = await createChecklistTemplate({ userId: ada, role: "ADMIN" }, { name: "Dated", outline: "Kickoff [+0d]\nDraft [+14d]\nWhenever" });
      return addChecklistToWorkspace(asMo(), { orgId: CLIENT.id, templateId: t.id, startDate: "2026-12-28", name: "Dated for Precious" });
    });
    const c = tenantDb(CLIENT.id);
    const tasks = await c.workTask.findMany({ where: { projectId: r.project.id }, orderBy: { sortOrder: "asc" } });
    expect(tasks.map((t) => t.dueDate?.toISOString().slice(0, 10) ?? null)).toEqual(["2026-12-28", "2027-01-11", null]);
    expect((await c.workProject.findUniqueOrThrow({ where: { id: r.project.id } })).name).toBe("Dated for Precious");
  });

  it("names who completed an item, to the managing company's managers and the client's owner", async () => {
    const c = tenantDb(CLIENT.id);
    const task = await c.workTask.findFirstOrThrow({ where: { projectId, title: "Admission policy (115.320)" } });
    await inClient(() => updateTask(valActor, task.id, { status: "DONE" }));

    const home = await tenantDb(HOME.id).notification.findMany({ where: { type: "WORK_TASK_COMPLETED" } });
    // Ada (ADMIN) and Mo (account manager), never Val who did it.
    expect(home.map((n) => n.userId).sort()).toEqual([ada, mo].sort());
    expect(home[0].message).toBe(`Val VA completed "Admission policy (115.320)" — ${CLIENT.name} · CILA Step II`);
    expect(home[0]).toMatchObject({ entityType: "ClientChecklist", entityId: `${CLIENT.slug}:${projectId}:${task.id}` });
    expect(notificationPath(home[0].entityType, home[0].entityId)).toBe(`/client-workspaces/${CLIENT.slug}/checklists/${projectId}?task=${task.id}`);

    const client = await c.notification.findMany({ where: { type: "WORK_TASK_COMPLETED" } });
    expect(client.map((n) => [n.userId, n.message])).toEqual([[clientOwner, `Val VA completed "Admission policy (115.320)" in CILA Step II`]]);
  });

  it("sends nothing for tasks outside a checklist, or that aren't finished", async () => {
    const before = await prisma.notification.count({ where: { type: "WORK_TASK_COMPLETED" } });
    await inClient(async () => {
      const p = await createProject(moActor, { name: "Bookkeeping" });
      const { task } = await createTask(moActor, { projectId: p.id, title: "Reconcile" });
      await updateTask(valActor, task.id, { status: "DONE" });
      const item = await tenantDb(CLIENT.id).workTask.findFirstOrThrow({ where: { projectId, title: "Grievance procedure (115.250)" } });
      await updateTask(valActor, item.id, { status: "IN_PROGRESS" });
    });
    expect(await prisma.notification.count({ where: { type: "WORK_TASK_COMPLETED" } })).toBe(before);
  });

  it("reads progress and rows from the managing company", async () => {
    const list = await inHome(() => listWorkspaceChecklists(asMo(), CLIENT.id));
    const step2 = list.checklists.find((x) => x.id === projectId)!;
    expect(step2).toMatchObject({ done: 1, total: 42, pct: 2, lastCompleted: { by: "Val VA" } });
    expect(list.canOpen).toBe(true);

    const detail = (await inHome(() => getWorkspaceChecklist(by(), CLIENT.slug, projectId)))!;
    expect(detail.canOpen).toBe(false); // Ada isn't assigned: read-only
    const row = detail.rows.find((r) => r.title === "Admission policy (115.320)")!;
    expect(row).toMatchObject({ status: "DONE", completedBy: "Val VA", section: "Policies & procedures (Rule 115)", assignees: [{ name: "Val VA" }] });
    expect(row.completedDay).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    await expect(inHome(() => getWorkspaceChecklist({ userId: sam, orgId: HOME.id, role: "STAFF" }, CLIENT.slug, projectId))).rejects.toThrow(/Only managers/);
  });
});

describe("removing a checklist", () => {
  it("removes one nobody has started, and refuses once someone has", async () => {
    const c = tenantDb(CLIENT.id);
    const fresh = await inHome(async () => {
      const t = await createChecklistTemplate({ userId: ada, role: "ADMIN" }, { name: "Removable", outline: "A\nB" });
      return addChecklistToWorkspace(asMo(), { orgId: CLIENT.id, templateId: t.id, assigneeHomeUserIds: [val] });
    });
    const started = await inHome(async () => {
      const t = await createChecklistTemplate({ userId: ada, role: "ADMIN" }, { name: "Begun", outline: "C\nD" });
      return addChecklistToWorkspace(asMo(), { orgId: CLIENT.id, templateId: t.id });
    });
    const first = await c.workTask.findFirstOrThrow({ where: { projectId: started.project.id } });
    await inClient(() => updateTask(valActor, first.id, { status: "IN_PROGRESS" }));

    const list = await inHome(() => listWorkspaceChecklists(asMo(), CLIENT.id));
    expect(list.checklists.find((x) => x.id === fresh.project.id)?.removable).toBe(true);
    expect(list.checklists.find((x) => x.id === started.project.id)?.removable).toBe(false);

    await expect(inHome(() => removeWorkspaceChecklist({ userId: sam, orgId: HOME.id, role: "STAFF" }, CLIENT.id, fresh.project.id))).rejects.toThrow(/Only managers/);
    await expect(inHome(() => removeWorkspaceChecklist(asMo(), CLIENT.id, started.project.id))).rejects.toThrow(/Work has started/);

    // Val is told about the fresh one's items (the action sends it); the notice goes with it.
    const [notice] = fresh.notifications;
    await inClient(() => c.notification.create({ data: { userId: notice.userId, type: notice.type, message: notice.message, entityType: notice.entityType, entityId: notice.entityId } }));
    await inHome(() => removeWorkspaceChecklist(by(), CLIENT.id, fresh.project.id));
    expect(await c.workProject.count({ where: { id: fresh.project.id } })).toBe(0);
    expect(await c.workTask.count({ where: { projectId: fresh.project.id } })).toBe(0);
    expect(await c.notification.count({ where: { message: { contains: '"Removable"' } } })).toBe(0);
    expect(await tenantDb(HOME.id).auditLog.count({ where: { entityId: fresh.project.id, action: "remove_checklist" } })).toBe(1);
    expect(await c.workProject.count({ where: { id: started.project.id } })).toBe(1);
  });
});

describe("premade folders", () => {
  const folders = [
    { name: "01 – Onboarding", description: "Signed agreement, intake form" },
    { name: "02 – IRS & Tax", description: null },
  ];
  const library = () => tenantDb(CLIENT.id).fileFolder.findMany({ where: { library: true, deletedAt: null }, select: { id: true, name: true, parentId: true, description: true } });

  it("ships the CILA Step I folders and gives them to a starter that has none", async () => {
    const stepI = STARTER_CHECKLISTS.find((c) => c.name === "CILA Step I")!;
    expect(stepI.folders).toHaveLength(10);
    await inHome(async () => {
      const t = (await listChecklistTemplates()).find((x) => x.name === "CILA Step I")!;
      await updateChecklistTemplate({ userId: ada, role: "ADMIN" }, t.id, { folders: [] });
      expect(await addStarterChecklists({ userId: ada, role: "ADMIN" })).toEqual(["CILA Step I folders"]);
      expect((await listChecklistTemplates()).find((x) => x.id === t.id)!.folders[0]).toMatchObject({ name: "01 – Client Onboarding & Engagement" });
      expect(await addStarterChecklists({ userId: ada, role: "ADMIN" })).toEqual([]);
    });
  });

  it("checks folder names", async () => {
    await inHome(async () => {
      const t = await createChecklistTemplate({ userId: ada, role: "ADMIN" }, { name: "Foldered", outline: "A", folders });
      await expect(updateChecklistTemplate({ userId: ada, role: "ADMIN" }, t.id, { folders: [{ name: "a/b" }] })).rejects.toThrow(/can't contain/);
      await expect(updateChecklistTemplate({ userId: ada, role: "ADMIN" }, t.id, { folders: [{ name: "X" }, { name: " x " }] })).rejects.toThrow(/two folders/);
      expect((await listChecklistTemplates()).find((x) => x.id === t.id)!.folders).toEqual(folders);
    });
  });

  it("makes them in the client's Files under the checklist's name, reusing what's there", async () => {
    const c = tenantDb(CLIENT.id);
    // The client already has a "Docs Pack" folder with one of the same subfolders.
    const owner = await c.user.findFirstOrThrow({ where: { email: "cat@sc-client.test" } });
    const pre = await c.fileFolder.create({ data: { library: true, name: "docs pack", createdById: owner.id } });
    await c.fileFolder.create({ data: { library: true, parentId: pre.id, name: "01 – ONBOARDING", createdById: owner.id } });

    const t = (await inHome(() => listChecklistTemplates())).find((x) => x.name === "Foldered")!;
    const a = await inHome(() => addChecklistToWorkspace(asMo(), { orgId: CLIENT.id, templateId: t.id }));
    expect(a.folderCount).toBe(2);
    let all = await library();
    const root = all.find((f) => f.name === "Foldered" && !f.parentId)!;
    expect(all.filter((f) => f.parentId === root.id).map((f) => [f.name, f.description])).toEqual(
      expect.arrayContaining([
        ["01 – Onboarding", "Signed agreement, intake form"],
        ["02 – IRS & Tax", null],
      ])
    );
    expect((await c.workProject.findUniqueOrThrow({ where: { id: a.project.id } })).checklistFolderId).toBe(root.id);

    // Named "Docs Pack": the existing folder is used, only the missing subfolder is made.
    const b = await inHome(() => addChecklistToWorkspace(asMo(), { orgId: CLIENT.id, templateId: t.id, name: "Docs Pack" }));
    all = await library();
    expect(all.filter((f) => f.parentId === pre.id).map((f) => f.name).sort()).toEqual(["01 – ONBOARDING", "02 – IRS & Tax"]);
    expect(all.filter((f) => !f.parentId && f.name.toLowerCase() === "docs pack")).toHaveLength(1);
    expect((await c.workProject.findUniqueOrThrow({ where: { id: b.project.id } })).checklistFolderId).toBeNull();

    // Unticked: no folders.
    const n = await inHome(() => addChecklistToWorkspace(asMo(), { orgId: CLIENT.id, templateId: t.id, name: "No folders", makeFolders: false }));
    expect(n.folderCount).toBe(0);
    expect((await library()).some((f) => f.name === "No folders")).toBe(false);

    // Removing: its own empty folders go; a folder it reused stays.
    const r = await inHome(() => removeWorkspaceChecklist(asMo(), CLIENT.id, a.project.id));
    expect(r.foldersRemoved).toBe(true);
    expect((await library()).some((f) => f.id === root.id || f.parentId === root.id)).toBe(false);
    expect((await inHome(() => removeWorkspaceChecklist(asMo(), CLIENT.id, b.project.id))).foldersRemoved).toBe(false);
    expect((await library()).some((f) => f.id === pre.id)).toBe(true);
  });

  it("gives a second copy of a checklist its own folder, removed with it", async () => {
    const t = (await inHome(() => listChecklistTemplates())).find((x) => x.name === "Foldered")!;
    const a = await inHome(() => addChecklistToWorkspace(asMo(), { orgId: CLIENT.id, templateId: t.id, name: "Twice" }));
    const b = await inHome(() => addChecklistToWorkspace(asMo(), { orgId: CLIENT.id, templateId: t.id, name: "Twice" }));
    const all = await library();
    const first = all.find((f) => !f.parentId && f.name === "Twice")!;
    const second = all.find((f) => !f.parentId && f.name === "Twice (2)")!;
    expect(all.filter((f) => f.parentId === second.id)).toHaveLength(2);
    expect((await inHome(() => removeWorkspaceChecklist(asMo(), CLIENT.id, b.project.id))).foldersRemoved).toBe(true);
    expect((await library()).some((f) => f.id === second.id)).toBe(false);
    expect((await inHome(() => removeWorkspaceChecklist(asMo(), CLIENT.id, a.project.id))).foldersRemoved).toBe(true);
    expect((await library()).some((f) => f.id === first.id)).toBe(false);
  });

  it("keeps the folders when a file has been put in them", async () => {
    const c = tenantDb(CLIENT.id);
    const t = (await inHome(() => listChecklistTemplates())).find((x) => x.name === "Foldered")!;
    const a = await inHome(() => addChecklistToWorkspace(asMo(), { orgId: CLIENT.id, templateId: t.id, name: "With a file" }));
    const root = (await library()).find((f) => f.name === "With a file")!;
    const sub = (await library()).find((f) => f.parentId === root.id)!;
    await inClient(() =>
      c.fileAsset.create({
        data: { library: true, folderId: sub.id, fileName: "ein.pdf", storageKey: "org/test/ein.pdf", mimeType: "application/pdf", sizeBytes: 1, uploadedById: moActor.userId },
      })
    );
    const r = await inHome(() => removeWorkspaceChecklist(asMo(), CLIENT.id, a.project.id));
    expect(r).toMatchObject({ foldersRemoved: false, foldersKept: true });
    expect((await library()).some((f) => f.id === root.id)).toBe(true);
  });
});

describe("tasks linked to folders", () => {
  const STATEMENTS = "Prepare the required statements, attestations, governing body minutes and mission statement";

  it("ships CILA Step I with its tasks linked, some to two folders, and links an older copy's tasks", async () => {
    await inHome(async () => {
      const t = (await listChecklistTemplates()).find((x) => x.name === "CILA Step I")!;
      const of = (title: string) => t.items.find((i) => i.title === title)?.folders;
      expect(of("Prepare and file the FEIN request")).toEqual(["03 – IRS & Tax Documents"]);
      expect(of("NPO Session 1")).toEqual(["01 – Client Onboarding & Engagement"]);
      expect(of(STATEMENTS)).toEqual(["05 – Required Statements, Attestations & Affidavits", "07 – Governing Body Meeting Minutes & Mission Statement"]);
      expect(of("Conduct the Technical Assistance session")).toEqual([]);
      // An older copy: unlinked tasks get their folders, a task with only the
      // first of two gets the second, and one changed by hand is left alone.
      await prisma.workChecklistItemTemplate.updateMany({ where: { templateId: t.id }, data: { folders: [] } });
      await prisma.workChecklistItemTemplate.updateMany({ where: { templateId: t.id, title: STATEMENTS }, data: { folders: ["05 – Required Statements, Attestations & Affidavits"] } });
      await prisma.workChecklistItemTemplate.updateMany({ where: { templateId: t.id, title: "NPO Session 1" }, data: { folders: ["10 – Final Application Packet & Submission Records"] } });
      expect(await addStarterChecklists({ userId: ada, role: "ADMIN" })).toEqual(["CILA Step I folders"]);
      const after = (await listChecklistTemplates()).find((x) => x.id === t.id)!.items;
      expect(after.filter((i) => i.folders.length)).toHaveLength(29);
      expect(after.find((i) => i.title === STATEMENTS)?.folders).toHaveLength(2);
      expect(after.find((i) => i.title === "NPO Session 1")?.folders).toEqual(["10 – Final Application Packet & Submission Records"]);
      expect(await addStarterChecklists({ userId: ada, role: "ADMIN" })).toEqual([]);
    });
  });

  it("keeps only a task's folders that are the template's, once each, in order", async () => {
    await inHome(async () => {
      const t = await createChecklistTemplate(
        { userId: ada, role: "ADMIN" },
        {
          name: "Linked",
          items: [
            { title: "Get the EIN", folders: ["02 – irs & tax", "Not a folder", "01 – ONBOARDING", "02 – IRS & Tax"] },
            { title: "Nowhere", folders: ["Not a folder"] },
            { title: "Plain" },
          ],
          folders: [
            { name: "01 – Onboarding", description: null },
            { name: "02 – IRS & Tax", description: null },
          ],
        }
      );
      const items = (await listChecklistTemplates()).find((x) => x.id === t.id)!.items;
      expect(items.map((i) => i.folders)).toEqual([["02 – IRS & Tax", "01 – Onboarding"], [], []]);
    });
  });

  it("points each task at its folders in the client's Files, and deleting the task keeps the file there", async () => {
    const c = tenantDb(CLIENT.id);
    const t = (await inHome(() => listChecklistTemplates())).find((x) => x.name === "Linked")!;
    const a = await inHome(() => addChecklistToWorkspace(asMo(), { orgId: CLIENT.id, templateId: t.id, name: "Linked run" }));
    const tasks = await c.workTask.findMany({ where: { projectId: a.project.id }, orderBy: { sortOrder: "asc" }, select: { id: true, folderIds: true } });
    const live = await inClient(() => liveTaskFolders(tasks[0].folderIds));
    expect(live.map((f) => `${f.parentName}/${f.name}`)).toEqual(["Linked run/02 – IRS & Tax", "Linked run/01 – Onboarding"]);
    expect(tasks.slice(1).map((x) => x.folderIds)).toEqual([[], []]);

    // A trashed folder drops out; the rest stay in order.
    await c.fileFolder.update({ where: { id: live[0].id }, data: { deletedAt: new Date() } });
    expect((await inClient(() => liveTaskFolders(tasks[0].folderIds))).map((f) => f.name)).toEqual(["01 – Onboarding"]);
    await c.fileFolder.update({ where: { id: live[0].id }, data: { deletedAt: null } });

    // Without folders, no links.
    const n = await inHome(() => addChecklistToWorkspace(asMo(), { orgId: CLIENT.id, templateId: t.id, name: "Linked bare", makeFolders: false }));
    expect(await c.workTask.count({ where: { projectId: n.project.id, NOT: { folderIds: { isEmpty: true } } } })).toBe(0);

    // A file uploaded on the task is in a folder too; deleting the task leaves it in Files.
    const folderId = live[1].id;
    const file = await inClient(() =>
      c.fileAsset.create({
        data: { workTaskId: tasks[0].id, library: true, folderId, fileName: "ein.pdf", storageKey: "org/test/ein2.pdf", mimeType: "application/pdf", sizeBytes: 1, uploadedById: moActor.userId },
      })
    );
    await inClient(() => deleteTask(moActor, tasks[0].id));
    expect(await c.fileAsset.findUnique({ where: { id: file.id }, select: { folderId: true, workTaskId: true } })).toEqual({ folderId, workTaskId: null });
  });

  it("puts an upload in the folder picked, else the first; never none while the task has folders", () => {
    const live = [{ id: "a" }, { id: "b" }];
    expect(pickUploadFolder(live, "b")).toBe("b");
    expect(pickUploadFolder(live, null)).toBe("a");
    expect(pickUploadFolder(live, "gone")).toBe("a");
    expect(pickUploadFolder(live, "none")).toBe("a");
    expect(pickUploadFolder([], "b")).toBeNull();
  });

  it("logs a new version of a file in Files against the library, not a null task", () => {
    const base = { id: "f1", library: false, applicationId: null, clientId: null, taskId: null, workTaskId: null };
    expect(versionAuditTarget({ ...base, library: true, workTaskId: "wt1" })).toEqual({ entityType: "WorkspaceLibrary", entityId: "workspace" });
    expect(versionAuditTarget({ ...base, workTaskId: "wt1" })).toEqual({ entityType: "WorkTask", entityId: "wt1" });
    expect(versionAuditTarget({ ...base, clientId: "c1" })).toEqual({ entityType: "Client", entityId: "c1" });
    expect(versionAuditTarget({ ...base, taskId: "t1" })).toEqual({ entityType: "Task", entityId: "t1" });
    expect(versionAuditTarget(base)).toEqual({ entityType: "FileAsset", entityId: "f1" });
  });
});

describe("tasks that need a file", () => {
  it("can't be finished until a file is on the task or in its folder, and counts files put straight in the folder", async () => {
    const c = tenantDb(CLIENT.id);
    const t = await inHome(() =>
      createChecklistTemplate(
        { userId: ada, role: "ADMIN" },
        {
          name: "Needs files",
          items: [{ title: "Upload the EIN letter", folders: ["IRS"], needsFile: true }, { title: "Say hello" }],
          folders: [{ name: "IRS" }],
        }
      )
    );
    expect((await inHome(() => listChecklistTemplates())).find((x) => x.id === t.id)!.items.map((i) => i.needsFile)).toEqual([true, false]);
    const a = await inHome(() => addChecklistToWorkspace(asMo(), { orgId: CLIENT.id, templateId: t.id }));
    const [ein, hello] = await c.workTask.findMany({ where: { projectId: a.project.id }, orderBy: { sortOrder: "asc" }, select: { id: true, needsFile: true, folderIds: true } });
    expect([ein.needsFile, hello.needsFile]).toEqual([true, false]);

    // Waiting: the list and the task say so, the folder says what fills it, and it can't be finished.
    let project = await inClient(() => getProject(moActor.scope, a.project.id));
    expect(project!.tasks.map((x) => x.waitingOnFile)).toEqual([true, false]);
    const irs = (await inClient(() => listFolders({ kind: "library", id: LIBRARY_ID }))).find((f) => f.id === ein.folderIds[0])!;
    expect(irs.tasks).toEqual([{ id: ein.id, projectId: a.project.id, title: "Upload the EIN letter", done: false }]);
    await expect(inClient(() => updateTask(valActor, ein.id, { status: "DONE" }))).rejects.toThrow(/needs a file/);
    await inClient(() => updateTask(valActor, hello.id, { status: "DONE" }));

    // A file dropped straight into its folder on the Files page counts, and shows on the task.
    await inClient(() =>
      c.fileAsset.create({
        data: { library: true, folderId: ein.folderIds[0], fileName: "ein-letter.pdf", storageKey: "org/test/ein-letter.pdf", mimeType: "application/pdf", sizeBytes: 1, uploadedById: moActor.userId },
      })
    );
    expect(await inClient(() => taskHasFile(ein.id, ein.folderIds))).toBe(true);
    const detail = await inClient(() => getTaskDetail(valActor.scope, ein.id));
    expect(detail!.folderFiles.map((f) => [f.fileName, f.folderName])).toEqual([["ein-letter.pdf", "IRS"]]);
    expect(detail!.waitingOnFile).toBe(false);
    project = await inClient(() => getProject(moActor.scope, a.project.id));
    expect(project!.tasks[0].waitingOnFile).toBe(false);
    await inClient(() => updateTask(valActor, ein.id, { status: "DONE" }));
  });

  it("lets only a manager lift the requirement", async () => {
    const c = tenantDb(CLIENT.id);
    const t = await inHome(() => createChecklistTemplate({ userId: ada, role: "ADMIN" }, { name: "Needs one", items: [{ title: "Sign the lease", needsFile: true }] }));
    const a = await inHome(() => addChecklistToWorkspace(asMo(), { orgId: CLIENT.id, templateId: t.id }));
    const task = await c.workTask.findFirstOrThrow({ where: { projectId: a.project.id } });
    await expect(inClient(() => updateTask(valActor, task.id, { needsFile: false }))).rejects.toThrow(/Only managers/);
    await expect(inClient(() => updateTask(moActor, task.id, { status: "DONE" }))).rejects.toThrow(/needs a file/);
    await inClient(() => updateTask(moActor, task.id, { needsFile: false }));
    await inClient(() => updateTask(valActor, task.id, { status: "DONE" }));
  });
});
