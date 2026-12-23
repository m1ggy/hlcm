// Runs once when the server process starts (see
// https://nextjs.org/docs/app/api-reference/file-conventions/instrumentation).
// This app runs as a single always-on Docker/Node process, not serverless,
// so an in-process interval is the simplest way to run scheduled work — no
// extra container, secret, or external scheduler needed.

import type { Instrumentation } from "next";
import { orgSlugFromHost } from "@/lib/tenant-host";

const DIGEST_HOUR = 8; // in each organization's own timezone (server's if unset)

// Per organization: the local date its digest last went out, so each org
// gets one digest a day at 8am *its* time, checked hourly.
const lastSentDate = new Map<string, string>();

function localHourAndDate(timezone: string | null, now: Date) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: timezone ?? undefined,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    hourCycle: "h23",
  }).formatToParts(now);
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? "";
  return { hour: Number(get("hour")), date: `${get("year")}-${get("month")}-${get("day")}` };
}

async function maybeSendDigest() {
  const { sendDueDateDigests } = await import("@/lib/due-date-digest");
  const { forEachActiveOrg } = await import("@/lib/db");
  const now = new Date();
  try {
    // Each org's data lives behind its own tenant scope (src/lib/db.ts) —
    // there's no request host here, so run the job once per org.
    await forEachActiveOrg("Due-date digest", async (org) => {
      const { hour, date } = localHourAndDate(org.timezone, now);
      if (hour < DIGEST_HOUR || lastSentDate.get(org.id) === date) return;
      lastSentDate.set(org.id, date);
      await sendDueDateDigests();
    });
  } catch (error) {
    console.error("Due-date digest run failed:", error);
  }
}

// Unlike the digest above (once a day, a single lastSentDate flag), meeting
// reminders are due at a different moment per Lead — dedupe lives on each
// Lead row itself (reminder24hSentAt/reminder30mSentAt), not here. This just
// needs to poll often enough that a 30-minutes-before reminder is still
// timely; no per-run state to track in this file at all.
async function tickMeetingReminders() {
  const { sendMeetingReminders } = await import("@/lib/meeting-reminders");
  const { forEachActiveOrg } = await import("@/lib/db");
  try {
    await forEachActiveOrg("Meeting reminders", () => sendMeetingReminders());
  } catch (error) {
    console.error("Meeting reminder run failed:", error);
  }
}

// Client weekly summaries (docs/workspace-tasks-plan.md, Phase 3): Claude
// writes each finished day's note and last week's paragraph, then the Monday
// email goes out. Idempotent per org (notes once, email marked sent), so
// hourly is fine; tasks-only workspaces only.
async function tickWorkSummaries() {
  const { runSummaryJob } = await import("@/lib/work-summary-notes");
  const { forEachActiveOrg } = await import("@/lib/db");
  try {
    await forEachActiveOrg("Work summaries", (org) => runSummaryJob(org.slug));
  } catch (error) {
    console.error("Work summary run failed:", error);
  }
}

// Client weekly reports (docs/client-weekly-report-plan.md, Phase 4): on
// Mondays from 8 am each company's time, last week's PDF goes to every client
// with "Send every Monday" on. Each send is logged and a week already sent is
// skipped, so hourly is fine.
async function tickWeeklyReports() {
  const { runWeeklyReportAutoSend } = await import("@/lib/client-weekly-report-send");
  const { forEachActiveOrg, currentOrganization } = await import("@/lib/db");
  try {
    await forEachActiveOrg("Client weekly reports", async (org) => {
      const home = await currentOrganization();
      const { sent } = await runWeeklyReportAutoSend({ id: org.id, name: home.name, timezone: org.timezone });
      if (sent) console.log(`Client weekly reports (${org.slug}): sent ${sent}`);
    });
  } catch (error) {
    console.error("Client weekly report run failed:", error);
  }
}

// End-of-day report reminders (docs/client-portal-eod-plan.md, decided D4):
// 6 pm in each person's / workspace's timezone; one notification per person
// per day doubles as the "sent" mark, so hourly is fine.
async function tickEodReminders() {
  const { runEodReminders } = await import("@/lib/eod-reminders");
  const { forEachActiveOrg } = await import("@/lib/db");
  try {
    await forEachActiveOrg("EOD reminders", (org) => runEodReminders(org.slug).then(() => undefined));
  } catch (error) {
    console.error("EOD reminder run failed:", error);
  }
}

// Notification follow-ups (src/lib/notification-followups.ts): the 5 pm digest
// of unread FYI notifications and the one reminder for action-needed ones
// left unread. Each notification row marks itself sent, so hourly is fine.
async function tickNotificationFollowups() {
  const { sendNotificationDigests, sendUnreadReminders } = await import("@/lib/notification-followups");
  const { forEachActiveOrg } = await import("@/lib/db");
  try {
    await forEachActiveOrg("Notification follow-ups", async (org) => {
      await sendUnreadReminders(org.slug);
      await sendNotificationDigests(org.slug);
    });
  } catch (error) {
    console.error("Notification follow-up run failed:", error);
  }
}

// Deletes desktop-tracker screenshots and activity older than 90 days (see
// src/lib/activity-retention.ts). Checked hourly, runs once per day.
let lastPurgeDate: string | null = null;

async function maybePurgeActivity() {
  const today = new Date().toDateString();
  if (lastPurgeDate === today) return;
  lastPurgeDate = today;
  const { purgeOldActivity } = await import("@/lib/activity-retention");
  const { forEachActiveOrg } = await import("@/lib/db");
  try {
    await forEachActiveOrg("Activity retention", async (org) => {
      const result = await purgeOldActivity();
      if (result.screenshots || result.intervals) {
        console.log(`Activity retention (${org.slug}): removed ${result.screenshots} screenshots and ${result.intervals} intervals older than ${result.cutoff.toISOString()}`);
      }
    });
  } catch (error) {
    console.error("Activity retention run failed:", error);
  }
}

// Deletes for good whatever has sat in a file Trash for 30 days (see
// src/lib/file-trash.ts). Checked hourly, runs once per day.
let lastTrashPurgeDate: string | null = null;

async function maybePurgeTrash() {
  const today = new Date().toDateString();
  if (lastTrashPurgeDate === today) return;
  lastTrashPurgeDate = today;
  const { purgeExpiredTrash } = await import("@/lib/file-trash");
  const { forEachActiveOrg } = await import("@/lib/db");
  try {
    await forEachActiveOrg("File trash", async (org) => {
      const result = await purgeExpiredTrash();
      if (result.files || result.folders) {
        console.log(`File trash (${org.slug}): removed ${result.files} files and ${result.folders} folders trashed before ${result.cutoff.toISOString()}`);
      }
    });
  } catch (error) {
    console.error("File trash purge failed:", error);
  }
}

export function register() {
  if (process.env.NEXT_RUNTIME === "edge") return;
  setInterval(maybeSendDigest, 60 * 60 * 1000);
  setInterval(tickMeetingReminders, 5 * 60 * 1000);
  setInterval(tickWorkSummaries, 60 * 60 * 1000);
  setInterval(tickEodReminders, 60 * 60 * 1000);
  setInterval(tickWeeklyReports, 60 * 60 * 1000);
  setInterval(tickNotificationFollowups, 60 * 60 * 1000);
  setInterval(maybePurgeActivity, 60 * 60 * 1000);
  setInterval(maybePurgeTrash, 60 * 60 * 1000);
}

// Next logs the error itself; this adds which tenant it happened in (from
// the request host — the same rule src/lib/tenant.ts uses), so an incident
// can be traced to one org. The digest ties it to what the user saw.
export const onRequestError: Instrumentation.onRequestError = (err, request, context) => {
  const hostHeader = request.headers.host;
  const host = Array.isArray(hostHeader) ? hostHeader[0] : hostHeader;
  const digest = typeof err === "object" && err !== null && "digest" in err ? String(err.digest) : undefined;
  const message = err instanceof Error ? err.message || err.name : String(err);
  console.error(
    `[tenant ${orgSlugFromHost(host) ?? "none"}] ${context.routeType} ${request.method} ${request.path} failed` +
      `${digest ? ` (digest ${digest})` : ""}: ${message}`
  );
};
