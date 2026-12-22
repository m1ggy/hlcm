import { PDFDocument, StandardFonts, rgb, type PDFFont } from "pdf-lib";
import { MARGIN, PAGE_SIZE, drawFitted, drawLogoOrName, embedPdfFont, wrapText } from "@/lib/invoice-pdf";
import type { ClientWeekReport, ReportPlace, ReportWorkItem } from "@/lib/client-weekly-report";

// The client weekly report as a PDF (docs/client-weekly-report-plan.md,
// Phase 2). Pure drawing: the data comes from getClientWeek
// (src/lib/client-weekly-report.ts) and the branding from the caller, so
// this never touches the database. Sections appear in the order a client
// reads them and are left out when empty; a quiet week still gets a page.
// Completed work is grouped by application / project (decided R4); no
// billing section yet (R5).

export type WeeklyReportBranding = {
  /** The managing company's name: the wordmark when there's no logo, and the footer. */
  orgName: string;
  logo?: { bytes: Uint8Array; mimeType: string } | null;
  /** "Prepared by" under the client's name. */
  preparedBy?: string | null;
  /** YYYY-MM-DD, for the footer. */
  generatedOn: string;
};

const WIDTH = PAGE_SIZE[0] - MARGIN * 2;
const RIGHT = PAGE_SIZE[0] - MARGIN;
const BOTTOM = MARGIN + 18; // room for the footer
const INK = rgb(0.13, 0.15, 0.18);
const MUTED = rgb(0.42, 0.45, 0.5);
const ACCENT = rgb(0.12, 0.31, 0.47);
const LIGHT = rgb(0.94, 0.95, 0.97);
const RULE = rgb(0.85, 0.87, 0.9);
const WARN = rgb(0.72, 0.18, 0.13);
const GOOD = rgb(0.15, 0.5, 0.3);
/** At most this many "Coming up" lines; the rest are counted. */
export const UPCOMING_LIMIT = 15;

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const parts = (day: string) => {
  const d = new Date(`${day}T00:00:00Z`);
  return { y: d.getUTCFullYear(), m: MONTHS[d.getUTCMonth()], d: d.getUTCDate(), wd: WEEKDAYS[d.getUTCDay()] };
};
/** "Dec 3" */
export const shortDay = (day: string) => `${parts(day).m} ${parts(day).d}`;
/** "Thu, Dec 3" */
const weekDay = (day: string) => `${parts(day).wd}, ${shortDay(day)}`;
/** "Nov 30 – Dec 6, 2026" */
export function weekLabel(from: string, to: string) {
  const a = parts(from);
  const b = parts(to);
  return a.y === b.y ? `${shortDay(from)} – ${shortDay(to)}, ${b.y}` : `${shortDay(from)}, ${a.y} – ${shortDay(to)}, ${b.y}`;
}

/** The heading a work item is grouped under. */
export function placeLabel(place: ReportPlace, workspaceCount: number) {
  if (place.kind === "application") return place.name;
  if (place.kind === "workspace") return workspaceCount > 1 ? `${place.projectName} (${place.workspaceName})` : place.projectName;
  return "General";
}

/** Completed work by application / project, in the order each place first shows up. */
export function groupWork(work: ReportWorkItem[], workspaceCount: number) {
  const groups = new Map<string, ReportWorkItem[]>();
  for (const w of work) {
    const key = placeLabel(w.place, workspaceCount);
    groups.set(key, [...(groups.get(key) ?? []), w]);
  }
  // "General" last: it's whatever isn't tied to an application.
  return [...groups.entries()].sort(([a], [b]) => Number(a === "General") - Number(b === "General")).map(([title, items]) => ({ title, items }));
}

export async function generateClientWeeklyReportPdf(report: ClientWeekReport, branding: WeeklyReportBranding): Promise<Uint8Array> {
  const pdf = await PDFDocument.create();
  pdf.setTitle(`Weekly report – ${report.client.businessName || report.client.name} – ${weekLabel(report.week.from, report.week.to)}`);
  pdf.setAuthor(branding.orgName);
  const font = await embedPdfFont(pdf, StandardFonts.Helvetica);
  const bold = await embedPdfFont(pdf, StandardFonts.HelveticaBold);
  const TOP = PAGE_SIZE[1] - MARGIN;
  const cursor = { page: pdf.addPage(PAGE_SIZE), y: TOP };
  /** A new page when fewer than `h` points are left above the footer. */
  const ensure = (h: number) => {
    if (cursor.y - h >= BOTTOM) return false;
    cursor.page = pdf.addPage(PAGE_SIZE);
    cursor.y = TOP;
    return true;
  };
  const text = (s: string, x: number, opts: { f?: PDFFont; size?: number; color?: ReturnType<typeof rgb> } = {}) =>
    cursor.page.drawText(s, { x, y: cursor.y, size: opts.size ?? 10, font: opts.f ?? font, color: opts.color ?? INK });
  /** Wrapped lines at x, `size`, moving down; keeps each line on a page. */
  const paragraph = (s: string, x: number, maxWidth: number, opts: { f?: PDFFont; size?: number; color?: ReturnType<typeof rgb>; lineHeight?: number } = {}) => {
    const size = opts.size ?? 10;
    const lh = opts.lineHeight ?? size + 4;
    for (const line of wrapText(s, opts.f ?? font, size, maxWidth)) {
      ensure(lh);
      text(line, x, { ...opts, size });
      cursor.y -= lh;
    }
  };
  const linesOf = (s: string, maxWidth: number, size = 10, f = font) => wrapText(s, f, size, maxWidth).length;
  /** A section heading, kept on the same page as at least `firstRow` points of what follows. */
  const heading = (title: string, firstRow: number) => {
    cursor.y -= 10;
    ensure(30 + firstRow);
    text(title.toUpperCase(), MARGIN, { f: bold, size: 9, color: ACCENT });
    cursor.y -= 6;
    cursor.page.drawLine({ start: { x: MARGIN, y: cursor.y }, end: { x: RIGHT, y: cursor.y }, thickness: 0.75, color: RULE });
    cursor.y -= 16;
  };

  // ---- Header ----------------------------------------------------------------
  await drawLogoOrName(pdf, cursor.page, { x: MARGIN, y: cursor.y, boldFont: bold, logo: branding.logo, profileName: branding.orgName, height: 40, maxWidth: WIDTH - 200 });
  const title = "Weekly report";
  cursor.page.drawText(title, { x: RIGHT - bold.widthOfTextAtSize(title, 18), y: cursor.y, size: 18, font: bold, color: ACCENT });
  const range = weekLabel(report.week.from, report.week.to);
  cursor.page.drawText(range, { x: RIGHT - font.widthOfTextAtSize(range, 10), y: cursor.y - 16, size: 10, font, color: MUTED });
  cursor.y -= 52;
  drawFitted(cursor.page, report.client.businessName || report.client.name, { x: MARGIN, y: cursor.y, font: bold, size: 16, minSize: 10, maxWidth: WIDTH });
  cursor.y -= 15;
  if (branding.preparedBy) {
    text(`Prepared by ${branding.preparedBy}`, MARGIN, { size: 9, color: MUTED });
    cursor.y -= 12;
  }
  cursor.y -= 4;

  // ---- This week in brief ----------------------------------------------------
  if (report.weekNotes.length) {
    heading("This week in brief", 28);
    for (const n of report.weekNotes) {
      if (report.weekNotes.length > 1) {
        ensure(14);
        text(n.workspaceName, MARGIN, { f: bold });
        cursor.y -= 14;
      }
      paragraph(n.body, MARGIN, WIDTH);
      cursor.y -= 4;
    }
  }

  if (report.quiet) {
    heading("This week", 30);
    paragraph("No activity recorded this week.", MARGIN, WIDTH, { color: MUTED });
  } else {
    // ---- At a glance ---------------------------------------------------------
    const t = report.totals;
    const stats: [string, string][] = [
      [String(t.completed), t.completed === 1 ? "Task completed" : "Tasks completed"],
      [String(t.progressed), "In progress"],
      [String(t.updates), t.updates === 1 ? "Team update" : "Team updates"],
      [String(t.correspondenceIn + t.correspondenceOut), "Emails & letters"],
      [String(t.files), t.files === 1 ? "File shared" : "Files shared"],
    ];
    if (t.hours !== null) stats.push([String(t.hours), "Hours"]);
    heading("At a glance", 50);
    const gap = 8;
    const boxW = (WIDTH - gap * (stats.length - 1)) / stats.length;
    stats.forEach(([value, label], i) => {
      const x = MARGIN + i * (boxW + gap);
      cursor.page.drawRectangle({ x, y: cursor.y - 34, width: boxW, height: 48, color: LIGHT });
      cursor.page.drawText(value, { x: x + 10, y: cursor.y - 6, size: 18, font: bold, color: INK });
      drawFitted(cursor.page, label, { x: x + 10, y: cursor.y - 24, font, size: 8.5, minSize: 6, maxWidth: boxW - 16, color: MUTED });
    });
    cursor.y -= 50;
  }

  // ---- Applications ----------------------------------------------------------
  if (report.applications.length) {
    heading("Applications", 40);
    for (const a of report.applications) {
      const details = [a.agency && `Agency: ${a.agency}`, a.ballIsWith && `Ball is with: ${a.ballIsWith}`, a.deficiencyResponseDue && `Deficiency response due ${shortDay(a.deficiencyResponseDue)}`]
        .filter(Boolean)
        .join("  ·  ");
      ensure(30 + Math.min(a.moves.length, 1) * 13);
      const status = a.stage ? `${a.stage}` : a.status;
      const statusW = Math.min(font.widthOfTextAtSize(status, 10), 200);
      drawFitted(cursor.page, a.name, { x: MARGIN, y: cursor.y, font: bold, size: 11, minSize: 8, maxWidth: WIDTH - statusW - 16 });
      drawFitted(cursor.page, status, { right: RIGHT, y: cursor.y, font, size: 10, minSize: 7, maxWidth: 200, color: ACCENT });
      cursor.y -= 14;
      if (details) paragraph(details, MARGIN, WIDTH, { size: 9, color: MUTED });
      for (const m of a.moves) paragraph(`${shortDay(m.day)}  —  ${m.label}`, MARGIN + 10, WIDTH - 10, { size: 9.5 });
      cursor.y -= 6;
    }
  }

  // ---- Work completed --------------------------------------------------------
  if (report.work.length) {
    const groups = groupWork(report.work, report.workspaces.length);
    heading("Work completed", 30);
    for (const g of groups) {
      ensure(30);
      text(g.title, MARGIN, { f: bold, size: 10.5 });
      cursor.y -= 15;
      for (const w of g.items) {
        const line = w.kind === "completed" ? `${w.title}  —  completed ${weekDay(w.day)}` : `${w.title}${w.text ? `: ${w.text}` : ""}  (${weekDay(w.day)})`;
        const n = linesOf(line, WIDTH - 22);
        ensure(Math.min(n, 2) * 14);
        cursor.page.drawText(w.kind === "completed" ? "•" : "–", { x: MARGIN + 8, y: cursor.y, size: 10, font: bold, color: w.kind === "completed" ? GOOD : MUTED });
        paragraph(line, MARGIN + 22, WIDTH - 22);
      }
      cursor.y -= 6;
    }
  }

  // ---- Checklist progress ----------------------------------------------------
  if (report.checklists.length) {
    heading("Checklist progress", 30);
    const barX = MARGIN + WIDTH * 0.45;
    const barW = WIDTH * 0.3;
    for (const c of report.checklists) {
      ensure(22);
      const name = report.workspaces.length > 1 ? `${c.name} (${c.workspaceName})` : c.name;
      drawFitted(cursor.page, name, { x: MARGIN, y: cursor.y, font, size: 10, minSize: 7, maxWidth: barX - MARGIN - 10 });
      const pct = c.total ? c.done / c.total : 0;
      cursor.page.drawRectangle({ x: barX, y: cursor.y - 1, width: barW, height: 8, color: LIGHT });
      if (pct > 0) cursor.page.drawRectangle({ x: barX, y: cursor.y - 1, width: barW * pct, height: 8, color: ACCENT });
      const label = `${c.done} of ${c.total} done${c.doneThisWeek ? `  (+${c.doneThisWeek} this week)` : ""}`;
      drawFitted(cursor.page, label, { right: RIGHT, y: cursor.y, font, size: 9, minSize: 6, maxWidth: RIGHT - barX - barW - 10, color: c.doneThisWeek ? GOOD : MUTED });
      cursor.y -= 20;
    }
  }

  // ---- Correspondence --------------------------------------------------------
  if (report.correspondence.length) {
    heading("Correspondence", 32);
    const cols = [MARGIN, MARGIN + 70, MARGIN + 140, MARGIN + 270];
    const header = ["Date", "", "With", "Subject"];
    const drawHeader = () => {
      header.forEach((h, i) => cursor.page.drawText(h, { x: cols[i], y: cursor.y, size: 8.5, font: bold, color: MUTED }));
      cursor.y -= 14;
    };
    drawHeader();
    for (const c of report.correspondence) {
      // A table carried onto a new page gets its column headings again.
      if (ensure(14)) drawHeader();
      text(shortDay(c.day), cols[0], { size: 9.5 });
      text(c.direction === "INBOUND" ? "Received" : "Sent", cols[1], { size: 9.5, color: MUTED });
      drawFitted(cursor.page, c.party ?? "—", { x: cols[2], y: cursor.y, font, size: 9.5, minSize: 7, maxWidth: cols[3] - cols[2] - 10 });
      drawFitted(cursor.page, c.subject, { x: cols[3], y: cursor.y, font, size: 9.5, minSize: 7, maxWidth: RIGHT - cols[3] });
      cursor.y -= 14;
    }
  }

  // ---- Coming up -------------------------------------------------------------
  if (report.upcoming.length) {
    heading("Coming up and waiting on you", 30);
    // The client's own moves and the soonest dates come first; a long tail of old overdue items is summed up.
    const shown = report.upcoming.slice(0, UPCOMING_LIMIT);
    for (const u of shown) {
      const tag = u.waitingOnClient ? "Waiting on you" : u.overdue ? `Overdue (${shortDay(u.due!)})` : u.blocked ? "Blocked" : u.due ? `Due ${weekDay(u.due)}` : "";
      const tagW = tag ? Math.min(font.widthOfTextAtSize(tag, 9), 130) : 0;
      const placeName = u.place.kind === "client" ? null : placeLabel(u.place, report.workspaces.length);
      // Items already named after their application ("License: deficiency response due") don't repeat it.
      const where = placeName && !u.title.startsWith(`${placeName}:`) ? `  ·  ${placeName}` : "";
      ensure(16);
      cursor.page.drawText("•", { x: MARGIN + 8, y: cursor.y, size: 10, font: bold, color: u.waitingOnClient || u.overdue ? WARN : ACCENT });
      drawFitted(cursor.page, `${u.title}${where}`, { x: MARGIN + 22, y: cursor.y, font, size: 10, minSize: 7, maxWidth: WIDTH - 22 - tagW - 12 });
      if (tag) drawFitted(cursor.page, tag, { right: RIGHT, y: cursor.y, font: u.waitingOnClient || u.overdue ? bold : font, size: 9, minSize: 6, maxWidth: 130, color: u.waitingOnClient || u.overdue ? WARN : MUTED });
      cursor.y -= 16;
    }
    const more = report.upcoming.length - shown.length;
    if (more > 0) {
      ensure(16);
      text(`…and ${more} more open ${more === 1 ? "item" : "items"}`, MARGIN + 22, { size: 9.5, color: MUTED });
      cursor.y -= 16;
    }
  }

  // ---- Footer on every page --------------------------------------------------
  const pages = pdf.getPages();
  const footer = `${branding.orgName}  ·  Generated ${shortDay(branding.generatedOn)}, ${parts(branding.generatedOn).y}`;
  pages.forEach((p, i) => {
    p.drawLine({ start: { x: MARGIN, y: MARGIN + 6 }, end: { x: RIGHT, y: MARGIN + 6 }, thickness: 0.5, color: RULE });
    drawFitted(p, footer, { x: MARGIN, y: MARGIN - 6, font, size: 8, minSize: 6, maxWidth: WIDTH - 80, color: MUTED });
    const n = `Page ${i + 1} of ${pages.length}`;
    p.drawText(n, { x: RIGHT - font.widthOfTextAtSize(n, 8), y: MARGIN - 6, size: 8, font, color: MUTED });
  });

  return pdf.save();
}
