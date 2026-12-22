import { describe, expect, it } from "vitest";
import { PDFDocument } from "pdf-lib";
import type { ClientWeekReport, ReportPlace } from "@/lib/client-weekly-report";
import { generateClientWeeklyReportPdf, groupWork, weekLabel } from "@/lib/client-weekly-report-pdf";
import { pdfText as rawText } from "./pdf-text";

// The PDF stores WinAnsi bytes; read the dashes and bullet back as themselves.
const pdfText = (bytes: Uint8Array) => rawText(bytes).replace(/\x96/g, "–").replace(/\x97/g, "—").replace(/\x95/g, "•").replace(/\x85/g, "…");

// The client weekly report PDF (docs/client-weekly-report-plan.md, Phase 2):
// pure drawing from a fixture, so no database here.

const app: ReportPlace = { kind: "application", id: "a1", name: "Home care license" };
const project: ReportPlace = { kind: "workspace", workspaceId: "w1", workspaceName: "Sunrise", projectId: "p1", projectName: "CILA Step I" };
const branding = { orgName: "CTK Consulting", preparedBy: "Mo Manager", generatedOn: "2026-12-08" };

function fixture(over: Partial<ClientWeekReport> = {}): ClientWeekReport {
  return {
    client: { id: "c1", name: "Sunrise Care", businessName: "Sunrise Care LLC" },
    week: { from: "2026-11-30", to: "2026-12-06", timeZone: "America/Chicago" },
    weekNotes: [{ workspaceName: "Sunrise", body: "Finished intake and drafted the policies. Waiting on the bank letter." }],
    applications: [
      {
        id: "a1",
        name: "Home care license",
        status: "Submitted",
        stage: "Submitted to state",
        agency: "IDPH",
        ballIsWith: "Client",
        waitingOnClient: true,
        deficiencyResponseDue: "2026-12-10",
        moves: [{ at: new Date("2026-12-02T18:00:00Z"), day: "2026-12-02", label: "Moved to Submitted to state" }],
      },
    ],
    work: [
      { day: "2026-12-01", at: null, place: app, title: "File the application", text: null, kind: "completed" },
      { day: "2026-12-01", at: null, place: project, title: "Intake call", text: null, kind: "completed" },
      { day: "2026-12-03", at: null, place: app, title: "Call the state office", text: "Confirmed the application was received", kind: "update" },
      { day: "2026-12-03", at: null, place: { kind: "client" }, title: "Bank letter", text: "Asked the bank for the letter", kind: "update" },
    ],
    checklists: [{ workspaceName: "Sunrise", projectId: "p1", name: "CILA Step I", done: 3, total: 4, doneThisWeek: 2 }],
    correspondence: [
      { day: "2026-12-01", at: new Date(), kind: "EMAIL", direction: "INBOUND", subject: "State acknowledgement", party: "IDPH", place: app },
      { day: "2026-12-02", at: new Date(), kind: "EMAIL", direction: "OUTBOUND", subject: "Sent fee payment", party: "IDPH", place: app },
    ],
    upcoming: [
      { title: "Home care license: waiting on you", due: null, overdue: false, blocked: false, waitingOnClient: true, place: app },
      { title: "Background checks", due: "2026-12-09", overdue: false, blocked: false, waitingOnClient: false, place: project },
      { title: "Fire inspection", due: "2026-12-04", overdue: true, blocked: false, waitingOnClient: false, place: app },
    ],
    workspaces: [],
    totals: { completed: 2, progressed: 1, updates: 2, correspondenceIn: 1, correspondenceOut: 1, files: 0, hours: null },
    quiet: false,
    ...over,
  };
}

describe("weekly report PDF", () => {
  it("labels the week", () => {
    expect(weekLabel("2026-11-30", "2026-12-06")).toBe("Nov 30 – Dec 6, 2026");
    expect(weekLabel("2026-12-28", "2027-01-03")).toBe("Dec 28, 2026 – Jan 3, 2027");
  });

  it("groups work by application / project, with General last", () => {
    const groups = groupWork(fixture().work, 1);
    expect(groups.map((g) => [g.title, g.items.length])).toEqual([
      ["Home care license", 2],
      ["CILA Step I", 1],
      ["General", 1],
    ]);
    expect(groupWork(fixture().work, 2)[1].title).toBe("CILA Step I (Sunrise)");
  });

  it("draws every section the client should see", async () => {
    const bytes = await generateClientWeeklyReportPdf(fixture(), branding);
    const text = pdfText(bytes);
    for (const s of [
      "Weekly report",
      "Nov 30 – Dec 6, 2026",
      "Sunrise Care LLC",
      "Prepared by Mo Manager",
      "THIS WEEK IN BRIEF",
      "Waiting on the bank letter.",
      "AT A GLANCE",
      "Tasks completed",
      "APPLICATIONS",
      "Submitted to state",
      "Dec 2  —  Moved to Submitted to state",
      "WORK COMPLETED",
      "File the application  —  completed Tue, Dec 1",
      "Call the state office: Confirmed the application was received  (Thu, Dec 3)",
      "CHECKLIST PROGRESS",
      "3 of 4 done  (+2 this week)",
      "CORRESPONDENCE",
      "State acknowledgement",
      "Received",
      "COMING UP AND WAITING ON YOU",
      "Waiting on you",
      "Overdue (Dec 4)",
      "CTK Consulting  ·  Generated Dec 8, 2026",
      "Page 1 of 1",
    ]) {
      expect(text).toContain(s);
    }
    expect(text).not.toContain("Hours");
  });

  it("shows hours only when the report has them", async () => {
    const r = fixture();
    const text = pdfText(await generateClientWeeklyReportPdf({ ...r, totals: { ...r.totals, hours: 12.5 } }, branding));
    expect(text).toContain("Hours");
    expect(text).toContain("12.5");
  });

  it("says so on a quiet week and leaves empty sections out", async () => {
    const text = pdfText(
      await generateClientWeeklyReportPdf(fixture({ quiet: true, weekNotes: [], applications: [], work: [], checklists: [], correspondence: [], upcoming: [] }), branding)
    );
    expect(text).toContain("No activity recorded this week.");
    for (const s of ["AT A GLANCE", "WORK COMPLETED", "CORRESPONDENCE", "APPLICATIONS"]) expect(text).not.toContain(s);
  });

  it("runs onto more pages with page numbers, and survives emoji and tabs", async () => {
    const many = Array.from({ length: 120 }, (_, i) => ({
      day: "2026-12-02",
      at: null,
      place: app,
      title: `Task ${i} 🎉`,
      text: "A long line\twith a tab that wraps across the width of the page more than once, to make sure wrapping and paging both hold up.",
      kind: "update" as const,
    }));
    const bytes = await generateClientWeeklyReportPdf(fixture({ work: many }), branding);
    const pages = (await PDFDocument.load(bytes)).getPageCount();
    expect(pages).toBeGreaterThan(2);
    const text = pdfText(bytes);
    expect(text).toContain(`Page ${pages} of ${pages}`);
    expect(text).toContain("Task 119 ?");
  });

  it("caps Coming up and counts the rest", async () => {
    const many = Array.from({ length: 20 }, (_, i) => ({ title: `Item ${i}`, due: "2026-12-09", overdue: false, blocked: false, waitingOnClient: false, place: app }));
    const text = pdfText(await generateClientWeeklyReportPdf(fixture({ upcoming: many }), branding));
    expect(text).toContain("Item 14");
    expect(text).not.toContain("Item 15");
    expect(text).toContain("…and 5 more open items");
  });
});
