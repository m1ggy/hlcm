import { after } from "next/server";
import { currentOrg, db, runAsTenant } from "@/lib/db";
import { sendEmail, renderEmailLayout, getEmailBranding } from "@/lib/email";
import { ENTITY_LINKS } from "@/lib/entity-links";
import { isActionNeeded } from "@/lib/notification-tiers";
import type { $Enums } from "@/generated/prisma/client";

type NotifyEntry = {
  userId: string;
  type: $Enums.NotificationType;
  message: string;
  entityType: string;
  entityId: string;
};

/**
 * Where a notification's link goes: /n/<id> marks it read for whoever opens
 * it, then sends them on to the thing itself (src/app/n/[id]/route.ts).
 * Emails, desktop alerts and browser alerts all use it, so opening one from
 * anywhere clears it from the bell and stops its reminder.
 */
export function notificationLink(appUrl: string, notificationId: string) {
  return `${appUrl}/n/${notificationId}`;
}

export function notificationPath(entityType: string, entityId: string) {
  return ENTITY_LINKS.staff[entityType]?.(entityId) ?? "/";
}

// Short label shown above the message in the email — the message itself
// already reads as a full sentence (see every notify() call site), this
// just gives the reader a category to scan before reading it.
export const NOTIFICATION_HEADINGS: Record<$Enums.NotificationType, string> = {
  TASK_ASSIGNED: "Task assigned to you",
  TASK_REASSIGNED: "Task assigned to you",
  TASK_REVIEW_REQUESTED: "Review requested",
  TASK_STATUS_CHANGED: "Task status changed",
  APPLICATION_STATUS_CHANGED: "Status update",
  APPLICATION_SHARED: "You've been given access",
  MENTIONED: "You were mentioned",
  INVOICE_PAID: "Invoice paid",
  LEAD_BOOKED: "New lead booked",
  LEAD_CANCELED: "Lead canceled",
  MEETING_REMINDER: "Meeting reminder",
  ENVELOPE_COMPLETED: "Envelope signed",
  ENVELOPE_DECLINED: "Envelope declined",
  CARE_RECIPIENT_ASSIGNED: "New care recipient",
  CARE_INCIDENT_REPORTED: "Caregiver reported a concern",
  PAYROLL_PAID: "Payment sent",
  PAYROLL_PROBLEM_REPORTED: "Payment problem reported",
  WORK_TASK_ASSIGNED: "Task assigned to you",
  WORK_TASK_COMMENTED: "New comment",
  WORK_TASK_REQUESTED: "New task request",
  EOD_REMINDER: "End-of-day report",
  EOD_COMMENTED: "Comment on your report",
  FORM_SUBMITTED: "New form submission",
  WORK_TASK_URGENT: "Task marked urgent",
  WORK_TASK_NUDGED: "A nudge on your task",
  WORK_TASK_COMPLETED: "Checklist item completed",
};

export function escapeHtml(value: string) {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}

// Fire-and-forget from inside a mutation — never let a notification failure
// break the actual action, and never notify a user about their own action.
// Only action-needed notifications are emailed straight away; FYI ones wait
// for the evening digest (src/lib/notification-followups.ts), so the emails
// people do get are worth opening.
export async function notify(entry: NotifyEntry, actorId: string) {
  if (entry.userId === actorId) return;
  const created = await db.notification.create({ data: entry, select: { id: true } });
  if (!isActionNeeded(entry.type)) return;

  // after() runs once the response is sent, where the request host may no
  // longer be readable (Server Components can't use request APIs in after()),
  // so pin the tenant now and re-enter it explicitly.
  const org = await currentOrg();
  after(() => runAsTenant(org, async () => {
    try {
      const user = await db.user.findUnique({
        where: { id: entry.userId },
        select: { email: true, emailNotificationsEnabled: true },
      });
      if (!user?.email || !user.emailNotificationsEnabled) return;

      const { appUrl, brand } = await getEmailBranding();
      const link = notificationLink(appUrl, created.id);
      await sendEmail({
        to: user.email,
        subject: entry.message,
        html: renderEmailLayout({
          heading: NOTIFICATION_HEADINGS[entry.type],
          // Messages carry what people typed (task titles, a nudge's note).
          bodyHtml: `<p style="margin:0">${escapeHtml(entry.message)}</p>`,
          ctaLabel: `View in ${brand}`,
          ctaUrl: link,
          preheader: entry.message,
          appUrl,
          brand,
        }),
      });
    } catch (error) {
      // A Resend outage or missing config must never surface to the user —
      // the in-app notification above already landed regardless.
      console.error("Failed to send notification email:", error);
    }
  }));
}
