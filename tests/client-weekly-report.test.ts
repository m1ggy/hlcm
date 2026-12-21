import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { systemPrisma as prisma } from "@/lib/prisma";
import { runAsTenant, tenantDb } from "@/lib/db";
import { forgetOrg } from "@/lib/tenant";
import { assignToWorkspace, setWorkspaceClient } from "@/lib/workspace-assignments";
import { workScope } from "@/lib/work";
import { createProject, createTask, updateTask, type WorkActor } from "@/lib/work-service";
import { addDays, weekStartOf } from "@/lib/work-summary";
import { getClientWeek } from "@/lib/client-weekly-report";
import { generateClientWeeklyReportPdf } from "@/lib/client-weekly-report-pdf";
import { pdfText } from "./pdf-text";

// The client weekly report's data (docs/client-weekly-report-plan.md, Phase 1):
// one managing-company client's week, from the CRM and the linked workspace,
// client-visible items only.

const HOME = { id: "org_cwr_home", slug: "cwr-home", name: "CWR Home" };
const WS = { id: "org_cwr_ws", slug: "cwr-ws", name: "Sunrise Workspace" };
const inHome = <T,>(fn: () => Promise<T>) => runAsTenant(HOME, fn);
const inWs = <T,>(fn: () => Promise<T>) => runAsTenant(WS, fn);

// The home workspace is in Chicago: a week's edges are Chicago midnights.
const TZ = "America/Chicago";
// A fixed past week, so the fixtures don't depend on today.
const MONDAY = "2026-11-30";
const SUNDAY = "2026-12-06";
const NOW = new Date("2026-12-08T15:00:00Z");
const at = (day: string, hhmm = "12:00") => new Date(`${day}T${hhmm}:00-06:00`); // Chicago wall time (CST)

let ada = "";
let clientId = "";
let quietClientId = "";
let appId = "";
const actor = () => ({ userId: ada, orgId: HOME.id, role: "ADMIN", name: "Ada Admin" });

beforeAll(async () => {
  await prisma.workspaceAssignment.deleteMany({ where: { homeOrgId: HOME.id } });
  await prisma.organization.deleteMany({ where: { id: { in: [WS.id, HOME.id] } } });
  await prisma.organization.create({ data: { ...HOME, timezone: TZ } });
  await prisma.organization.create({ data: { ...WS, kind: "TASKS", managedByOrgId: HOME.id, timezone: TZ } });
  for (const o of [HOME, WS]) forgetOrg(o.slug);

  const h = tenantDb(HOME.id);
  ada = (await h.user.create({ data: { name: "Ada Admin", email: "ada@cwr-home.test", passwordHash: "x", role: "ADMIN" } })).id;
  const val = (await h.user.create({ data: { name: "Val VA", email: "val@cwr-home.test", passwordHash: "x", role: "STAFF" } })).id;
  clientId = (await h.client.create({ data: { name: "Sunrise Care", businessName: "Sunrise Care LLC", createdById: ada } })).id;
  quietClientId = (await h.client.create({ data: { name: "Quiet Co", createdById: ada } })).id;
  await h.picklistOption.createMany({ data: [{ list: "BALL_WITH", code: "CLIENT", label: "Client", sortOrder: 1 }] });

  const stage = await h.pipelineStage.create({
    data: { pipeline: "HOME_CARE", abbrev: "SUB", name: "Submitted to state", sortOrder: 1, hex: "#000000", colorLabel: "Black", createdById: ada },
  });
  appId = (
    await h.application.create({
      data: { name: "Home care license", clientId, assignedUserId: ada, createdById: ada, stageId: stage.id, ballIsWith: "CLIENT", deficiencyResponseDueDate: new Date("2026-12-10T00:00:00Z") },
    })
  ).id;
  await h.stageHistory.create({ data: { applicationId: appId, stageId: stage.id, enteredAt: at("2026-12-02"), actorId: ada } });
  // Before the week: not a move this week.
  await h.stageHistory.create({ data: { applicationId: appId, stageId: stage.id, enteredAt: at("2026-11-29", "23:30"), actorId: ada } });

  // Licensing tasks: one finished in the week, one finished then reopened, one due next week, one finished in another client's work.
  const task = (label: string, extra: object = {}) => h.task.create({ data: { label, applicationId: appId, createdById: ada, ...extra } });
  const filed = await task("File the application", { status: "COMPLETED" });
  const reopened = await task("Fingerprints", { status: "IN_PROGRESS" });
  await task("Upload insurance certificate", { dueDate: new Date("2026-12-11T00:00:00Z") });
  await task("Someday", { dueDate: new Date("2027-02-01T00:00:00Z") });
  const audit = (entityId: string, newValue: string, when: Date) =>
    h.auditLog.create({ data: { entityType: "Task", entityId, field: "status", oldValue: "NOT_STARTED", newValue, action: "update", actorId: ada, createdAt: when } });
  await audit(filed.id, "COMPLETED", at("2026-12-01"));
  await audit(reopened.id, "COMPLETED", at("2026-12-02", "09:00"));
  await audit(reopened.id, "IN_PROGRESS", at("2026-12-02", "10:00"));
  // Sunday 11:30 pm Chicago is Monday in UTC — still this week.
  const late = await task("Late Sunday task", { status: "COMPLETED" });
  await audit(late.id, "COMPLETED", at(SUNDAY, "23:30"));

  // End-of-day lines: shared, internal, a draft report, and one on a workspace task.
  await h.eodReport.create({
    data: {
      userId: val,
      reportDate: new Date("2026-12-03T00:00:00Z"),
      status: "SUBMITTED",
      submittedAt: at("2026-12-03", "17:00"),
      items: {
        create: [
          { title: "Call the state office", workDone: "Confirmed the application was received", clientId, applicationId: appId, clientVisible: true },
          { title: "Internal pricing", workDone: "Checked our margins", clientId, clientVisible: false },
          { title: "Workspace line", workDone: "Counted twice?", clientId, clientVisible: true, workOrgId: WS.id, workTaskId: "x" },
        ],
      },
    },
  });
  await h.eodReport.create({
    data: { userId: ada, reportDate: new Date("2026-12-04T00:00:00Z"), items: { create: [{ title: "Draft only", workDone: "not sent", clientId, clientVisible: true }] } },
  });

  // Correspondence: shared inbound, shared outbound, internal, hidden.
  const letter = (subject: string, extra: object) => h.correspondence.create({ data: { subject, applicationId: appId, clientId, occurredAt: at("2026-12-01"), createdById: ada, ...extra } });
  await letter("State acknowledgement", { direction: "INBOUND", fromParty: "IDPH", clientVisible: true });
  await letter("Sent fee payment", { direction: "OUTBOUND", toParty: "IDPH", clientVisible: true });
  await letter("Team note", { direction: "INTERNAL", clientVisible: true });
  await letter("Private email", { direction: "INBOUND", clientVisible: false });

  // The linked workspace: a checklist with work this week, and a hidden task.
  await assignToWorkspace(actor(), { orgId: WS.id, homeUserId: val, role: "MANAGER", canAssign: true });
  await setWorkspaceClient(actor(), WS.id, clientId);
  const w = tenantDb(WS.id);
  const valThere = (await w.user.findFirstOrThrow({ where: { email: "val@cwr-home.test" } })).id;
  const va: WorkActor = { userId: valThere, scope: workScope({ userId: valThere, role: "MANAGER", isAssigned: true, orgKind: "TASKS" }), orgKind: "TASKS" };
  await inWs(async () => {
    const p = await createProject(va, { name: "CILA Step I" });
    await w.workProject.update({ where: { id: p.id }, data: { checklistName: "CILA Step I" } });
    const t = async (title: string, extra: object = {}) => (await createTask(va, { projectId: p.id, title, ...extra })).task.id;
    const intake = await t("Intake call");
    const policies = await t("Draft policies");
    const earlier = await t("Kickoff");
    const hidden = await t("Vendor price check", { clientVisible: false });
    await t("Background checks", { dueDate: "2026-12-09" });
    for (const id of [intake, policies, earlier, hidden]) await updateTask(va, id, { status: "DONE" });
    // Move the history into the fixed week (and "Kickoff" before it).
    const when: Record<string, Date> = { [intake]: at("2026-12-01"), [policies]: at("2026-12-04"), [earlier]: at("2026-11-20"), [hidden]: at("2026-12-01") };
    for (const [id, d] of Object.entries(when)) {
      await w.workTaskActivity.updateMany({ where: { taskId: id }, data: { occurredAt: d } });
      await w.workTask.update({ where: { id }, data: { completedAt: d } });
    }
    await w.workTaskActivity.updateMany({ where: { kind: "CREATED" }, data: { occurredAt: at("2026-11-01") } });
  });
});

afterAll(async () => {
  await prisma.workspaceAssignment.deleteMany({ where: { homeOrgId: HOME.id } });
  await prisma.$disconnect();
});

const report = () => inHome(() => getClientWeek(actor(), clientId, MONDAY, { now: NOW }));

describe("client weekly report data", () => {
  it("covers Monday to Sunday in the managing company's timezone", async () => {
    const r = await report();
    expect(r.week).toEqual({ from: MONDAY, to: SUNDAY, timeZone: TZ });
    expect(r.client).toEqual({ id: clientId, name: "Sunrise Care", businessName: "Sunrise Care LLC" });
    expect(weekStartOf(MONDAY)).toBe(MONDAY);
    await expect(inHome(() => getClientWeek(actor(), clientId, addDays(MONDAY, 1)))).rejects.toThrow(/Not a Monday/);
  });

  it("shows each application's stage, ball-is-with and this week's moves", async () => {
    const [app] = (await report()).applications;
    expect(app).toMatchObject({ name: "Home care license", stage: "Submitted to state", ballIsWith: "Client", waitingOnClient: true, deficiencyResponseDue: "2026-12-10" });
    expect(app.moves.map((m) => [m.day, m.label])).toEqual([["2026-12-02", "Moved to Submitted to state"]]);
  });

  it("lists completed work from both sides, without reopened tasks or hidden items", async () => {
    const r = await report();
    const completed = r.work.filter((w) => w.kind === "completed").map((w) => [w.day, w.title, w.place.kind]);
    expect(completed).toEqual([
      ["2026-12-01", "File the application", "application"],
      ["2026-12-01", "Intake call", "workspace"],
      ["2026-12-04", "Draft policies", "workspace"],
      [SUNDAY, "Late Sunday task", "application"],
    ]);
  });

  it("includes shared end-of-day lines from submitted reports, once", async () => {
    const updates = (await report()).work.filter((w) => w.kind === "update");
    expect(updates.map((u) => [u.day, u.title, u.text])).toEqual([["2026-12-03", "Call the state office", "Confirmed the application was received"]]);
    expect(updates[0].place).toEqual({ kind: "application", id: appId, name: "Home care license" });
  });

  it("lists client-visible correspondence only, never internal entries", async () => {
    const r = await report();
    expect(r.correspondence.map((c) => [c.direction, c.subject, c.party])).toEqual([
      ["INBOUND", "State acknowledgement", "IDPH"],
      ["OUTBOUND", "Sent fee payment", "IDPH"],
    ]);
    expect(r.totals).toMatchObject({ correspondenceIn: 1, correspondenceOut: 1 });
  });

  it("counts checklist progress as of the week's end", async () => {
    const [c] = (await report()).checklists;
    expect(c).toMatchObject({ workspaceName: WS.name, name: "CILA Step I", done: 3, total: 4, doneThisWeek: 2 });
  });

  it("lists what's coming up: the client's move first, then by due date", async () => {
    const up = (await report()).upcoming.map((u) => [u.title, u.due, u.waitingOnClient]);
    expect(up).toEqual([
      ["Home care license: waiting on you", null, true],
      ["Background checks", "2026-12-09", false],
      ["Home care license: deficiency response due", "2026-12-10", false],
      ["Upload insurance certificate", "2026-12-11", false],
    ]);
  });

  it("totals the week and hides hours unless the workspace shows them", async () => {
    const r = await report();
    expect(r.totals).toMatchObject({ completed: 4, progressed: 1, updates: 1, hours: null });
    expect(r.quiet).toBe(false);
    expect(r.workspaces.map((w) => [w.name, w.showsHours])).toEqual([[WS.name, false]]);
  });

  it("marks a client with nothing this week as quiet", async () => {
    const r = await inHome(() => getClientWeek(actor(), quietClientId, MONDAY, { now: NOW }));
    expect(r.quiet).toBe(true);
    expect(r.workspaces).toEqual([]);
    expect(r.applications).toEqual([]);
  });

  it("draws the gathered week as a PDF", async () => {
    const bytes = await generateClientWeeklyReportPdf(await report(), { orgName: HOME.name, generatedOn: "2026-12-08" });
    const text = pdfText(bytes);
    for (const s of ["Sunrise Care LLC", "Home care license", "File the application", "Intake call", "CILA Step I", "State acknowledgement", "Background checks"]) expect(text).toContain(s);
    for (const s of ["Internal pricing", "Private email", "Vendor price check", "Draft only"]) expect(text).not.toContain(s);
  });
});
