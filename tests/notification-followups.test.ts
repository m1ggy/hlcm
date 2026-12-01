import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const mail = vi.hoisted(() => ({ send: vi.fn() }));
const sms = vi.hoisted(() => ({ text: vi.fn(async (user: { id: string }, _body: string, _meta: unknown) => ({ userId: user.id, ok: true })) }));
vi.mock("@/lib/email", () => ({
  sendEmail: mail.send,
  getEmailBranding: async () => ({ appUrl: "https://notes.example.test", brand: "Notes Co" }),
  renderEmailLayout: (o: { heading: string; bodyHtml: string; ctaUrl?: string }) => `${o.heading}|${o.bodyHtml}|${o.ctaUrl ?? ""}`,
}));
vi.mock("@/lib/sms", () => ({ textUser: sms.text, fitSms: (s: string) => s }));
// notify() emails after the response; there's no request here, so run it now
// and let the test wait for it.
const later = vi.hoisted(() => ({ pending: [] as unknown[] }));
vi.mock("next/server", async (orig) => ({ ...(await orig<object>()), after: (fn: () => unknown) => later.pending.push(fn()) }));
const settle = () => Promise.all(later.pending.splice(0));

import { systemPrisma as prisma } from "@/lib/prisma";
import { runAsTenant, tenantDb } from "@/lib/db";
import { forgetOrg } from "@/lib/tenant";
import { notify } from "@/lib/notifications";
import { sendNotificationDigests, sendUnreadReminders } from "@/lib/notification-followups";
import { isActionNeeded } from "@/lib/notification-tiers";

// Making notifications harder to miss: action-needed ones emailed at once and
// reminded once if left unread; FYI ones batched into a 5 pm digest.

const ORG = { id: "org_notes", slug: "notes-co", name: "Notes Co" };
const inOrg = <T,>(fn: () => Promise<T>) => runAsTenant(ORG, fn);
const HOUR = 60 * 60 * 1000;
const ids: Record<string, string> = {};

beforeAll(async () => {
  await prisma.organization.deleteMany({ where: { id: ORG.id } });
  await prisma.organization.create({ data: { ...ORG, timezone: "UTC" } });
  forgetOrg(ORG.slug);
  const t = tenantDb(ORG.id);
  ids.actor = (await t.user.create({ data: { name: "Ann Actor", email: "ann@notes.test", passwordHash: "x", role: "MANAGER" } })).id;
  ids.texter = (await t.user.create({ data: { name: "Tex Texter", email: "tex@notes.test", passwordHash: "x", role: "STAFF", phone: "+15550001111", smsUnreadAlerts: true } })).id;
  ids.quiet = (await t.user.create({ data: { name: "Quinn Quiet", email: "quinn@notes.test", passwordHash: "x", role: "STAFF", emailNotificationsEnabled: false } })).id;
});

beforeEach(async () => {
  mail.send.mockClear();
  sms.text.mockClear();
  await tenantDb(ORG.id).notification.deleteMany({});
});

afterAll(async () => {
  await prisma.$disconnect();
});

const make = (data: { userId: string; type: "TASK_ASSIGNED" | "TASK_STATUS_CHANGED" | "MEETING_REMINDER" | "INVOICE_PAID"; message: string; createdAt: Date; read?: boolean }) =>
  tenantDb(ORG.id).notification.create({ data: { entityType: "Task", entityId: "t1", ...data } });

describe("tiers", () => {
  it("splits what needs you from news", () => {
    expect(isActionNeeded("TASK_ASSIGNED")).toBe(true);
    expect(isActionNeeded("MENTIONED")).toBe(true);
    expect(isActionNeeded("TASK_STATUS_CHANGED")).toBe(false);
    expect(isActionNeeded("INVOICE_PAID")).toBe(false);
  });
});

describe("notify", () => {
  it("emails action-needed notifications right away, with a link that marks them read", async () => {
    await inOrg(() => notify({ userId: ids.texter, type: "TASK_ASSIGNED", message: "Ann assigned you a task", entityType: "Task", entityId: "t1" }, ids.actor));
    await settle();
    const row = await tenantDb(ORG.id).notification.findFirstOrThrow({ where: { userId: ids.texter } });
    expect(mail.send).toHaveBeenCalledTimes(1);
    expect(mail.send.mock.calls[0][0]).toMatchObject({ to: "tex@notes.test", subject: "Ann assigned you a task" });
    expect(mail.send.mock.calls[0][0].html).toContain(`https://notes.example.test/n/${row.id}`);
  });

  it("keeps FYI notifications for the digest", async () => {
    await inOrg(() => notify({ userId: ids.texter, type: "TASK_STATUS_CHANGED", message: "A task moved to Done", entityType: "Task", entityId: "t1" }, ids.actor));
    await settle();
    expect(mail.send).not.toHaveBeenCalled();
    expect(await tenantDb(ORG.id).notification.count({ where: { userId: ids.texter } })).toBe(1);
  });
});

describe("the 5 pm digest", () => {
  const FIVE_PM = new Date("2026-11-04T17:10:00Z");

  it("sends unread FYI notifications once, at 5 pm the reader's time", async () => {
    await make({ userId: ids.texter, type: "TASK_STATUS_CHANGED", message: "Moved to Done", createdAt: new Date(FIVE_PM.getTime() - 3 * HOUR) });
    await make({ userId: ids.texter, type: "INVOICE_PAID", message: "Invoice 12 paid", createdAt: new Date(FIVE_PM.getTime() - 2 * HOUR) });
    await make({ userId: ids.texter, type: "INVOICE_PAID", message: "Already seen", createdAt: new Date(FIVE_PM.getTime() - 2 * HOUR), read: true });
    await make({ userId: ids.texter, type: "TASK_ASSIGNED", message: "Needs you", createdAt: new Date(FIVE_PM.getTime() - 2 * HOUR) });

    expect(await inOrg(() => sendNotificationDigests(ORG.slug, new Date("2026-11-04T16:10:00Z")))).toEqual({ emailed: 0 });
    expect(await inOrg(() => sendNotificationDigests(ORG.slug, FIVE_PM))).toEqual({ emailed: 1 });
    const html = mail.send.mock.calls[0][0].html as string;
    expect(html).toContain("Moved to Done");
    expect(html).toContain("Invoice 12 paid");
    expect(html).not.toContain("Already seen");
    expect(html).not.toContain("Needs you");
    // Sent: not again.
    expect(await inOrg(() => sendNotificationDigests(ORG.slug, new Date(FIVE_PM.getTime() + 5 * 60000)))).toEqual({ emailed: 0 });
  });

  it("respects email turned off, but still marks them sent", async () => {
    await make({ userId: ids.quiet, type: "INVOICE_PAID", message: "Paid", createdAt: new Date(FIVE_PM.getTime() - HOUR) });
    expect(await inOrg(() => sendNotificationDigests(ORG.slug, FIVE_PM))).toEqual({ emailed: 0 });
    expect(await tenantDb(ORG.id).notification.count({ where: { digestedAt: null } })).toBe(0);
  });
});

describe("unread reminders", () => {
  const NOON = new Date("2026-11-04T12:00:00Z");

  it("reminds once about action-needed items left unread for 4 hours, by email and (opted in) text", async () => {
    const old = await make({ userId: ids.texter, type: "TASK_ASSIGNED", message: "Ann assigned you Renewal", createdAt: new Date(NOON.getTime() - 5 * HOUR) });
    await make({ userId: ids.texter, type: "TASK_ASSIGNED", message: "Too new", createdAt: new Date(NOON.getTime() - 2 * HOUR) });
    await make({ userId: ids.texter, type: "MEETING_REMINDER", message: "Meeting in 30 minutes", createdAt: new Date(NOON.getTime() - 5 * HOUR) });
    await make({ userId: ids.texter, type: "TASK_STATUS_CHANGED", message: "FYI", createdAt: new Date(NOON.getTime() - 5 * HOUR) });

    expect(await inOrg(() => sendUnreadReminders(ORG.slug, NOON))).toEqual({ emailed: 1, texted: 1 });
    expect(mail.send.mock.calls[0][0].subject).toBe("Reminder: Ann assigned you Renewal");
    expect(sms.text.mock.calls[0][1]).toContain(`https://notes.example.test/n/${old.id}`);
    expect(await inOrg(() => sendUnreadReminders(ORG.slug, new Date(NOON.getTime() + HOUR)))).toEqual({ emailed: 0, texted: 0 });
  });

  it("waits for the morning, and skips what's been read", async () => {
    await make({ userId: ids.texter, type: "TASK_ASSIGNED", message: "Overnight", createdAt: new Date("2026-11-04T20:00:00Z") });
    await make({ userId: ids.texter, type: "TASK_ASSIGNED", message: "Read already", createdAt: new Date("2026-11-04T20:00:00Z"), read: true });
    expect(await inOrg(() => sendUnreadReminders(ORG.slug, new Date("2026-11-05T03:00:00Z")))).toEqual({ emailed: 0, texted: 0 });
    expect(await inOrg(() => sendUnreadReminders(ORG.slug, new Date("2026-11-05T08:30:00Z")))).toEqual({ emailed: 1, texted: 1 });
    expect(mail.send.mock.calls[0][0].subject).toBe("Reminder: Overnight");
  });
});
