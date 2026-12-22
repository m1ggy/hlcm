import { currentOrganization, db } from "@/lib/db";
import { ForbiddenError, requireRole } from "@/lib/rbac";
import { canSeeWeeklyReports } from "@/lib/client-weekly-report-access";
import { getDefaultInvoiceProfile, getInvoiceLogo } from "@/lib/invoice-profiles";
import { DEFAULT_TIMEZONE, toDateInputValue } from "@/lib/time-entries";
import { addDays, weekStartOf } from "@/lib/work-summary";
import { managedWorkspaceLinks } from "@/lib/workspace-assignments";
import { getClientWeek, type ClientWeekReport } from "@/lib/client-weekly-report";
import { generateClientWeeklyReportPdf, weekLabel, type WeeklyReportBranding } from "@/lib/client-weekly-report-pdf";
import { createZip } from "@/lib/zip";

// Making the client weekly report for people (docs/client-weekly-report-plan.md,
// Phase 3): who may, which week by default, the branding, file names, and
// the Reports page's list of every client with its "Download all" zip.

/** The roles that can open a client's page (getClient). */
const VIEW_ROLES = ["ADMIN", "MANAGER", "STAFF"] as const;

async function viewer() {
  const session = await requireRole([...VIEW_ROLES]);
  // Developers only until it's finished (src/lib/client-weekly-report-access.ts).
  if (!canSeeWeeklyReports(session.user.role)) throw new ForbiddenError();
  const org = await currentOrganization();
  return {
    actor: { userId: session.user.id, orgId: session.user.organizationId, role: session.user.role, name: session.user.name },
    name: session.user.name ?? null,
    org,
    timeZone: org.timezone || DEFAULT_TIMEZONE,
  };
}

/** Monday of last week (the last full week) in `timeZone`. */
export function lastWeekMonday(timeZone: string, now = new Date()) {
  return addDays(weekStartOf(toDateInputValue(now, timeZone)), -7);
}

/** The week picker's choices: last week first, then the `count - 1` before it, plus this week so far. */
export function weekChoices(timeZone: string, count = 8, now = new Date()) {
  const thisWeek = weekStartOf(toDateInputValue(now, timeZone));
  return [addDays(thisWeek, -7), ...Array.from({ length: count - 1 }, (_, i) => addDays(thisWeek, -7 * (i + 2))), thisWeek];
}

/** A YYYY-MM-DD Monday from the query string, else last week. */
export function parseWeek(value: string | null | undefined, timeZone: string) {
  if (value && /^\d{4}-\d{2}-\d{2}$/.test(value) && weekStartOf(value) === value) return value;
  return lastWeekMonday(timeZone);
}

function slug(text: string) {
  return text.replace(/[^A-Za-z0-9]+/g, "-").replace(/^-+|-+$/g, "").toLowerCase() || "client";
}

export function reportFilename(report: ClientWeekReport) {
  return `${slug(report.client.businessName || report.client.name)}-weekly-report-${report.week.from}.pdf`;
}

async function branding(org: { name: string }, preparedBy: string | null, timeZone: string): Promise<WeeklyReportBranding> {
  const profile = await getDefaultInvoiceProfile();
  return {
    orgName: profile?.name || org.name,
    logo: await getInvoiceLogo(profile),
    preparedBy,
    generatedOn: toDateInputValue(new Date(), timeZone),
  };
}

/** One client's report as a PDF. Throws for an unknown client (Prisma's not-found). */
export async function renderClientWeeklyReport(clientId: string, week: string | null) {
  const v = await viewer();
  const monday = parseWeek(week, v.timeZone);
  const report = await getClientWeek(v.actor, clientId, monday);
  const bytes = await generateClientWeeklyReportPdf(report, await branding(v.org, v.name, v.timeZone));
  return { bytes, filename: reportFilename(report) };
}

/** Run `fn` over `items`, a few at a time. */
async function mapLimit<T, R>(items: T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, async () => {
      while (next < items.length) {
        const i = next++;
        out[i] = await fn(items[i]);
      }
    })
  );
  return out;
}

export type WeeklyReportRow = {
  clientId: string;
  name: string;
  workspaces: string[];
  applications: number;
  totals: ClientWeekReport["totals"];
  quiet: boolean;
};

/**
 * Every client with something to report on: active clients with an active
 * application or a linked client workspace, each with the chosen week's
 * numbers. Plus the workspaces not linked to any client yet — they can't
 * get a report until they are.
 */
export async function listWeeklyReports(week: string | null) {
  const v = await viewer();
  const monday = parseWeek(week, v.timeZone);
  const workspaces = await managedWorkspaceLinks(v.org.id);
  const linkedIds = [...new Set(workspaces.flatMap((w) => (w.linkedClientId ? [w.linkedClientId] : [])))];
  const clients = await db.client.findMany({
    where: { active: true, OR: [{ applications: { some: { active: true } } }, { id: { in: linkedIds } }] },
    orderBy: { name: "asc" },
    select: { id: true, name: true, businessName: true },
  });
  const reports = await mapLimit(clients, 6, (c) => getClientWeek(v.actor, c.id, monday));
  const rows: WeeklyReportRow[] = reports.map((r, i) => ({
    clientId: clients[i].id,
    name: clients[i].businessName || clients[i].name,
    workspaces: r.workspaces.map((w) => w.name),
    applications: r.applications.length,
    totals: r.totals,
    quiet: r.quiet,
  }));
  return {
    monday,
    weeks: weekChoices(v.timeZone),
    rows,
    unlinked: workspaces.filter((w) => !w.linkedClientId).map((w) => ({ id: w.id, name: w.name })),
  };
}

/** Every listed client's report for the week, in one zip ("Download all"). Quiet weeks are left out unless `includeQuiet`. */
export async function renderAllWeeklyReports(week: string | null, opts: { includeQuiet?: boolean } = {}) {
  const v = await viewer();
  const monday = parseWeek(week, v.timeZone);
  const { rows } = await listWeeklyReports(monday);
  const brand = await branding(v.org, v.name, v.timeZone);
  const chosen = rows.filter((r) => opts.includeQuiet || !r.quiet);
  const files = await mapLimit(chosen, 4, async (row) => {
    const report = await getClientWeek(v.actor, row.clientId, monday);
    return { name: reportFilename(report), data: await generateClientWeeklyReportPdf(report, brand) };
  });
  return { bytes: createZip(files), filename: `weekly-reports-${monday}.zip`, count: files.length };
}

/** The week picker's choices with labels ("Dec 14 – Dec 20, 2026 (last week)"), for the client page. */
export async function weekPickerChoices() {
  const org = await currentOrganization();
  const weeks = weekChoices(org.timezone || DEFAULT_TIMEZONE);
  return weeks.map((w, i) => ({
    value: w,
    label: i === 0 ? `${weekLabel(w, addDays(w, 6))} (last week)` : i === weeks.length - 1 ? `${weekLabel(w, addDays(w, 6))} (this week so far)` : weekLabel(w, addDays(w, 6)),
  }));
}
