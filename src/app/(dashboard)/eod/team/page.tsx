import Link from "next/link";
import { redirect } from "next/navigation";
import { ChevronLeft, ChevronRight, Download, MessageSquare } from "lucide-react";
import { currentOrganization } from "@/lib/db";
import { eodActor } from "@/lib/eod-session";
import { canManageEods, eodToday, teamDay, type TeamRow } from "@/lib/eod";
import { cn } from "@/lib/utils";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { DateJump } from "@/components/eod/eod-controls";
import { RequiredToggle } from "@/components/eod/required-toggle";
import { formatMinutes } from "@/lib/eod-format";
import { toDateInputValue } from "@/lib/time-entries";
import { teamUpdatesDay, teamUpdatesWeek } from "@/lib/team-updates";
import { ProgressTable, WeekTable } from "@/components/eod/team-updates";
import { TeamFilters } from "@/components/eod/team-filters";

// The team's day (docs/client-portal-eod-plan.md, Phase C, and
// docs/service-checklists-plan.md, Phase 2a). Three views:
// - Progress (default): what each person actually did across CTK and every
//   client workspace, their report, repeated lines and workload.
// - Reports: who submitted, who's drafting and who's missing; open any
//   report to read and comment, and export.
// - Week: people × days for the weekly performance review.

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const shift = (day: string, n: number) => {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};
const mondayOf = (day: string) => shift(day, -((new Date(`${day}T00:00:00Z`).getUTCDay() + 6) % 7));
const STATE: Record<TeamRow["state"], { label: string; variant: "default" | "secondary" | "outline" | "destructive" }> = {
  SUBMITTED: { label: "Submitted", variant: "default" },
  DRAFT: { label: "Drafting", variant: "secondary" },
  MISSING: { label: "Missing", variant: "destructive" },
  NOT_EXPECTED: { label: "Not expected", variant: "outline" },
};
const ORDER: TeamRow["state"][] = ["MISSING", "DRAFT", "SUBMITTED", "NOT_EXPECTED"];

type View = "progress" | "reports" | "week";

export default async function EodTeamPage({ searchParams }: { searchParams: Promise<{ date?: string; view?: string; client?: string; stuck?: string }> }) {
  const org = await currentOrganization();
  if (org.kind === "TASKS") redirect("/work");
  const actor = await eodActor();
  if (!canManageEods(actor.role)) redirect("/eod");

  const today = eodToday(org.timezone || actor.timeZone);
  const { date, view: rawView, client, stuck: rawStuck } = await searchParams;
  const view: View = rawView === "reports" || rawView === "week" ? rawView : "progress";
  const stuck = rawStuck === "1";
  const day = date && DAY.test(date) && !Number.isNaN(Date.parse(date)) && date <= today ? date : today;
  const viewQuery = view === "progress" ? "" : `view=${view}`;
  const filterQuery = view === "progress" ? [client && `client=${encodeURIComponent(client)}`, stuck && "stuck=1"].filter(Boolean).join("&") : "";
  const keep = [viewQuery, filterQuery].filter(Boolean).join("&");
  const hrefFor = (d: string) => `/eod/team?${keep ? `${keep}&` : ""}date=${d}`;
  const step = view === "week" ? 7 : 1;
  const rows = (await teamDay(day)).sort((a, b) => ORDER.indexOf(a.state) - ORDER.indexOf(b.state) || a.name.localeCompare(b.name));
  const count = (s: TeamRow["state"]) => rows.filter((r) => r.state === s).length;
  const isToday = day === today;
  const longDate = new Date(`${day}T12:00:00Z`).toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric", year: "numeric", timeZone: "UTC" });
  const monday = mondayOf(day);
  // Submit times in the workspace's timezone, named in the column header.
  const zone = org.timezone || actor.timeZone;
  const home = { id: org.id, slug: org.slug, name: org.name };
  const progress = view === "progress" ? await teamUpdatesDay({ day, today, timeZone: zone, home, clientOrgId: client || null }) : null;
  const week = view === "week" ? await teamUpdatesWeek({ day, today, timeZone: zone, home }) : null;
  const progressRows = progress ? (stuck ? progress.rows.filter((r) => r.needsLook) : progress.rows).sort((a, b) => Number(b.needsLook) - Number(a.needsLook) || a.person.name.localeCompare(b.person.name)) : [];
  const weekEnd = shift(monday, 6);
  const weekLabel = `${new Date(`${monday}T12:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" })} – ${new Date(`${weekEnd}T12:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" })}`;
  const zoneShort = new Intl.DateTimeFormat("en-US", { timeZone: zone, timeZoneName: "short" }).formatToParts(new Date()).find((p) => p.type === "timeZoneName")?.value ?? zone;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">{view === "week" ? "Team week" : view === "progress" ? "Team progress" : "Team end-of-day reports"}</p>
          <h1 className="font-heading text-2xl font-semibold tracking-tight">{view === "week" ? weekLabel : longDate}</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            {view === "week" ? `${week!.rows.reduce((n, r) => n + r.totals.completed, 0)} tasks completed · ${week!.rows.reduce((n, r) => n + r.reportsSubmitted, 0)} reports submitted` : <>{count("SUBMITTED")} submitted · {count("DRAFT")} drafting · {count("MISSING")} missing
            {isToday && count("MISSING") + count("DRAFT") > 0 ? " — reminders go out at 6 pm" : ""}</>}
            {progress && ` · ${progress.rows.reduce((n, r) => n + r.counts.completed, 0)} tasks completed · ${progress.rows.filter((r) => r.noProgress).length} with no progress · ${progress.rows.filter((r) => r.repeated.length > 0).length} with repeated lines${progress.rows.some((r) => r.stuck) ? ` (${progress.rows.reduce((n, r) => n + r.stuck, 0)} stuck)` : ""}`}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="outline" size="icon" aria-label="Previous day" nativeButton={false} render={<Link href={hrefFor(shift(day, -step))} />}>
            <ChevronLeft className="size-4" />
          </Button>
          {!isToday && (
            <Button variant="outline" nativeButton={false} render={<Link href={hrefFor(today)} />}>
              Today
            </Button>
          )}
          <Button
            variant="outline"
            size="icon"
            aria-label="Next day"
            nativeButton={false}
            render={<Link href={hrefFor(shift(day, step) > today ? today : shift(day, step))} aria-disabled={view === "week" ? weekEnd >= today : isToday} />}
            className={cn((view === "week" ? weekEnd >= today : isToday) && "pointer-events-none opacity-50")}
          >
            <ChevronRight className="size-4" />
          </Button>
          <DateJump value={day} max={today} basePath="/eod/team" query={keep} />
          <Button variant="outline" nativeButton={false} render={<a href={`/api/export/eod?from=${day}&format=xlsx`} />}>
            <Download className="size-4" /> Day
          </Button>
          <Button variant="outline" nativeButton={false} render={<a href={`/api/export/eod?from=${monday}&to=${shift(monday, 6)}&format=xlsx`} />}>
            <Download className="size-4" /> Week
          </Button>
          {view === "week" && (
            <Button variant="outline" nativeButton={false} render={<a href={`/api/export/team-week?date=${day}&format=csv`} />}>
              <Download className="size-4" /> Review sheet (CSV)
            </Button>
          )}
        </div>
      </div>

      <nav className="flex gap-1 border-b" aria-label="Team views">
        {(
          [
            ["progress", "Progress"],
            ["reports", "Reports"],
            ["week", "Week"],
          ] as const
        ).map(([v, label]) => (
          <Link
            key={v}
            href={`/eod/team?${v === "progress" ? "" : `view=${v}&`}date=${day}`}
            aria-current={view === v ? "page" : undefined}
            className={cn("-mb-px border-b-2 px-3 py-2 text-sm font-medium", view === v ? "border-primary text-foreground" : "border-transparent text-muted-foreground hover:text-foreground")}
          >
            {label}
          </Link>
        ))}
      </nav>

      {progress && (
        <div className="space-y-3">
          <TeamFilters day={day} client={client || null} stuck={stuck} clients={progress.clientPlaces.map((p) => ({ orgId: p.orgId, name: p.name }))} />
          <ProgressTable rows={progressRows} day={day} timeZone={zone} />
          <p className="text-xs text-muted-foreground">
            Counted from task activity in CTK and every client workspace. <b>No progress</b>: expected to report but nothing completed, moved or
            updated today. <b>Repeated</b>: lines also on their previous report with no status change; <b>stuck</b>{" "}once that&apos;s 3 reports in a row. Rows needing a look are shaded and listed first.
            Click a name for their day.
          </p>
        </div>
      )}

      {week && (
        <div className="space-y-3">
          <WeekTable rows={week.rows} days={week.days} today={today} />
          <p className="text-xs text-muted-foreground">Each day shows tasks completed and whether the end-of-day report was submitted. Click a day for that person&apos;s timeline.</p>
        </div>
      )}

      {view === "reports" && (
      <div className="rounded-xl border bg-card">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Person</TableHead>
              <TableHead>Report</TableHead>
              <TableHead>What they did</TableHead>
              <TableHead className="text-right">Lines</TableHead>
              <TableHead className="text-right">Time</TableHead>
              <TableHead title={zone}>Submitted ({zoneShort})</TableHead>
              <TableHead>Expected daily</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((r) => (
              <TableRow key={r.userId}>
                <TableCell className="font-medium">
                  {r.report ? (
                    <Link href={`/eod/r/${r.report.id}`} className="underline-offset-4 hover:underline">
                      {r.name}
                    </Link>
                  ) : (
                    r.name
                  )}
                </TableCell>
                <TableCell>
                  <span className="flex items-center gap-2">
                    <Badge variant={STATE[r.state].variant}>{STATE[r.state].label}</Badge>
                    {r.report && r.report.comments > 0 && (
                      <span className="flex items-center gap-0.5 text-xs text-muted-foreground" aria-label={`${r.report.comments} comments`}>
                        <MessageSquare className="size-3" /> {r.report.comments}
                      </span>
                    )}
                  </span>
                </TableCell>
                <TableCell className="max-w-md text-sm whitespace-normal text-muted-foreground">
                  {r.report?.preview ? (
                    <Link href={`/eod/r/${r.report.id}`} className="line-clamp-2 hover:text-foreground">
                      {r.report.preview}
                    </Link>
                  ) : (
                    "—"
                  )}
                </TableCell>
                <TableCell className="text-right tabular-nums">{r.report?.lines || "—"}</TableCell>
                <TableCell className="text-right tabular-nums">{r.report?.minutes ? formatMinutes(r.report.minutes) : "—"}</TableCell>
                <TableCell className="text-sm text-muted-foreground">
                  {r.report?.submittedAt ? (
                    toDateInputValue(r.report.submittedAt, zone) > day ? (
                      <span title="Written after the day it covers">
                        {r.report.submittedAt.toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: zone })},{" "}
                        {r.report.submittedAt.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", timeZone: zone })}{" "}
                        <Badge variant="outline">Late</Badge>
                      </span>
                    ) : (
                      r.report.submittedAt.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", timeZone: zone })
                    )
                  ) : (
                    "—"
                  )}
                </TableCell>
                <TableCell>
                  <RequiredToggle userId={r.userId} required={r.required} name={r.name} />
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
      )}
    </div>
  );
}
