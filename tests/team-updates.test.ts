import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { systemPrisma as prisma } from "@/lib/prisma";
import { runAsTenant, tenantDb } from "@/lib/db";
import { forgetOrg } from "@/lib/tenant";
import { recordAudit } from "@/lib/audit";
import { assignToWorkspace } from "@/lib/workspace-assignments";
import { workScope } from "@/lib/work";
import { createProject, createTask, postUpdate, updateTask, type WorkActor } from "@/lib/work-service";
import { addDays, lineStreaks, mondayOf, personDay, teamUpdatesDay, teamUpdatesWeek, workloadOf } from "@/lib/team-updates";

// Team updates (docs/service-checklists-plan.md, Phase 2a): each person's
// real activity across the home workspace and client workspaces, repeated
// EOD lines, workload and the week sheet.

const HOME = { id: "org_tmu_home", slug: "tmu-home", name: "TMU Home" };
const CLIENT = { id: "org_tmu_client", slug: "tmu-client", name: "Sunrise Care" };
const inHome = <T,>(fn: () => Promise<T>) => runAsTenant(HOME, fn);
const inClient = <T,>(fn: () => Promise<T>) => runAsTenant(CLIENT, fn);
const today = new Date().toISOString().slice(0, 10);
const yesterday = addDays(today, -1);
const opts = (extra: Partial<Parameters<typeof teamUpdatesDay>[0]> = {}) => ({ day: today, today, timeZone: "UTC", home: HOME, ...extra });

let val = ""; // STAFF, assigned to the client
let sam = ""; // STAFF, did nothing
let ada = ""; // ADMIN
let valThere: WorkActor;
let valHome: WorkActor;
let moThere: WorkActor;
let clientTaskId = "";

beforeAll(async () => {
  await prisma.workspaceAssignment.deleteMany({ where: { homeOrgId: HOME.id } });
  await prisma.organization.deleteMany({ where: { id: { in: [CLIENT.id, HOME.id] } } });
  await prisma.organization.create({ data: { ...HOME, timezone: "UTC" } });
  await prisma.organization.create({ data: { ...CLIENT, kind: "TASKS", managedByOrgId: HOME.id, timezone: "UTC" } });
  for (const o of [HOME, CLIENT]) forgetOrg(o.slug);
  const h = tenantDb(HOME.id);
  ada = (await h.user.create({ data: { name: "Ada Admin", email: "ada@tmu-home.test", passwordHash: "x", role: "ADMIN" } })).id;
  const mo = (await h.user.create({ data: { name: "Mo Manager", email: "mo@tmu-home.test", passwordHash: "x", role: "MANAGER" } })).id;
  val = (await h.user.create({ data: { name: "Val VA", email: "val@tmu-home.test", passwordHash: "x", role: "STAFF" } })).id;
  sam = (await h.user.create({ data: { name: "Sam Staff", email: "sam@tmu-home.test", passwordHash: "x", role: "STAFF" } })).id;
  const by = { userId: ada, orgId: HOME.id, role: "ADMIN", name: "Ada Admin" };
  await assignToWorkspace(by, { orgId: CLIENT.id, homeUserId: mo, role: "MANAGER", canAssign: true });
  await assignToWorkspace(by, { orgId: CLIENT.id, homeUserId: val, role: "STAFF", canAssign: false });
  const c = tenantDb(CLIENT.id);
  const linked = async (email: string) => (await c.user.findFirstOrThrow({ where: { email } })).id;
  const mk = (userId: string, role: string, orgKind: "FULL" | "TASKS", isAssigned: boolean): WorkActor => ({ userId, scope: workScope({ userId, role, isAssigned, orgKind }), orgKind });
  moThere = mk(await linked("mo@tmu-home.test"), "MANAGER", "TASKS", true);
  valThere = mk(await linked("val@tmu-home.test"), "STAFF", "TASKS", true);
  valHome = mk(val, "STAFF", "FULL", false);

  // In the client's workspace: Val finishes one task and posts an update on another; one more is overdue.
  await inClient(async () => {
    const p = await createProject(moThere, { name: "Licensing" });
    const done = (await createTask(moThere, { projectId: p.id, title: "Admission policy", dueDate: addDays(today, 3), assigneeIds: [valThere.userId] })).task;
    clientTaskId = (await createTask(moThere, { projectId: p.id, title: "Staff training plan", assigneeIds: [valThere.userId] })).task.id;
    await createTask(moThere, { projectId: p.id, title: "Grievance procedure", dueDate: addDays(today, -2), assigneeIds: [valThere.userId] });
    await updateTask(valThere, done.id, { status: "DONE" });
    await postUpdate(valThere, clientTaskId, { text: "Drafted sections 1-3" });
  });
  // At home: a Projects & tasks task finished late, and a licensing task completed.
  await inHome(async () => {
    const p = await createProject(valHome, { name: "Internal" });
    const t = (await createTask(valHome, { projectId: p.id, title: "Update SOPs", dueDate: addDays(today, -1), assigneeIds: [val] })).task;
    await updateTask(valHome, t.id, { status: "DONE" });
    const lic = await tenantDb(HOME.id).task.create({ data: { label: "File IDPH renewal", createdById: ada, status: "COMPLETED", assignees: { create: [{ userId: val }] } } });
    await recordAudit({ entityType: "Task", entityId: lic.id, action: "update", actorId: val, field: "status", oldValue: "IN_PROGRESS", newValue: "COMPLETED" });
    await tenantDb(HOME.id).task.create({ data: { label: "Call county office", createdById: ada, assignees: { create: [{ userId: val }] } } });
  });
  // EODs: Val's line on the training plan, yesterday and again today with no status change.
  const h2 = tenantDb(HOME.id);
  const line = { title: "Staff training plan", workOrgId: CLIENT.id, workTaskId: clientTaskId, workspaceName: CLIENT.name, workStatusBefore: "TODO" as const };
  await h2.eodReport.create({ data: { userId: val, reportDate: new Date(`${addDays(today, -2)}T00:00:00Z`), status: "SUBMITTED", submittedAt: new Date(), items: { create: [{ ...line }] } } });
  await h2.eodReport.create({ data: { userId: val, reportDate: new Date(`${yesterday}T00:00:00Z`), status: "SUBMITTED", submittedAt: new Date(), items: { create: [{ ...line }] } } });
  await h2.eodReport.create({
    data: { userId: val, reportDate: new Date(`${today}T00:00:00Z`), status: "SUBMITTED", submittedAt: new Date(), items: { create: [{ ...line }, { title: "Admission policy", workOrgId: CLIENT.id, workTaskId: "x", workStatusBefore: "TODO", workStatusAfter: "DONE" }] } },
  });
});

afterAll(async () => {
  await prisma.workspaceAssignment.deleteMany({ where: { homeOrgId: HOME.id } });
  await prisma.$disconnect();
});

describe("the rules", () => {
  it("repeated lines: same task or same words, reports in a row without a status change", () => {
    const base = { taskId: null, workOrgId: null, workTaskId: null, statusBefore: null, statusAfter: null, workStatusBefore: null, workStatusAfter: null };
    const prev = [
      { ...base, title: "Call the county", taskId: "t1" },
      { ...base, title: "Follow up  with  client" },
      { ...base, title: "Draft policy", workOrgId: "o", workTaskId: "w1" },
    ];
    const now = [
      { ...base, title: "Call the county", taskId: "t1", statusBefore: "IN_PROGRESS", statusAfter: "IN_PROGRESS" },
      { ...base, title: "follow up with client" },
      { ...base, title: "Draft policy", workOrgId: "o", workTaskId: "w1", workStatusBefore: "TODO", workStatusAfter: "IN_PROGRESS" },
      { ...base, title: "Something new" },
    ];
    expect(lineStreaks([now, prev])).toEqual([
      { title: "Call the county", reports: 2 },
      { title: "follow up with client", reports: 2 },
    ]);
    // A third report makes it stuck; a gap (or a status change) ends the run.
    expect(lineStreaks([now, prev, [{ ...base, title: "Call the county", taskId: "t1" }]])).toEqual([
      { title: "Call the county", reports: 3 },
      { title: "follow up with client", reports: 2 },
    ]);
    expect(lineStreaks([now, prev, [], [{ ...base, title: "Call the county", taskId: "t1" }]])[0].reports).toBe(2);
    const moved = { ...base, title: "Call the county", taskId: "t1", statusBefore: "NOT_STARTED", statusAfter: "IN_PROGRESS" };
    expect(lineStreaks([now, [moved]]).map((l) => l.title)).toEqual([]);
  });

  it("workload and weeks", () => {
    expect(workloadOf([{ due: "2026-12-01" }, { due: "2026-12-10" }, { due: "2026-12-16" }, { due: "2026-12-17" }, { due: null }], "2026-12-10")).toEqual({ open: 5, overdue: 1, dueThisWeek: 2 });
    expect(mondayOf("2026-12-13")).toBe("2026-12-07");
  });
});

describe("the team's day", () => {
  it("counts what each person did everywhere, with repeated lines and workload", async () => {
    const { rows, clientPlaces } = await inHome(() => teamUpdatesDay(opts()));
    expect(clientPlaces.map((p) => p.name)).toEqual([CLIENT.name]);
    const v = rows.find((r) => r.person.id === val)!;
    // Client task + home task + licensing task.
    expect(v.counts).toMatchObject({ completed: 3, updates: 1 });
    expect(v.onTime).toBe(1);
    expect(v.late).toBe(1);
    expect(v.clients).toEqual([CLIENT.name]);
    expect(v.repeated).toEqual([{ title: "Staff training plan", reports: 3 }]);
    expect(v.stuck).toBe(1);
    expect(v.eod.state).toBe("SUBMITTED");
    // Open: training plan + grievance (client) + "Call county office" (licensing).
    expect(v.workload).toEqual({ open: 3, overdue: 1, dueThisWeek: 0 });
    expect(v.noProgress).toBe(false);
    expect(v.needsLook).toBe(true); // repeated lines

    const s = rows.find((r) => r.person.id === sam)!;
    expect(s.counts.completed).toBe(0);
    expect(s.eod.state).toBe("MISSING");
    expect(s.noProgress).toBe(true);
    expect(s.needsLook).toBe(true);
    expect(rows.find((r) => r.person.id === ada)!.noProgress).toBe(false); // not expected to report
  });

  it("filters to one client workspace", async () => {
    const { rows } = await inHome(() => teamUpdatesDay(opts({ clientOrgId: CLIENT.id })));
    expect(rows.map((r) => r.person.name).sort()).toEqual(["Mo Manager", "Val VA"]);
    expect(rows.find((r) => r.person.id === val)!.counts.completed).toBe(1);
  });

  it("shows one person's day as a timeline", async () => {
    const d = (await inHome(() => personDay({ ...opts(), personId: val })))!;
    expect(d.events.map((e) => [e.place.name, e.kind, e.taskTitle])).toEqual(
      expect.arrayContaining([
        [CLIENT.name, "completed", "Admission policy"],
        [CLIENT.name, "update", "Staff training plan"],
        [HOME.name, "completed", "Update SOPs"],
        [HOME.name, "completed", "File IDPH renewal"],
      ])
    );
    expect(d.openTasks.map((t) => t.title)).toEqual(["Grievance procedure", "Call county office", "Staff training plan"]);
    expect(d.repeated).toEqual([{ title: "Staff training plan", reports: 3 }]);
  });

  it("builds the week sheet", async () => {
    const w = await inHome(() => teamUpdatesWeek(opts()));
    expect(w.days[0]).toBe(mondayOf(today));
    const v = w.rows.find((r) => r.person.id === val)!;
    expect(v.days.find((d) => d.day === today)).toMatchObject({ completed: 3, updates: 1, eod: "SUBMITTED" });
    expect(v.totals.completed).toBe(3);
    expect(v.reportsSubmitted).toBe([today, yesterday, addDays(today, -2)].filter((d) => d >= mondayOf(today)).length);
  });
});
