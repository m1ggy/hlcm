import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

const mail = vi.hoisted(() => ({ send: vi.fn() }));
vi.mock("@/lib/email", () => ({
  sendEmail: mail.send,
  getEmailBranding: async () => ({ appUrl: "https://eod.example.test", brand: "Eod Co" }),
  renderEmailLayout: (o: { bodyHtml: string }) => o.bodyHtml,
}));

import { systemPrisma as prisma } from "@/lib/prisma";
import { runAsTenant, tenantDb } from "@/lib/db";
import { forgetOrg } from "@/lib/tenant";
import { addReportComment, canStartEodFor, captureDay, eodRequiredFor, missedDays, reopenReport, reportsForExport, saveDraft, startDay, submitReport, teamDay, type EodActor } from "@/lib/eod";
import { runEodReminders } from "@/lib/eod-reminders";

// End-of-day reports (docs/client-portal-eod-plan.md, Phase C).

const ORG = { id: "org_eod", slug: "eod-co", name: "Eod Co" };
const inOrg = <T,>(fn: () => Promise<T>) => runAsTenant(ORG, fn);
const TZ = "UTC";
// A fixed working day: 10am UTC on a Wednesday.
const MORNING = new Date("2026-11-04T10:00:00Z");
const EVENING = new Date("2026-11-04T19:00:00Z");
const DAY = "2026-11-04";

let va: EodActor;
let manager: EodActor;
let other: EodActor;
const tasks: Record<string, string> = {};

beforeAll(async () => {
  await prisma.organization.deleteMany({ where: { id: ORG.id } });
  await prisma.organization.create({ data: { ...ORG, timezone: TZ } });
  forgetOrg(ORG.slug);
  const t = tenantDb(ORG.id);
  const mk = (name: string, role: "STAFF" | "MANAGER") =>
    t.user.create({ data: { name, email: `${name.toLowerCase().replace(" ", ".")}@eod.test`, passwordHash: "x", role } });
  const [v, m, o] = await Promise.all([mk("Val VA", "STAFF"), mk("Mo Manager", "MANAGER"), mk("Oz Other", "STAFF")]);
  va = { userId: v.id, role: "STAFF", timeZone: TZ };
  manager = { userId: m.id, role: "MANAGER", timeZone: TZ };
  other = { userId: o.id, role: "STAFF", timeZone: TZ };
  const task = (label: string, extra: object = {}) =>
    t.task.create({ data: { label, createdById: m.id, assignees: { create: [{ userId: v.id }] }, ...extra } });
  tasks.due = (await task("File the renewal", { dueDate: new Date("2026-11-05T00:00:00Z") })).id;
  tasks.open = (await task("Call the agency")).id;
  tasks.done = (await task("Old finished task", { status: "COMPLETED" })).id;
  // Not assigned to Val, but Val timed it this morning.
  tasks.timed = (await t.task.create({ data: { label: "Help Oz with intake", createdById: o.id } })).id;
  await t.taskTimeEntry.create({
    data: { userId: v.id, taskId: tasks.timed, startedAt: new Date("2026-11-04T08:00:00Z"), endedAt: new Date("2026-11-04T08:45:00Z"), source: "TIMER" },
  });
  await t.taskReviewer.create({ data: { taskId: tasks.due, userId: m.id } }).catch(() => undefined);
});

afterAll(async () => {
  await prisma.$disconnect();
});

describe("starting the day", () => {
  it("starts an empty report and captures what was timed or moved today", async () => {
    const report = await inOrg(() => startDay(va, MORNING));
    expect(report.reportDate.toISOString().slice(0, 10)).toBe(DAY);
    expect(report.items).toEqual([]);
    // Starting again returns the same report.
    expect((await inOrg(() => startDay(va, MORNING))).id).toBe(report.id);

    // Val moved "Call the agency" on the task itself this morning.
    await tenantDb(ORG.id).auditLog.create({
      data: { entityType: "Task", entityId: tasks.open, field: "status", action: "update", actorId: va.userId, oldValue: "NOT_STARTED", newValue: "IN_PROGRESS", createdAt: new Date("2026-11-04T09:00:00Z") },
    });
    await tenantDb(ORG.id).task.update({ where: { id: tasks.open }, data: { status: "IN_PROGRESS" } });
    const captured = await inOrg(() => captureDay(va, DAY, MORNING));
    expect(captured).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ kind: "task", title: "Help Oz with intake", minutes: 45, statusAfter: null }),
        expect.objectContaining({ kind: "task", title: "Call the agency", minutes: null, statusBefore: "NOT_STARTED", statusAfter: "IN_PROGRESS" }),
      ])
    );
    expect(captured).toHaveLength(2);
  });

  it("is only for roles that write them", async () => {
    await expect(inOrg(() => startDay({ ...va, role: "CAREGIVER" }, MORNING))).rejects.toThrow(/aren't used/);
    expect(eodRequiredFor({ role: "STAFF", eodRequired: null })).toBe(true);
    expect(eodRequiredFor({ role: "MANAGER", eodRequired: null })).toBe(false);
    expect(eodRequiredFor({ role: "STAFF", eodRequired: false })).toBe(false);
    expect(eodRequiredFor({ role: "CAREGIVER", eodRequired: true })).toBe(false);
  });
});

describe("writing and submitting", () => {
  it("saves lines, applies status changes on submit, saves captures as lines and drops empty ones", async () => {
    await inOrg(async () => {
      const report = await startDay(va, MORNING);
      await expect(saveDraft(other, report.id, { items: [] })).rejects.toThrow(/not found/);
      const saved = await saveDraft(va, report.id, {
        summary: "Good day",
        blockers: "  ",
        items: [
          { taskId: tasks.due, workDone: "Sent the renewal packet", statusAfter: "COMPLETED", minutes: 30 },
          { taskId: tasks.done, workDone: "" },
          { title: "Team meeting", workDone: "Weekly sync", minutes: 60 },
        ],
      });
      expect(saved.items.map((i) => i.title)).toEqual(["File the renewal", "Old finished task", "Team meeting"]);
      expect(saved.blockers).toBeNull();

      await submitReport(va, report.id, EVENING).then(({ notifications }) => {
        expect(notifications.map((n) => n.type)).toEqual(["TASK_STATUS_CHANGED"]);
      });
      const after = await tenantDb(ORG.id).eodReport.findUniqueOrThrow({ where: { id: report.id }, include: { items: true } });
      expect(after.status).toBe("SUBMITTED");
      // "Old finished task" said nothing; the timed task and the status moved on
      // the task itself were captured.
      expect(after.items.map((i) => i.title).sort()).toEqual(["Call the agency", "File the renewal", "Help Oz with intake", "Team meeting"]);
      expect(after.items.find((i) => i.title === "Help Oz with intake")).toMatchObject({ minutes: 45, workDone: "" });
      expect(after.items.find((i) => i.title === "Call the agency")).toMatchObject({ statusBefore: "NOT_STARTED", statusAfter: "IN_PROGRESS" });
      expect((await tenantDb(ORG.id).task.findUniqueOrThrow({ where: { id: tasks.due } })).status).toBe("COMPLETED");
      const audit = await tenantDb(ORG.id).auditLog.findFirst({ where: { entityType: "Task", entityId: tasks.due, field: "status" } });
      expect(audit).toMatchObject({ actorId: va.userId, oldValue: "NOT_STARTED", newValue: "COMPLETED" });
      await expect(saveDraft(va, report.id, { items: [] })).rejects.toThrow(/submitted/);
    });
  });

  it("partial saves leave lines the page hasn't seen", async () => {
    await inOrg(async () => {
      const report = await startDay(other, MORNING);
      const first = await saveDraft(other, report.id, { items: [{ title: "Inbox", workDone: "Cleared it" }] });
      // Something else adds a line (an update on a task), then the page saves what it has.
      const added = await tenantDb(ORG.id).eodReportItem.create({ data: { reportId: report.id, title: "From a task update", workDone: "Did a thing", fromTaskUpdate: true } });
      const saved = await saveDraft(other, report.id, { partial: true, summary: "Quiet day", items: [{ id: first.items[0].id, title: "Inbox", workDone: "Cleared it all" }] });
      expect(saved.items.map((i) => [i.title, i.workDone])).toEqual(expect.arrayContaining([["Inbox", "Cleared it all"], ["From a task update", "Did a thing"]]));
      expect((await saveDraft(other, report.id, { partial: true, items: [], removeIds: [added.id] })).items.map((i) => i.title)).toEqual(["Inbox"]);
    });
  });

  it("a report can be just the main box", async () => {
    await inOrg(async () => {
      const day = "2026-11-03";
      const report = await tenantDb(ORG.id).eodReport.create({ data: { userId: manager.userId, reportDate: new Date(`${day}T00:00:00Z`) } });
      await expect(submitReport(manager, report.id, new Date("2026-11-03T20:00:00Z"))).rejects.toThrow(/Write what you did/);
      await saveDraft(manager, report.id, { partial: true, summary: "Reviewed   all the\nintake files", items: [] });
      await submitReport(manager, report.id, new Date("2026-11-03T20:00:00Z"));
      const row = (await teamDay(day)).find((r) => r.userId === manager.userId)!;
      expect(row.report).toMatchObject({ lines: 0, preview: "Reviewed all the intake files" });
      expect((await reportsForExport(day, day)).map((r) => [r.user.name, r.summary])).toEqual([["Mo Manager", "Reviewed   all the\nintake files"]]);
    });
  });

  it("someone else's task can't go on your report", async () => {
    await inOrg(async () => {
      const report = await startDay(other, MORNING);
      await expect(saveDraft(other, report.id, { items: [{ taskId: tasks.open, workDone: "x" }] })).rejects.toThrow(/your own tasks/);
    });
  });
});

describe("after submitting", () => {
  it("the author reopens the same day only; managers any time", async () => {
    await inOrg(async () => {
      const report = (await startDay(va, MORNING))!;
      await expect(reopenReport(va, report.id, new Date("2026-11-05T09:00:00Z"))).rejects.toThrow(/until the end of its day/);
      await expect(reopenReport(other, report.id, EVENING)).rejects.toThrow(/not found/);
      expect((await reopenReport(manager, report.id, new Date("2026-11-06T09:00:00Z"))).status).toBe("DRAFT");
      await submitReport(va, report.id, EVENING);
      expect((await reopenReport(va, report.id, EVENING)).status).toBe("DRAFT");
      await submitReport(va, report.id, EVENING);
    });
  });

  it("comments notify the other side", async () => {
    await inOrg(async () => {
      const report = await startDay(va, MORNING);
      expect((await addReportComment(manager, report.id, "Nice work on the renewal")).map((n) => n.userId)).toEqual([va.userId]);
      expect((await addReportComment(va, report.id, "Thanks!")).map((n) => n.userId)).toEqual([manager.userId]);
      await expect(addReportComment(other, report.id, "hi")).rejects.toThrow(/not found/);
    });
  });
});

describe("writing a missed day late", () => {
  it("starts a report for a past day within the window, not the future or too far back", async () => {
    await inOrg(async () => {
      // Oz forgot Monday's report and writes it on Wednesday morning.
      const late = await startDay(other, MORNING, "2026-11-02");
      expect(late.reportDate.toISOString().slice(0, 10)).toBe("2026-11-02");
      expect((await startDay(other, MORNING, "2026-11-02")).id).toBe(late.id);
      await saveDraft(other, late.id, { summary: "Intake calls for two agencies", items: [], partial: true });
      const { report } = await submitReport(other, late.id, MORNING);
      expect(report.status).toBe("SUBMITTED");
      expect(report.submittedAt?.toISOString()).toBe(MORNING.toISOString());
      // Like any report: the author can't reopen it after its day; a manager can.
      await expect(reopenReport(other, late.id, MORNING)).rejects.toThrow(/until the end of its day/);

      await expect(startDay(other, MORNING, "2026-11-05")).rejects.toThrow(/hasn't happened/);
      await expect(startDay(other, MORNING, "2026-10-04")).rejects.toThrow(/30 days back/);
      expect((await startDay(other, MORNING, "2026-10-05")).reportDate.toISOString().slice(0, 10)).toBe("2026-10-05");
      expect(canStartEodFor("2026-11-04", DAY)).toBe(true);
      expect(canStartEodFor("not-a-day", DAY)).toBe(false);
    });
  });

  it("lists days worked with no report, until one is started", async () => {
    await inOrg(async () => {
      const t = tenantDb(ORG.id);
      // Val clocked in on Tuesday and timed a task on Sunday, and wrote neither report.
      await t.timeEntry.create({ data: { userId: va.userId, clockIn: new Date("2026-11-03T09:00:00Z"), clockOut: new Date("2026-11-03T17:00:00Z") } });
      await t.taskTimeEntry.create({
        data: { userId: va.userId, taskId: tasks.open, startedAt: new Date("2026-11-01T10:00:00Z"), endedAt: new Date("2026-11-01T10:30:00Z"), source: "TIMER" },
      });
      // Too far back to write any more.
      await t.timeEntry.create({ data: { userId: va.userId, clockIn: new Date("2026-09-01T09:00:00Z"), clockOut: new Date("2026-09-01T17:00:00Z") } });
      // Today (with a report) is never listed.
      expect(await missedDays(va, MORNING)).toEqual(["2026-11-03", "2026-11-01"]);
      await startDay(va, MORNING, "2026-11-03");
      expect(await missedDays(va, MORNING)).toEqual(["2026-11-01"]);
    });
  });
});

describe("the team page and reminders", () => {
  it("shows who submitted, who's drafting and who's missing", async () => {
    const rows = await inOrg(() => teamDay(DAY));
    const state = Object.fromEntries(rows.map((r) => [r.name, r.state]));
    expect(state).toEqual({ "Mo Manager": "NOT_EXPECTED", "Oz Other": "DRAFT", "Val VA": "SUBMITTED" });
  });

  it("reminds people who worked and haven't submitted, at 6 pm, once; managers get the list", async () => {
    await inOrg(async () => {
      expect(await runEodReminders(ORG.slug, new Date("2026-11-04T17:00:00Z"))).toEqual({ reminded: 0, managers: 0 });
      expect(await runEodReminders(ORG.slug, new Date("2026-11-04T18:30:00Z"))).toEqual({ reminded: 1, managers: 1 });
      expect(await runEodReminders(ORG.slug, new Date("2026-11-04T19:30:00Z"))).toEqual({ reminded: 0, managers: 0 });
      const notes = await tenantDb(ORG.id).notification.findMany({ where: { type: "EOD_REMINDER" }, include: { user: { select: { name: true } } } });
      expect(notes.map((n) => [n.user.name, n.message]).sort()).toEqual([
        ["Mo Manager", "1 person hasn't submitted today's end-of-day report: Oz Other"],
        ["Oz Other", "Your end-of-day report is still a draft — finish and submit it"],
      ]);
    });
  });
});
