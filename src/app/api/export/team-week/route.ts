import { NextResponse } from "next/server";
import { currentOrganization } from "@/lib/db";
import { eodActor } from "@/lib/eod-session";
import { canManageEods, eodToday } from "@/lib/eod";
import { teamUpdatesWeek } from "@/lib/team-updates";
import { exportResponse, parseExportFormat } from "@/lib/report-export";
import { UnauthorizedError } from "@/lib/rbac";
import { UserFacingError } from "@/lib/user-facing-error";

// The weekly performance review sheet (docs/service-checklists-plan.md,
// Phase 2a): End of day → Team → Week as a file. ?date=<any day of the
// week>&format=csv|xlsx|pdf. Managers only.
const DAY = /^\d{4}-\d{2}-\d{2}$/;

export async function GET(request: Request) {
  try {
    const params = new URL(request.url).searchParams;
    const format = parseExportFormat(params.get("format"));
    const date = params.get("date") ?? "";
    if (!format || !DAY.test(date)) return NextResponse.json({ error: "Bad request" }, { status: 400 });
    const actor = await eodActor();
    if (!canManageEods(actor.role)) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    const org = await currentOrganization();
    const zone = org.timezone || actor.timeZone;
    const week = await teamUpdatesWeek({ day: date, today: eodToday(zone), timeZone: zone, home: { id: org.id, slug: org.slug, name: org.name } });
    const head = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString("en-US", { weekday: "short", month: "numeric", day: "numeric", timeZone: "UTC" });

    return exportResponse(
      {
        title: "Team week",
        subtitle: `${week.days[0]} to ${week.days[6]}`,
        sections: [
          {
            title: "Week",
            columns: [
              { label: "Person", width: 22 },
              ...week.days.map((d) => ({ label: `${head(d)} completed`, kind: "number" as const, width: 10 })),
              { label: "Completed", kind: "number", width: 10 },
              { label: "Moved", kind: "number", width: 10 },
              { label: "Updates", kind: "number", width: 10 },
              { label: "Files", kind: "number", width: 10 },
              { label: "On time", kind: "number", width: 10 },
              { label: "Late", kind: "number", width: 10 },
              { label: "Reports submitted", kind: "number", width: 10 },
              { label: "Open now", kind: "number", width: 10 },
              { label: "Overdue now", kind: "number", width: 10 },
            ],
            rows: week.rows.map((r) => [
              r.person.name,
              ...r.days.map((d) => d.completed),
              r.totals.completed,
              r.totals.status,
              r.totals.updates,
              r.totals.files,
              r.onTime,
              r.late,
              r.reportsSubmitted,
              r.workload.open,
              r.workload.overdue,
            ]),
          },
        ],
      },
      format,
      `team-week-${week.days[0]}`
    );
  } catch (error) {
    if (error instanceof UnauthorizedError) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    if (error instanceof UserFacingError) return NextResponse.json({ error: error.message }, { status: 403 });
    throw error;
  }
}
