import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { systemPrisma as prisma } from "@/lib/prisma";
import { runAsTenant, tenantDb } from "@/lib/db";
import { forgetOrg } from "@/lib/tenant";
import { assignToWorkspace, checklistWorkspaces, setWorkspaceClient } from "@/lib/workspace-assignments";
import { workScope } from "@/lib/work";
import { createProject, createTask, updateTask, type WorkActor } from "@/lib/work-service";
import { addDays, workingDaysBetween } from "@/lib/checklist-outline";
import { checklistOverview, checklistsForClient } from "@/lib/service-checklists";
import { checklistItemsDueByPerson, stuckLinesByPerson } from "@/lib/checklist-digest";
import { buildChecklistSectionHtml, buildStuckSectionHtml } from "@/lib/due-date-digest";
import { checklistWeekHtml } from "@/lib/work-summary-notes";
import { mondayOf } from "@/lib/team-updates";

// Service checklists, Phases 2b and 3 (docs/service-checklists-plan.md):
// Client progress across workspaces, the workspace ↔ Client link, the
// Monday email's checklists, and the morning digest's checklist items and
// stuck end-of-day lines.

const HOME = { id: "org_cp_home", slug: "cp-home", name: "CP Home" };
const CLIENT = { id: "org_cp_client", slug: "cp-client", name: "Precious Care" };
const OTHER = { id: "org_cp_other", slug: "cp-other", name: "Other Care" };
const inHome = <T,>(fn: () => Promise<T>) => runAsTenant(HOME, fn);
const inClient = <T,>(fn: () => Promise<T>) => runAsTenant(CLIENT, fn);
const today = new Date().toISOString().slice(0, 10);

let ada = ""; // ADMIN
let mike = ""; // MANAGER, not assigned anywhere
let mo = ""; // STAFF, account manager of CLIENT
let val = ""; // STAFF, assigned to CLIENT
let sam = ""; // STAFF, nowhere
let ourClientId = "";
const actor = (userId: string, role: string) => ({ userId, orgId: HOME.id, role });

beforeAll(async () => {
  await prisma.workspaceAssignment.deleteMany({ where: { homeOrgId: HOME.id } });
  await prisma.organization.deleteMany({ where: { id: { in: [CLIENT.id, OTHER.id, HOME.id] } } });
  await prisma.organization.create({ data: { ...HOME, timezone: "UTC" } });
  for (const o of [CLIENT, OTHER]) await prisma.organization.create({ data: { ...o, kind: "TASKS", managedByOrgId: HOME.id, timezone: "UTC" } });
  for (const o of [HOME, CLIENT, OTHER]) forgetOrg(o.slug);
  const h = tenantDb(HOME.id);
  const user = async (name: string, role: "ADMIN" | "MANAGER" | "STAFF") => (await h.user.create({ data: { name, email: `${name.split(" ")[0].toLowerCase()}@cp-home.test`, passwordHash: "x", role } })).id;
  ada = await user("Ada Admin", "ADMIN");
  mike = await user("Mike Manager", "MANAGER");
  mo = await user("Mo Lead", "STAFF");
  val = await user("Val VA", "STAFF");
  sam = await user("Sam Staff", "STAFF");
  ourClientId = (await h.client.create({ data: { name: "Precious Care LLC", createdById: ada } })).id;
  const by = { ...actor(ada, "ADMIN"), name: "Ada Admin" };
  await assignToWorkspace(by, { orgId: CLIENT.id, homeUserId: mo, role: "MANAGER", canAssign: true });
  await assignToWorkspace(by, { orgId: CLIENT.id, homeUserId: val, role: "STAFF", canAssign: false });

  const c = tenantDb(CLIENT.id);
  const linked = async (email: string) => (await c.user.findFirstOrThrow({ where: { email } })).id;
  const mk = (userId: string, role: string): WorkActor => ({ userId, scope: workScope({ userId, role, isAssigned: true, orgKind: "TASKS" }), orgKind: "TASKS" });
  const moThere = mk(await linked("mo@cp-home.test"), "MANAGER");
  const valThere = mk(await linked("val@cp-home.test"), "STAFF");
  await inClient(async () => {
    const p = await createProject(moThere, { name: "CILA Step I" });
    await c.workProject.update({ where: { id: p.id }, data: { checklistName: "CILA Step I" } });
    const task = async (title: string, dueDate?: string) => (await createTask(moThere, { projectId: p.id, title, dueDate, assigneeIds: [valThere.userId] })).task.id;
    const done = await task("Intake call");
    const stale = await task("Draft policies");
    await task("Background checks", addDays(today, -5));
    await task("Fee payment", addDays(today, 1));
    await updateTask(valThere, done, { status: "DONE" });
    await updateTask(valThere, stale, { status: "IN_PROGRESS" });
    // "Draft policies" was started two weeks ago and hasn't moved since.
    const old = new Date(Date.now() - 14 * 24 * 3600 * 1000);
    await c.workTaskActivity.updateMany({ where: { taskId: stale }, data: { occurredAt: old } });
    await c.workTask.update({ where: { id: stale }, data: { createdAt: old } });
  });

  // Val's last three reports carry the same line, unmoved.
  for (const n of [3, 2, 1]) {
    await h.eodReport.create({
      data: { userId: val, reportDate: new Date(`${addDays(today, -n)}T00:00:00Z`), status: "SUBMITTED", submittedAt: new Date(), items: { create: [{ title: "Call the county office" }] } },
    });
  }
});

afterAll(async () => {
  await prisma.workspaceAssignment.deleteMany({ where: { homeOrgId: HOME.id } });
  await prisma.$disconnect();
});

describe("working days", () => {
  it("skips weekends", () => {
    expect(workingDaysBetween("2026-12-11", "2026-12-14")).toBe(1); // Fri → Mon
    expect(workingDaysBetween("2026-12-07", "2026-12-11")).toBe(4);
    expect(workingDaysBetween("2026-12-10", "2026-12-10")).toBe(0);
  });
});

describe("Client progress", () => {
  it("summarizes each checklist: done, this week, overdue, no movement, last update", async () => {
    const { rows } = await checklistOverview(actor(ada, "ADMIN"));
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ workspace: { slug: CLIENT.slug }, name: "CILA Step I", done: 1, total: 4, pct: 25, completedThisWeek: 1, overdue: 1, noMovement: 1 });
    expect(rows[0].lastUpdate?.by).toBe("Val VA");
  });

  it("covers every workspace for managers, only theirs for account managers, none for staff", async () => {
    const slugs = async (userId: string, role: string) => (await checklistWorkspaces(actor(userId, role))).map((w) => w.slug);
    expect(await slugs(mike, "MANAGER")).toEqual([OTHER.slug, CLIENT.slug]); // by name
    expect(await slugs(mo, "STAFF")).toEqual([CLIENT.slug]);
    expect(await slugs(sam, "STAFF")).toEqual([]);
  });

  it("links a workspace to our client (admins only) and shows it on the client", async () => {
    await expect(setWorkspaceClient(actor(mo, "STAFF"), CLIENT.id, ourClientId)).rejects.toThrow(/admins/);
    await expect(setWorkspaceClient(actor(ada, "ADMIN"), CLIENT.id, "not-ours")).rejects.toThrow(/wasn't found/);
    await setWorkspaceClient(actor(ada, "ADMIN"), CLIENT.id, ourClientId);

    const [forAda] = await checklistsForClient(actor(ada, "ADMIN"), ourClientId);
    expect(forAda).toMatchObject({ slug: CLIENT.slug, canFollow: true, myLinkedUserId: null });
    expect(forAda.checklists[0]).toMatchObject({ name: "CILA Step I", done: 1 });
    const [forVal] = await checklistsForClient(actor(val, "STAFF"), ourClientId);
    expect(forVal.canFollow).toBe(false);
    expect(forVal.myLinkedUserId).toBeTruthy();

    await setWorkspaceClient(actor(ada, "ADMIN"), CLIENT.id, null);
    expect(await checklistsForClient(actor(ada, "ADMIN"), ourClientId)).toEqual([]);
  });

  it("puts the week's finished items in the Monday email", async () => {
    const monday = mondayOf(today);
    const html = await inClient(() => checklistWeekHtml(monday, addDays(monday, 6), "UTC"));
    expect(html).toContain("CILA Step I");
    expect(html).toContain("25% done (1 of 4)");
    expect(html).toContain("Intake call");
    expect(html).toContain("Val VA");
    expect(await inClient(() => checklistWeekHtml(addDays(monday, -7), addDays(monday, -1), "UTC"))).toContain("Nothing finished this week");
  });
});

describe("the morning digest", () => {
  it("gives each person their overdue and soon-due checklist items", async () => {
    const items = await checklistItemsDueByPerson(HOME.id, today, 3);
    expect([...items.keys()]).toEqual([val]);
    expect(items.get(val)!.map((i) => [i.title, i.overdue])).toEqual([
      ["Background checks", true],
      ["Fee payment", false],
    ]);
    const html = buildChecklistSectionHtml(items.get(val)!);
    expect(html).toContain("Client checklists (2, 1 overdue)");
    expect(html).toContain("Precious Care");
  });

  it("tells managers about lines stuck on 3 reports in a row", async () => {
    const stuck = await inHome(() => stuckLinesByPerson(today));
    expect(stuck.day).toBe(addDays(today, -1));
    expect(stuck.people).toEqual([{ name: "Val VA", lines: [{ title: "Call the county office", reports: 3 }] }]);
    expect(buildStuckSectionHtml(stuck)).toContain("Stuck on end-of-day reports (1)");
    expect(buildStuckSectionHtml({ day: null, people: [] })).toBe("");
  });
});
