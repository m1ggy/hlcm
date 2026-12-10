import { currentOrganization, db } from "@/lib/db";
import { DEFAULT_TIMEZONE } from "@/lib/time-entries";
import { dayIn } from "@/lib/service-checklists";
import { checklistItemsDueByPerson, stuckLinesByPerson, type DigestChecklistItem } from "@/lib/checklist-digest";
import { sendEmail, renderEmailLayout, getEmailBranding } from "@/lib/email";
import { TASK_CLOSED_STATUSES } from "@/lib/task-status";
import { computeLicenseAlerts, computeEnvelopeAlerts } from "@/lib/aging-alerts";

const DUE_SOON_WINDOW_DAYS = 3;
// Matches computeLicenseAlerts' own 60-day warning threshold — the query
// below only needs to fetch licenses that could possibly produce an alert.
const LICENSE_WINDOW_DAYS = 60;
// Matches computeEnvelopeAlerts' own 60-day warning threshold, same reasoning.
const ENVELOPE_WINDOW_DAYS = 60;

function formatTask(task: { label: string; dueDate: Date | null; application: { name: string } | null }) {
  const scope = task.application ? task.application.name : "Standalone task";
  const due = task.dueDate ? task.dueDate.toLocaleDateString() : "";
  return `<li style="margin:4px 0"><strong>${scope}</strong> — ${task.label} <span style="color:#6b7280">(due ${due})</span></li>`;
}

type DigestTask = { label: string; dueDate: Date | null; application: { name: string } | null };

function formatLicense(license: { licenseType: string; expiryDate: Date; client: { name: string } }, now: Date) {
  const [alert] = computeLicenseAlerts(license.expiryDate, now);
  const color = alert?.severity === "critical" ? "#b91c1c" : "#92400e";
  return `<li style="margin:4px 0"><strong>${license.client.name}</strong> — ${license.licenseType} <span style="color:${color}">(${alert?.message ?? ""})</span></li>`;
}

// Licenses have no natural assignee (unlike tasks) — this section goes to
// every active ADMIN/MANAGER once per run, same content for all of them.
// Built once and reused rather than a per-recipient query.
async function buildLicenseSectionHtml(now: Date): Promise<string> {
  const windowEnd = new Date(now.getTime() + LICENSE_WINDOW_DAYS * 24 * 60 * 60 * 1000);
  const licenses = await db.clientLicense.findMany({
    where: { expiryDate: { lte: windowEnd }, client: { active: true } },
    select: { licenseType: true, expiryDate: true, client: { select: { name: true } } },
    orderBy: { expiryDate: "asc" },
  });
  if (licenses.length === 0) return "";
  return `<p style="margin:16px 0 4px;font-weight:600;color:#1f2937">Licenses expiring soon (${licenses.length})</p><ul style="margin:0;padding-left:18px">${licenses.map((l) => formatLicense(l, now)).join("")}</ul>`;
}

function formatEnvelope(
  envelope: {
    signerName: string;
    expiresAt: Date;
    application: { name: string } | null;
    clientAgreement: { client: { name: string } } | null;
  },
  now: Date
) {
  const [alert] = computeEnvelopeAlerts(envelope.expiresAt, now);
  const color = alert?.severity === "critical" ? "#b91c1c" : "#92400e";
  const scope = envelope.application?.name ?? envelope.clientAgreement?.client.name ?? "Unknown";
  return `<li style="margin:4px 0"><strong>${scope}</strong> — sent to ${envelope.signerName} <span style="color:${color}">(${alert?.message ?? ""})</span></li>`;
}

// Same "no natural per-recipient assignee, goes to every active
// ADMIN/MANAGER" shape as buildLicenseSectionHtml above — an outstanding
// envelope isn't owned by whoever it was sent to (they're often an
// external party, not an HCLM user), and DocusignEnvelope.sentById isn't
// necessarily still the right person to nag either, so this mirrors the
// license section's broadcast rather than a per-sender digest.
async function buildEnvelopeSectionHtml(now: Date): Promise<string> {
  const windowEnd = new Date(now.getTime() + ENVELOPE_WINDOW_DAYS * 24 * 60 * 60 * 1000);
  const envelopes = await db.docusignEnvelope.findMany({
    where: { status: { in: ["SENT", "DELIVERED"] }, expiresAt: { lte: windowEnd } },
    select: {
      signerName: true,
      expiresAt: true,
      application: { select: { name: true } },
      clientAgreement: { select: { client: { select: { name: true } } } },
    },
    orderBy: { expiresAt: "asc" },
  });
  const withExpiry = envelopes.filter((e): e is typeof e & { expiresAt: Date } => e.expiresAt !== null);
  if (withExpiry.length === 0) return "";
  return `<p style="margin:16px 0 4px;font-weight:600;color:#1f2937">Envelopes expiring soon (${withExpiry.length})</p><ul style="margin:0;padding-left:18px">${withExpiry.map((e) => formatEnvelope(e, now)).join("")}</ul>`;
}

// Groups every open task with a due date in the next few days (or already
// overdue) by assignee and sends each of them one digest email, with a
// licenses-expiring-soon section appended for ADMIN/MANAGER recipients (an
// ADMIN/MANAGER with no tasks due still gets a dedicated email for just
// that section, rather than being skipped). A task with multiple assignees
// shows up in every one of their digests. Meant to be invoked at most once
// a day — see src/instrumentation.ts for the scheduler.
export async function sendDueDateDigests() {
  const now = new Date();
  const { appUrl, brand } = await getEmailBranding();
  const windowEnd = new Date(now.getTime() + DUE_SOON_WINDOW_DAYS * 24 * 60 * 60 * 1000);

  const [tasks, licenseSectionHtml, envelopeSectionHtml, managers] = await Promise.all([
    db.task.findMany({
      where: {
        dueDate: { lte: windowEnd },
        status: { notIn: [...TASK_CLOSED_STATUSES] },
      },
      select: {
        label: true,
        dueDate: true,
        application: { select: { name: true } },
        assignees: { select: { user: { select: { id: true, email: true, emailNotificationsEnabled: true } } } },
      },
    }),
    buildLicenseSectionHtml(now),
    buildEnvelopeSectionHtml(now),
    db.user.findMany({
      where: { role: { in: ["ADMIN", "OWNER", "MANAGER"] }, active: true, emailNotificationsEnabled: true },
      select: { id: true, email: true },
    }),
  ]);

  // Client workspaces' checklists and stuck end-of-day lines
  // (docs/service-checklists-plan.md, Phase 3) — only for a managing company.
  const org = await currentOrganization();
  const today = dayIn(now, org.timezone || DEFAULT_TIMEZONE);
  const [checklistItems, stuck] =
    org.kind === "FULL"
      ? await Promise.all([checklistItemsDueByPerson(org.id, today, DUE_SOON_WINDOW_DAYS), stuckLinesByPerson(today)])
      : [new Map<string, DigestChecklistItem[]>(), { day: null, people: [] }];
  const stuckSectionHtml = buildStuckSectionHtml(stuck);

  const byAssignee = new Map<string, { user: { email: string | null; emailNotificationsEnabled: boolean }; tasks: DigestTask[] }>();
  for (const task of tasks) {
    const { assignees, ...digestTask } = task;
    for (const { user } of assignees) {
      const existing = byAssignee.get(user.id);
      if (existing) existing.tasks.push(digestTask);
      else byAssignee.set(user.id, { user, tasks: [digestTask] });
    }
  }
  // People with only checklist items due still get the digest.
  const missing = [...checklistItems.keys()].filter((id) => !byAssignee.has(id));
  if (missing.length) {
    const users = await db.user.findMany({ where: { id: { in: missing }, active: true }, select: { id: true, email: true, emailNotificationsEnabled: true } });
    for (const u of users) byAssignee.set(u.id, { user: u, tasks: [] });
  }

  const managerIdsWithTaskDigest = new Set<string>();

  for (const [userId, { user, tasks: userTasks }] of byAssignee) {
    if (!user.emailNotificationsEnabled) continue;

    const overdue = userTasks.filter((t) => t.dueDate && t.dueDate.getTime() < now.getTime());
    const dueSoon = userTasks.filter((t) => !overdue.includes(t));
    const checklist = checklistItems.get(userId) ?? [];
    const total = overdue.length + dueSoon.length + checklist.length;
    if (total === 0) continue;
    // Appended into this same email rather than a second one, for
    // whichever assignees also happen to be an ADMIN/MANAGER.
    const isManager = managers.some((m) => m.id === userId);
    if (isManager) managerIdsWithTaskDigest.add(userId);

    const sections = [
      overdue.length
        ? `<p style="margin:0 0 4px;font-weight:600;color:#b91c1c">Overdue (${overdue.length})</p><ul style="margin:0 0 16px;padding-left:18px">${overdue.map(formatTask).join("")}</ul>`
        : "",
      dueSoon.length
        ? `<p style="margin:0 0 4px;font-weight:600;color:#1f2937">Due in the next ${DUE_SOON_WINDOW_DAYS} days (${dueSoon.length})</p><ul style="margin:0;padding-left:18px">${dueSoon.map(formatTask).join("")}</ul>`
        : "",
      buildChecklistSectionHtml(checklist),
      isManager ? licenseSectionHtml + envelopeSectionHtml + stuckSectionHtml : "",
    ].join("");

    try {
      await sendEmail({
        to: user.email,
        subject: `${total} task${total === 1 ? "" : "s"} need${total === 1 ? "s" : ""} your attention`,
        html: renderEmailLayout({
          heading: "Daily task digest",
          bodyHtml: sections,
          ctaLabel: "View your tasks",
          ctaUrl: `${appUrl}/tasks`,
          preheader: `${total} task${total === 1 ? "" : "s"} due or overdue`,
          appUrl,
          brand,
        }),
      });
    } catch (error) {
      console.error("Failed to send due-date digest:", error);
    }
  }

  // Every other active ADMIN/MANAGER (no tasks due, so no digest email
  // above to append to) still gets a dedicated email when there's
  // something expiring soon or stuck — those sections aren't lost just
  // because they have no open tasks.
  const managerSectionHtml = licenseSectionHtml + envelopeSectionHtml + stuckSectionHtml;
  // Only stuck lines (nothing expiring): titled and linked for that.
  const stuckOnly = Boolean(stuckSectionHtml) && !(licenseSectionHtml + envelopeSectionHtml);
  if (managerSectionHtml) {
    for (const manager of managers) {
      if (managerIdsWithTaskDigest.has(manager.id)) continue;
      try {
        await sendEmail({
          to: manager.email,
          subject: stuckOnly ? "Stuck items on end-of-day reports" : "Licenses/envelopes expiring soon",
          html: renderEmailLayout({
            heading: stuckOnly ? "Manager digest" : "Expiry digest",
            bodyHtml: managerSectionHtml,
            ctaLabel: stuckOnly ? "Open team progress" : "View clients",
            ctaUrl: stuckOnly ? `${appUrl}/eod/team` : `${appUrl}/clients`,
            preheader: "Licenses, DocuSign envelopes or end-of-day items that need a look",
            appUrl,
            brand,
          }),
        });
      } catch (error) {
        console.error("Failed to send expiry digest:", error);
      }
    }
  }
}

const esc = (v: string) => v.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const shortDay = (day: string) => new Date(`${day}T12:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });

/** "Client checklists": the person's checklist items in client workspaces, overdue first. */
export function buildChecklistSectionHtml(items: DigestChecklistItem[]) {
  if (items.length === 0) return "";
  const rows = [...items]
    .sort((a, b) => Number(b.overdue) - Number(a.overdue) || a.due.localeCompare(b.due))
    .map(
      (i) =>
        `<li style="margin:4px 0"><strong>${esc(i.workspace)}</strong> · ${esc(i.checklist)} — ${esc(i.title)} <span style="color:${i.overdue ? "#b91c1c" : "#6b7280"}">(${i.overdue ? "overdue, was due" : "due"} ${shortDay(i.due)})</span></li>`
    )
    .join("");
  const overdue = items.filter((i) => i.overdue).length;
  return `<p style="margin:16px 0 4px;font-weight:600;color:${overdue ? "#b91c1c" : "#1f2937"}">Client checklists (${items.length}${overdue ? `, ${overdue} overdue` : ""})</p><ul style="margin:0;padding-left:18px">${rows}</ul>`;
}

/** Managers: end-of-day lines repeated 3+ reports in a row with no status change. */
export function buildStuckSectionHtml(stuck: { day: string | null; people: { name: string; lines: { title: string; reports: number }[] }[] }) {
  if (!stuck.day || stuck.people.length === 0) return "";
  const rows = stuck.people
    .map((p) => `<li style="margin:4px 0"><strong>${esc(p.name)}</strong> — ${p.lines.map((l) => `${esc(l.title)} <span style="color:#92400e">(${l.reports} reports)</span>`).join("; ")}</li>`)
    .join("");
  const n = stuck.people.reduce((sum, p) => sum + p.lines.length, 0);
  return `<p style="margin:16px 0 4px;font-weight:600;color:#92400e">Stuck on end-of-day reports (${n})</p><p style="margin:0 0 4px;color:#6b7280;font-size:13px">On ${shortDay(stuck.day)}'s reports, repeated report after report with no status change.</p><ul style="margin:0;padding-left:18px">${rows}</ul>`;
}
