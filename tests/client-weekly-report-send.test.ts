import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

// Sending the weekly report (docs/client-weekly-report-plan.md, Phase 4):
// who it can go to, the email with its PDF, the record kept of it, the
// saved recipients and the Monday send.

const sent = vi.hoisted(() => ({ emails: [] as { to: unknown; subject: string; html: string; attachments?: { filename: string; content: Uint8Array }[] }[] }));
vi.mock("@/lib/email", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/email")>()),
  getEmailBranding: async () => ({ appUrl: "https://cws-home.example.test", brand: "CWS Home" }),
  sendEmail: vi.fn(async (e: (typeof sent.emails)[number]) => {
    sent.emails.push(e);
  }),
}));
vi.mock("@/lib/storage", () => ({
  saveUploadedFile: vi.fn(async () => ({ storageKey: "org/test/report.pdf", sizeBytes: 3, generation: BigInt(1) })),
  deleteStoredFile: vi.fn(async () => {}),
}));
vi.mock("@/lib/rbac", () => {
  class ForbiddenError extends Error {}
  class UnauthorizedError extends Error {}
  return { ForbiddenError, UnauthorizedError, requireRole: async () => ({ user: {} }), isManagement: () => true, getApplicationAccessLevel: async () => "edit" };
});

import { systemPrisma as prisma } from "@/lib/prisma";
import { runAsTenant, tenantDb } from "@/lib/db";
import { forgetOrg } from "@/lib/tenant";
import { setWorkspaceClient } from "@/lib/workspace-assignments";
import { addDays, weekStartOf } from "@/lib/work-summary";
import { toDateInputValue } from "@/lib/time-entries";
import {
  cleanRecipients,
  recipientSuggestions,
  runWeeklyReportAutoSend,
  saveWeeklyReportSettings,
  sendClientWeeklyReport,
  weeklyReportSendInfo,
} from "@/lib/client-weekly-report-send";
import { pdfText } from "./pdf-text";

const HOME = { id: "org_cws_home", slug: "cws-home", name: "CWS Home" };
const LINKED = { id: "org_cws_ws", slug: "cws-ws", name: "Sunny Workspace" };
const inHome = <T,>(fn: () => Promise<T>) => runAsTenant(HOME, fn);
const home = { id: HOME.id, name: HOME.name, timezone: "UTC" };

// This week's Monday and last week's, from the real clock (the report reads the real week).
const THIS_MONDAY = weekStartOf(toDateInputValue(new Date(), "UTC"));
const LAST_MONDAY = addDays(THIS_MONDAY, -7);
/** 9 am UTC on this week's Monday: the Monday send is due. */
const MONDAY_9AM = new Date(`${THIS_MONDAY}T09:00:00Z`);

let mo = "";
let sunny = "";
let lonely = "";
let quietCo = "";
let app = "";
const actor = () => ({ userId: mo, orgId: HOME.id, role: "DEVELOPER", name: "Mo Manager" });

beforeAll(async () => {
  await prisma.organization.deleteMany({ where: { id: { in: [LINKED.id, HOME.id] } } });
  await prisma.organization.create({ data: { ...HOME, timezone: "UTC" } });
  await prisma.organization.create({ data: { ...LINKED, kind: "TASKS", managedByOrgId: HOME.id, timezone: "UTC" } });
  for (const o of [HOME, LINKED]) forgetOrg(o.slug);
  const h = tenantDb(HOME.id);
  const ada = (await h.user.create({ data: { name: "Ada Admin", email: "ada@cws-home.test", passwordHash: "x", role: "ADMIN" } })).id;
  mo = (await h.user.create({ data: { name: "Mo Manager", email: "mo@cws-home.test", passwordHash: "x", role: "DEVELOPER" } })).id;

  sunny = (
    await h.client.create({
      data: {
        name: "Sunny",
        businessName: "Sunny Care LLC",
        businessEmail: "Office@Sunny.test",
        createdById: ada,
      },
    })
  ).id;
  await h.clientOwner.create({ data: { clientId: sunny, name: "Olive Owner", email: "olive@sunny.test", createdById: ada } });
  await h.clientContact.create({ data: { clientId: sunny, name: "Pat Partner", role: "Office manager", email: "pat@sunny.test", createdById: ada } });
  await h.clientContact.create({ data: { clientId: sunny, name: "No Email", createdById: ada } });
  lonely = (await h.client.create({ data: { name: "Lonely Co", createdById: ada } })).id;
  quietCo = (await h.client.create({ data: { name: "Quiet Co", createdById: ada } })).id;
  app = (await h.application.create({ data: { name: "Sunny license", clientId: sunny, assignedUserId: mo, createdById: ada } })).id;
  await h.application.create({ data: { name: "Quiet license", clientId: quietCo, assignedUserId: mo, createdById: ada } });
  for (const clientId of [sunny, lonely]) {
    await h.eodReport.create({
      data: {
        userId: mo,
        reportDate: new Date(`${addDays(LAST_MONDAY, 1)}T00:00:00Z`),
        status: "SUBMITTED",
        submittedAt: new Date(),
        items: { create: [{ title: "Called the state", workDone: "Application received", clientId, clientVisible: true }] },
      },
    }).catch(async () => {
      // One report per person per day: add the line to the first one.
      const r = await h.eodReport.findFirstOrThrow({ where: { userId: mo } });
      await h.eodReportItem.create({ data: { reportId: r.id, title: "Called the state", workDone: "Application received", clientId, clientVisible: true } });
    });
  }
  await setWorkspaceClient({ userId: ada, orgId: HOME.id, role: "ADMIN" }, LINKED.id, sunny);
  const w = tenantDb(LINKED.id);
  await w.user.create({ data: { name: "Wendy Owner", email: "wendy@sunny.test", passwordHash: "x", role: "OWNER" } });
  await w.user.create({ data: { name: "Gone Client", email: "gone@sunny.test", passwordHash: "x", role: "CLIENT", active: false } });
  await w.user.create({ data: { name: "Cara Caregiver", email: "cara@sunny.test", passwordHash: "x", role: "CAREGIVER" } });
});

beforeEach(() => {
  sent.emails.length = 0;
});

afterAll(async () => {
  await prisma.$disconnect();
});

describe("recipients", () => {
  it("cleans, de-duplicates and checks addresses", () => {
    expect(cleanRecipients(["A@x.test", "a@x.test; b@y.test", " "])).toEqual(["a@x.test", "b@y.test"]);
    expect(() => cleanRecipients(["not-an-email"])).toThrow(/isn't an email/);
    expect(() => cleanRecipients(Array.from({ length: 11 }, (_, i) => `p${i}@x.test`))).toThrow(/at most 10/);
  });

  it("suggests the business email, owners, contacts and the linked workspace's active owner/client accounts", async () => {
    const list = await inHome(() => recipientSuggestions(HOME.id, sunny));
    expect(list).toEqual([
      { email: "office@sunny.test", label: "Sunny Care LLC (business)" },
      { email: "olive@sunny.test", label: "Olive Owner (owner)" },
      { email: "pat@sunny.test", label: "Pat Partner (Office manager)" },
      { email: "wendy@sunny.test", label: "Wendy Owner (Sunny Workspace)" },
    ]);
  });
});

describe("sending by hand", () => {
  it("emails the PDF, keeps it on the application as internal correspondence, and logs the send", async () => {
    const result = await inHome(() =>
      sendClientWeeklyReport(actor(), sunny, LAST_MONDAY, { recipients: ["olive@sunny.test", "Pat@Sunny.test"], message: "Hi Olive,\n\nHere it is." }, home)
    );
    expect(result).toMatchObject({ recipients: ["olive@sunny.test", "pat@sunny.test"], week: LAST_MONDAY, loggedOnApplication: true });
    expect(sent.emails).toHaveLength(1);
    const email = sent.emails[0];
    expect(email.to).toEqual(["olive@sunny.test", "pat@sunny.test"]);
    expect(email.subject).toMatch(/^Weekly report: Sunny Care LLC, /);
    expect(email.html).toContain("Hi Olive,");
    expect(email.html).toContain("— Mo Manager, CWS Home");
    expect(email.attachments?.[0].filename).toBe(`sunny-care-llc-weekly-report-${LAST_MONDAY}.pdf`);
    expect(pdfText(email.attachments![0].content)).toContain("Called the state: Application received");

    const corr = await inHome(() => tenantDb(HOME.id).correspondence.findMany({ where: { applicationId: app }, include: { attachments: true } }));
    expect(corr).toHaveLength(1);
    expect(corr[0]).toMatchObject({ direction: "OUTBOUND", kind: "EMAIL", clientVisible: false, toParty: "olive@sunny.test, pat@sunny.test", clientId: sunny });
    expect(corr[0].attachments.map((a) => a.fileName)).toEqual([`sunny-care-llc-weekly-report-${LAST_MONDAY}.pdf`]);

    const info = await inHome(() => weeklyReportSendInfo(HOME.id, sunny));
    expect(info.sends).toHaveLength(1);
    expect(info.sends[0]).toMatchObject({ week: LAST_MONDAY, automatic: false, sentBy: "Mo Manager" });
  });

  it("still sends for a client with no application, keeping only the send record", async () => {
    const result = await inHome(() => sendClientWeeklyReport(actor(), lonely, LAST_MONDAY, { recipients: ["someone@lonely.test"] }, home));
    expect(result.loggedOnApplication).toBe(false);
    expect(sent.emails).toHaveLength(1);
    const sends = await inHome(() => tenantDb(HOME.id).clientWeeklyReportSend.findMany({ where: { clientId: lonely } }));
    expect(sends).toHaveLength(1);
    expect(sends[0].correspondenceId).toBeNull();
  });

  it("refuses no recipients and a week that isn't a Monday", async () => {
    await expect(inHome(() => sendClientWeeklyReport(actor(), sunny, LAST_MONDAY, { recipients: [] }, home))).rejects.toThrow(/at least one email/);
    await expect(inHome(() => sendClientWeeklyReport(actor(), sunny, addDays(LAST_MONDAY, 1), { recipients: ["a@b.test"] }, home))).rejects.toThrow(/Pick a week/);
    expect(sent.emails).toHaveLength(0);
  });
});

describe("the Monday send", () => {
  it("needs a recipient to turn on, and remembers who turned it on", async () => {
    await expect(inHome(() => saveWeeklyReportSettings(actor(), quietCo, { recipients: [], autoSend: true }))).rejects.toThrow(/at least one email/);
    await inHome(() => saveWeeklyReportSettings(actor(), quietCo, { recipients: ["q@quiet.test"], autoSend: true }));
    await inHome(() => saveWeeklyReportSettings(actor(), lonely, { recipients: ["someone@lonely.test"], autoSend: true }));
    const info = await inHome(() => weeklyReportSendInfo(HOME.id, quietCo));
    expect(info).toMatchObject({ recipients: ["q@quiet.test"], autoSend: true, autoSendBy: "Mo Manager" });
  });

  it("waits for Monday 8 am, skips quiet weeks and weeks already sent, and sends the rest once", async () => {
    // Not a Monday / too early: nothing.
    expect(await inHome(() => runWeeklyReportAutoSend(home, new Date(`${addDays(THIS_MONDAY, 1)}T09:00:00Z`)))).toEqual({ sent: 0, skipped: 0 });
    expect(await inHome(() => runWeeklyReportAutoSend(home, new Date(`${THIS_MONDAY}T07:00:00Z`)))).toEqual({ sent: 0, skipped: 0 });

    // Lonely's last week already went out by hand; Quiet Co had a quiet week.
    expect(await inHome(() => runWeeklyReportAutoSend(home, MONDAY_9AM))).toEqual({ sent: 0, skipped: 2 });
    expect(sent.emails).toHaveLength(0);

    // Sunny turned on: it goes, once.
    await inHome(() => saveWeeklyReportSettings(actor(), sunny, { recipients: ["olive@sunny.test"], autoSend: true }));
    await inHome(() => tenantDb(HOME.id).clientWeeklyReportSend.deleteMany({ where: { clientId: sunny } }));
    expect(await inHome(() => runWeeklyReportAutoSend(home, MONDAY_9AM))).toEqual({ sent: 1, skipped: 2 });
    expect(sent.emails.map((e) => e.to)).toEqual([["olive@sunny.test"]]);
    expect(await inHome(() => runWeeklyReportAutoSend(home, new Date(`${THIS_MONDAY}T10:00:00Z`)))).toEqual({ sent: 0, skipped: 3 });
    expect(sent.emails).toHaveLength(1);

    const info = await inHome(() => weeklyReportSendInfo(HOME.id, sunny));
    expect(info.sends[0]).toMatchObject({ week: LAST_MONDAY, automatic: true, sentBy: null });
  });
});
