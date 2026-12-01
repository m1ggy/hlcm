import { db } from "@/lib/db";
import { getOrgBySlug } from "@/lib/tenant";
import { getEmailBranding, renderEmailLayout, sendEmail } from "@/lib/email";
import { DEFAULT_TIMEZONE } from "@/lib/time-entries";
import { escapeHtml, NOTIFICATION_HEADINGS, notificationLink } from "@/lib/notifications";
import { ACTION_NEEDED_TYPES, REMINDER_AFTER_HOURS, REMINDER_TYPES } from "@/lib/notification-tiers";
import { homeTextSettings } from "@/lib/workspace-assignments";
import { normalizePhone } from "@/lib/form-logic";
import { fitSms, textUser } from "@/lib/sms";

// What happens to a notification after the bell (src/lib/notification-tiers.ts):
//  - FYI ones aren't emailed one by one. At 5 pm the reader's time, those
//    still unread go out in one "today's updates" email.
//  - Action-needed ones were emailed at once; still unread a few hours later
//    (during the day) they get one reminder: an email, and a text for those
//    who turned that on.
// Both run hourly per org from src/instrumentation.ts, inside its tenant scope,
// with no request behind them, so they send directly instead of via notify().

export const DIGEST_HOUR = 17;
// Reminders only go out during the working day, the reader's time.
const REMINDER_HOURS = { from: 8, to: 19 };
// Old enough history is left alone: the digest covers what came in since the
// last one, and a reminder for something a few days stale is noise.
const DIGEST_LOOKBACK_HOURS = 30;
const REMINDER_LOOKBACK_HOURS = 72;

const HOUR = 60 * 60 * 1000;

function localHour(timeZone: string, now: Date) {
  return Number(new Intl.DateTimeFormat("en-US", { timeZone, hour: "2-digit", hourCycle: "h23" }).format(now));
}

type Recipient = {
  id: string;
  email: string | null;
  emailNotificationsEnabled: boolean;
  timezone: string | null;
  phone: string | null;
  smsUnreadAlerts: boolean;
  smsOptedOutAt: Date | null;
  assignedFromUserId: string | null;
};

const RECIPIENT_SELECT = {
  id: true,
  email: true,
  emailNotificationsEnabled: true,
  timezone: true,
  phone: true,
  smsUnreadAlerts: true,
  smsOptedOutAt: true,
  assignedFromUserId: true,
} as const;

type Row = { id: string; userId: string; message: string; type: keyof typeof NOTIFICATION_HEADINGS; createdAt: Date };

function groupByUser(rows: Row[]) {
  const byUser = new Map<string, Row[]>();
  for (const r of rows) byUser.set(r.userId, [...(byUser.get(r.userId) ?? []), r]);
  return byUser;
}

function listHtml(rows: Row[], appUrl: string) {
  return `<ul style="margin:0;padding-left:18px">${rows
    .map((r) => `<li style="margin:6px 0"><a href="${notificationLink(appUrl, r.id)}" style="color:#1f2937">${escapeHtml(r.message)}</a></li>`)
    .join("")}</ul>`;
}

/** The 5 pm "today's updates" email of unread FYI notifications. */
export async function sendNotificationDigests(orgSlug: string, now = new Date()) {
  const org = await getOrgBySlug(orgSlug);
  if (!org) return { emailed: 0 };
  const orgTz = org.timezone || DEFAULT_TIMEZONE;

  const rows: Row[] = await db.notification.findMany({
    where: {
      read: false,
      digestedAt: null,
      type: { notIn: [...ACTION_NEEDED_TYPES] },
      createdAt: { gte: new Date(now.getTime() - DIGEST_LOOKBACK_HOURS * HOUR) },
    },
    select: { id: true, userId: true, message: true, type: true, createdAt: true },
    orderBy: { createdAt: "asc" },
  });
  if (rows.length === 0) return { emailed: 0 };

  const users = await db.user.findMany({ where: { id: { in: [...new Set(rows.map((r) => r.userId))] } }, select: RECIPIENT_SELECT });
  const { appUrl, brand } = await getEmailBranding();
  let emailed = 0;

  for (const [userId, mine] of groupByUser(rows)) {
    const user = users.find((u) => u.id === userId);
    // Not their 5 pm yet: these wait for it.
    if (user && localHour(user.timezone || orgTz, now) !== DIGEST_HOUR) continue;
    await db.notification.updateMany({ where: { id: { in: mine.map((r) => r.id) } }, data: { digestedAt: now } });
    if (!user?.email || !user.emailNotificationsEnabled) continue;
    const count = `${mine.length} update${mine.length === 1 ? "" : "s"}`;
    try {
      await sendEmail({
        to: user.email,
        subject: `Today in ${brand}: ${count}`,
        html: renderEmailLayout({
          heading: `Today's updates (${mine.length})`,
          bodyHtml: `<p style="margin:0 0 8px">Here's what happened today that you haven't seen yet.</p>${listHtml(mine, appUrl)}`,
          ctaLabel: `Open ${brand}`,
          ctaUrl: appUrl,
          preheader: mine[0].message,
          appUrl,
          brand,
        }),
      });
      emailed++;
    } catch (error) {
      console.error("Failed to send notification digest:", error);
    }
  }
  return { emailed };
}

/** One reminder for action-needed notifications left unread for a few hours. */
export async function sendUnreadReminders(orgSlug: string, now = new Date()) {
  const org = await getOrgBySlug(orgSlug);
  if (!org) return { emailed: 0, texted: 0 };
  const orgTz = org.timezone || DEFAULT_TIMEZONE;

  const rows: Row[] = await db.notification.findMany({
    where: {
      read: false,
      escalatedAt: null,
      type: { in: [...REMINDER_TYPES] },
      createdAt: {
        gte: new Date(now.getTime() - REMINDER_LOOKBACK_HOURS * HOUR),
        lte: new Date(now.getTime() - REMINDER_AFTER_HOURS * HOUR),
      },
    },
    select: { id: true, userId: true, message: true, type: true, createdAt: true },
    orderBy: { createdAt: "asc" },
  });
  if (rows.length === 0) return { emailed: 0, texted: 0 };

  const users: Recipient[] = await db.user.findMany({
    where: { id: { in: [...new Set(rows.map((r) => r.userId))] }, active: true },
    select: RECIPIENT_SELECT,
  });
  // A managing company's staff work here through a linked account: their
  // home account holds their number and text settings.
  const homes = await homeTextSettings(users.flatMap((u) => (u.assignedFromUserId ? [u.assignedFromUserId] : [])));
  const { appUrl, brand } = await getEmailBranding();
  let emailed = 0;
  let texted = 0;

  for (const [userId, mine] of groupByUser(rows)) {
    const user = users.find((u) => u.id === userId);
    if (user) {
      const hour = localHour(user.timezone || orgTz, now);
      // Overnight: wait for the morning.
      if (hour < REMINDER_HOURS.from || hour >= REMINDER_HOURS.to) continue;
    }
    await db.notification.updateMany({ where: { id: { in: mine.map((r) => r.id) } }, data: { escalatedAt: now } });
    if (!user) continue;

    const first = mine[0];
    const waiting = mine.length === 1 ? "Still waiting on you" : `${mine.length} things still waiting on you`;
    if (user.email && user.emailNotificationsEnabled) {
      try {
        await sendEmail({
          to: user.email,
          subject: mine.length === 1 ? `Reminder: ${first.message}` : `${waiting} in ${brand}`,
          html: renderEmailLayout({
            heading: waiting,
            bodyHtml:
              mine.length === 1
                ? `<p style="margin:0 0 4px;color:#6b7280">${NOTIFICATION_HEADINGS[first.type]}</p><p style="margin:0">${escapeHtml(first.message)}</p>`
                : `<p style="margin:0 0 8px">You haven't opened these yet:</p>${listHtml(mine, appUrl)}`,
            ctaLabel: mine.length === 1 ? `Open in ${brand}` : `Open ${brand}`,
            ctaUrl: mine.length === 1 ? notificationLink(appUrl, first.id) : appUrl,
            preheader: first.message,
            appUrl,
            brand,
          }),
        });
        emailed++;
      } catch (error) {
        console.error("Failed to send unread reminder email:", error);
      }
    }

    const source = user.assignedFromUserId ? homes.find((h) => h.id === user.assignedFromUserId) : user;
    const phone = source?.phone ? normalizePhone(source.phone) : null;
    if (source && phone && source.smsUnreadAlerts && !source.smsOptedOutAt) {
      const head = `${brand}: ${mine.length === 1 ? "waiting on you" : `${mine.length} things waiting on you`}: "`;
      const tail = `" ${notificationLink(appUrl, first.id)} Reply STOP to opt out.`;
      const body = head + fitSms(first.message, Math.max(40, 320 - head.length - tail.length)) + tail;
      // Logged against the person's row in this workspace.
      const result = await textUser({ id: user.id, phone, smsOptedOutAt: null }, body, { purpose: "UNREAD_REMINDER", entityId: first.id });
      if (result.ok) texted++;
    }
  }
  return { emailed, texted };
}
