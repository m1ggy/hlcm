import { db } from "@/lib/db";
import { recordAudit } from "@/lib/audit";
import { sendEmail, renderEmailLayout, getEmailBranding } from "@/lib/email";
import { escapeHtml } from "@/lib/notifications";
import { saveUploadedFile } from "@/lib/storage";
import { UserFacingError } from "@/lib/user-facing-error";
import { getDefaultInvoiceProfile, getInvoiceLogo } from "@/lib/invoice-profiles";
import { DEFAULT_TIMEZONE, toDateInputValue } from "@/lib/time-entries";
import { addDays, weekStartOf } from "@/lib/work-summary";
import { getClientWeek, type ClientWeekReport } from "@/lib/client-weekly-report";
import { generateClientWeeklyReportPdf, weekLabel, type WeeklyReportBranding } from "@/lib/client-weekly-report-pdf";
import { workspaceContactsForClient, type AssignmentActor } from "@/lib/workspace-assignments";

// Sending the client weekly report (docs/client-weekly-report-plan.md,
// Phase 4): "Email to client" from the report dialog, and the optional
// Monday send. Each send is emailed with the PDF attached, logged in
// client_weekly_report_sends, and, when the client has an application,
// kept as an OUTBOUND correspondence entry on it with the PDF — internal
// (not client-visible), so next week's report doesn't list it.
//
// Takes an actor rather than reading the session (the Monday job has none);
// src/lib/actions/client-weekly-report.ts wraps these for the pages.
// Runs in the managing company's tenant.

export const MAX_RECIPIENTS = 10;
/** The Monday send goes out from this hour on, in the managing company's timezone. */
export const AUTO_SEND_HOUR = 8;

const EMAIL_RE = /^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/;

/** Lower-cased, de-duplicated, checked. Accepts a list or one string split on commas, semicolons, spaces. */
export function cleanRecipients(input: string | string[]) {
  const parts = (Array.isArray(input) ? input : [input]).flatMap((s) => s.split(/[\s,;]+/)).map((s) => s.trim().toLowerCase()).filter(Boolean);
  const out = [...new Set(parts)];
  const bad = out.find((e) => !EMAIL_RE.test(e));
  if (bad) throw new UserFacingError(`"${bad}" isn't an email address`);
  if (out.length > MAX_RECIPIENTS) throw new UserFacingError(`Send to at most ${MAX_RECIPIENTS} people at a time`);
  return out;
}

function slug(text: string) {
  return text.replace(/[^A-Za-z0-9]+/g, "-").replace(/^-+|-+$/g, "").toLowerCase() || "client";
}

export function reportFilename(report: ClientWeekReport) {
  return `${slug(report.client.businessName || report.client.name)}-weekly-report-${report.week.from}.pdf`;
}

/** The default invoice profile's logo and name, else the workspace's name. */
export async function reportBranding(orgName: string, preparedBy: string | null, timeZone: string): Promise<WeeklyReportBranding> {
  const profile = await getDefaultInvoiceProfile();
  return {
    orgName: profile?.name || orgName,
    logo: await getInvoiceLogo(profile),
    preparedBy,
    generatedOn: toDateInputValue(new Date(), timeZone),
  };
}

export type RecipientSuggestion = { email: string; label: string };

/**
 * Who the report could go to: the client's business email, owners and
 * contacts, and the owner/client accounts in its linked client workspaces.
 */
export async function recipientSuggestions(homeOrgId: string, clientId: string): Promise<RecipientSuggestion[]> {
  const client = await db.client.findUniqueOrThrow({
    where: { id: clientId },
    select: {
      businessEmail: true,
      businessName: true,
      name: true,
      owners: { select: { name: true, email: true } },
      contacts: { select: { name: true, role: true, email: true }, orderBy: { createdAt: "asc" } },
    },
  });
  const workspaceUsers = await workspaceContactsForClient(homeOrgId, clientId);
  const out: RecipientSuggestion[] = [];
  const add = (email: string | null | undefined, label: string) => {
    const e = email?.trim().toLowerCase();
    if (e && EMAIL_RE.test(e) && !out.some((s) => s.email === e)) out.push({ email: e, label });
  };
  add(client.businessEmail, `${client.businessName || client.name} (business)`);
  for (const o of client.owners) add(o.email, `${o.name} (owner)`);
  for (const c of client.contacts) add(c.email, c.role ? `${c.name} (${c.role})` : c.name);
  for (const u of workspaceUsers) add(u.email, `${u.name ?? u.email} (${u.workspaceName})`);
  return out;
}

/** Everything the dialog's Send panel shows. */
export async function weeklyReportSendInfo(homeOrgId: string, clientId: string) {
  const [client, suggestions, sends] = await Promise.all([
    db.client.findUniqueOrThrow({
      where: { id: clientId },
      select: { weeklyReportRecipients: true, weeklyReportAutoSend: true, weeklyReportAutoBy: { select: { name: true } } },
    }),
    recipientSuggestions(homeOrgId, clientId),
    db.clientWeeklyReportSend.findMany({
      where: { clientId },
      orderBy: { sentAt: "desc" },
      take: 20,
      select: { id: true, week: true, recipients: true, automatic: true, sentAt: true, sentBy: { select: { name: true } } },
    }),
  ]);
  return {
    recipients: client.weeklyReportRecipients,
    autoSend: client.weeklyReportAutoSend,
    autoSendBy: client.weeklyReportAutoBy?.name ?? null,
    suggestions,
    sends: sends.map((s) => ({
      id: s.id,
      week: s.week.toISOString().slice(0, 10),
      recipients: s.recipients,
      automatic: s.automatic,
      sentAt: s.sentAt.toISOString(),
      sentBy: s.sentBy?.name ?? null,
    })),
  };
}

/**
 * Saves who the report goes to and the Monday switch. Turning it on needs
 * at least one recipient; the Monday send is made in `actor`'s name.
 */
export async function saveWeeklyReportSettings(actor: AssignmentActor, clientId: string, input: { recipients: string[]; autoSend: boolean }) {
  const recipients = cleanRecipients(input.recipients);
  if (input.autoSend && recipients.length === 0) throw new UserFacingError("Add at least one email before turning on the Monday send");
  const before = await db.client.findUniqueOrThrow({ where: { id: clientId }, select: { weeklyReportRecipients: true, weeklyReportAutoSend: true } });
  await db.client.update({
    where: { id: clientId },
    data: {
      weeklyReportRecipients: recipients,
      weeklyReportAutoSend: input.autoSend,
      ...(input.autoSend && !before.weeklyReportAutoSend ? { weeklyReportAutoById: actor.userId } : {}),
    },
  });
  if (before.weeklyReportAutoSend !== input.autoSend) {
    await recordAudit({ entityType: "Client", entityId: clientId, action: "update", actorId: actor.userId, field: "weeklyReportAutoSend", oldValue: before.weeklyReportAutoSend, newValue: input.autoSend });
  }
  if (before.weeklyReportRecipients.join(", ") !== recipients.join(", ")) {
    await recordAudit({ entityType: "Client", entityId: clientId, action: "update", actorId: actor.userId, field: "weeklyReportRecipients", oldValue: before.weeklyReportRecipients.join(", "), newValue: recipients.join(", ") });
  }
}

function emailHtml(report: ClientWeekReport, opts: { orgName: string; preparedBy: string | null; message: string | null; appUrl: string; brand: string }) {
  const week = weekLabel(report.week.from, report.week.to);
  const t = report.totals;
  const numbers = [
    [t.completed, "completed"],
    [t.updates, t.updates === 1 ? "update" : "updates"],
    [t.correspondenceIn + t.correspondenceOut, "emails & letters"],
    [t.files, t.files === 1 ? "document" : "documents"],
  ]
    .filter(([n]) => Number(n) > 0)
    .map(([n, label]) => `${n} ${label}`)
    .join(" · ");
  const message = opts.message?.trim()
    ? opts.message
        .trim()
        .split(/\n{2,}/)
        .map((p) => `<p style="margin:0 0 12px">${escapeHtml(p).replace(/\n/g, "<br>")}</p>`)
        .join("")
    : "";
  const name = escapeHtml(report.client.businessName || report.client.name);
  return renderEmailLayout({
    heading: "Weekly report",
    bodyHtml:
      message +
      `<p style="margin:0 0 12px">Attached is ${name}'s weekly report for ${escapeHtml(week)}.</p>` +
      (report.quiet ? `<p style="margin:0 0 12px">No activity was recorded this week.</p>` : numbers ? `<p style="margin:0 0 12px;color:#4a5668">${escapeHtml(numbers)}</p>` : "") +
      (opts.preparedBy ? `<p style="margin:0">— ${escapeHtml(opts.preparedBy)}, ${escapeHtml(opts.orgName)}</p>` : ""),
    preheader: `${report.client.businessName || report.client.name}: weekly report for ${week}`,
    appUrl: opts.appUrl,
    brand: opts.brand,
    footerHtml: `Sent by ${escapeHtml(opts.orgName)}. Reply to this email with any questions about the report.`,
  });
}

/** The client's most recently touched active application, to keep the sent report on. */
async function logTarget(clientId: string) {
  return db.application.findFirst({ where: { clientId, active: true }, orderBy: { updatedAt: "desc" }, select: { id: true } });
}

async function logCorrespondence(opts: { clientId: string; actorId: string; subject: string; recipients: string[]; fromParty: string; filename: string; bytes: Uint8Array; body: string }) {
  const app = await logTarget(opts.clientId);
  if (!app) return null;
  const entry = await db.correspondence.create({
    data: {
      applicationId: app.id,
      clientId: opts.clientId,
      kind: "EMAIL",
      direction: "OUTBOUND",
      subject: opts.subject.slice(0, 500),
      fromParty: opts.fromParty,
      toParty: opts.recipients.join(", "),
      occurredAt: new Date(),
      body: opts.body,
      clientVisible: false,
      createdById: opts.actorId,
    },
  });
  const file = new File([new Uint8Array(opts.bytes)], opts.filename, { type: "application/pdf" });
  try {
    const { storageKey, sizeBytes, generation } = await saveUploadedFile(file);
    await db.fileAsset.create({
      data: {
        correspondenceId: entry.id,
        applicationId: app.id,
        fileName: opts.filename,
        storageKey,
        mimeType: "application/pdf",
        sizeBytes,
        uploadedById: opts.actorId,
        versions: { create: { version: 1, generation, fileName: opts.filename, mimeType: "application/pdf", sizeBytes, uploadedById: opts.actorId } },
      },
    });
  } catch (error) {
    // The email already went: keep the entry without its copy of the PDF.
    console.error("Weekly report: couldn't store the sent PDF", error);
  }
  await recordAudit({ entityType: "Application", entityId: app.id, action: "add_correspondence", actorId: opts.actorId, field: "correspondence", newValue: entry.subject });
  return entry.id;
}

/**
 * Emails one week's report to `recipients` with the PDF attached, and logs
 * it. `monday` is the report's Monday (YYYY-MM-DD). Access to the client is
 * the caller's check.
 */
export async function sendClientWeeklyReport(
  actor: AssignmentActor & { name?: string | null },
  clientId: string,
  monday: string,
  input: { recipients: string[]; message?: string | null; automatic?: boolean },
  home: { name: string; timezone: string | null }
) {
  if (weekStartOf(monday) !== monday) throw new UserFacingError("Pick a week");
  const recipients = cleanRecipients(input.recipients);
  if (recipients.length === 0) throw new UserFacingError("Add at least one email to send it to");
  const timeZone = home.timezone || DEFAULT_TIMEZONE;
  const preparedBy = actor.name ?? null;
  const report = await getClientWeek(actor, clientId, monday);
  const brand = await reportBranding(home.name, preparedBy, timeZone);
  const bytes = await generateClientWeeklyReportPdf(report, brand);
  const filename = reportFilename(report);
  const clientName = report.client.businessName || report.client.name;
  const subject = `Weekly report: ${clientName}, ${weekLabel(report.week.from, report.week.to)}`;
  const branding = await getEmailBranding();

  await sendEmail({
    to: recipients,
    subject,
    html: emailHtml(report, { orgName: brand.orgName, preparedBy, message: input.message ?? null, appUrl: branding.appUrl, brand: brand.orgName }),
    attachments: [{ filename, content: bytes }],
  });

  const body = [input.message?.trim(), input.automatic ? "Sent automatically (Monday weekly report)." : null].filter(Boolean).join("\n\n") || null;
  const correspondenceId = await logCorrespondence({
    clientId,
    actorId: actor.userId,
    subject,
    recipients,
    fromParty: brand.orgName,
    filename,
    bytes,
    body: body ?? `Weekly report for ${weekLabel(report.week.from, report.week.to)}, PDF attached.`,
  });
  const send = await db.clientWeeklyReportSend.create({
    data: {
      clientId,
      week: new Date(`${monday}T00:00:00Z`),
      recipients,
      automatic: Boolean(input.automatic),
      sentById: input.automatic ? null : actor.userId,
      correspondenceId,
    },
  });
  await recordAudit({ entityType: "Client", entityId: clientId, action: "send_weekly_report", actorId: actor.userId, field: monday, newValue: recipients.join(", ") });
  return { id: send.id, recipients, week: monday, quiet: report.quiet, loggedOnApplication: Boolean(correspondenceId) };
}

/** YYYY-MM-DD and hour now in `timeZone`. */
function localNow(timeZone: string, now: Date) {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", hourCycle: "h23" }).formatToParts(now);
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? "";
  return { today: `${get("year")}-${get("month")}-${get("day")}`, hour: Number(get("hour")) };
}

/**
 * The Monday send, for one managing company (call inside runAsTenant; the
 * hourly job in src/instrumentation.ts). On Mondays from 8 am its time,
 * every client with the switch on gets last week's report, once: a week
 * already emailed (by hand or automatically) is skipped, and so is a quiet
 * week. Safe to run every hour.
 */
export async function runWeeklyReportAutoSend(home: { id: string; name: string; timezone: string | null }, now = new Date()) {
  const timeZone = home.timezone || DEFAULT_TIMEZONE;
  const { today, hour } = localNow(timeZone, now);
  if (weekStartOf(today) !== today || hour < AUTO_SEND_HOUR) return { sent: 0, skipped: 0 };
  const monday = addDays(today, -7);
  const clients = await db.client.findMany({
    where: { active: true, weeklyReportAutoSend: true, weeklyReportAutoById: { not: null } },
    select: {
      id: true,
      weeklyReportRecipients: true,
      weeklyReportAutoBy: { select: { id: true, name: true, role: true, active: true } },
      weeklyReportSends: { where: { week: new Date(`${monday}T00:00:00Z`) }, select: { id: true }, take: 1 },
    },
  });
  let sent = 0;
  let skipped = 0;
  for (const c of clients) {
    const by = c.weeklyReportAutoBy;
    if (c.weeklyReportSends.length || !by?.active || c.weeklyReportRecipients.length === 0) {
      skipped++;
      continue;
    }
    const actor = { userId: by.id, orgId: home.id, role: by.role, name: by.name };
    try {
      const report = await getClientWeek(actor, c.id, monday);
      if (report.quiet) {
        skipped++;
        continue;
      }
      await sendClientWeeklyReport(actor, c.id, monday, { recipients: c.weeklyReportRecipients, automatic: true }, home);
      sent++;
    } catch (error) {
      console.error(`Weekly report: Monday send failed for client ${c.id}`, error);
    }
  }
  return { sent, skipped };
}
