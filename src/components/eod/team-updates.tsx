import Link from "next/link";
import { AlertTriangle } from "lucide-react";
import { STUCK_AFTER_REPORTS, type PersonDay, type PersonWeek, type RepeatedLine } from "@/lib/team-updates";
import { cn } from "@/lib/utils";
import { Badge } from "@/components/ui/badge";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";

// End of day → Team, Progress and Week views (docs/service-checklists-plan.md,
// Phase 2a). Server-rendered tables; the data comes from src/lib/team-updates.ts.

const EOD_STATE = {
  SUBMITTED: { label: "Submitted", variant: "default" },
  DRAFT: { label: "Drafting", variant: "secondary" },
  MISSING: { label: "Missing", variant: "destructive" },
  NOT_EXPECTED: { label: "Not expected", variant: "outline" },
} as const;

const time = (d: Date, timeZone: string) => d.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", timeZone });

function Num({ n, strong }: { n: number; strong?: boolean }) {
  return <span className={cn("tabular-nums", n === 0 ? "text-muted-foreground" : strong && "font-semibold")}>{n}</span>;
}

export function WorkloadCell({ workload }: { workload: { open: number; overdue: number; dueThisWeek: number } }) {
  return (
    <span className="text-sm tabular-nums">
      {workload.open} open
      {workload.overdue > 0 && <span className="font-semibold text-destructive"> · {workload.overdue} overdue</span>}
      {workload.dueThisWeek > 0 && <span className="text-muted-foreground"> · {workload.dueThisWeek} due this week</span>}
    </span>
  );
}

/** Lines carried from report to report with no status change; 3+ in a row is "stuck". */
export function RepeatedLinesNote({ lines, className }: { lines: RepeatedLine[]; className?: string }) {
  if (lines.length === 0) return null;
  return (
    <div className={cn("rounded-md border border-amber-300 bg-amber-50 p-2.5 text-sm text-amber-900 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-100", className)}>
      <p className="font-semibold">On report after report with no status change:</p>
      <ul className="mt-1 list-disc space-y-0.5 pl-5">
        {lines.map((l, i) => (
          <li key={i}>
            {l.title} <span className="text-xs opacity-80">— {l.reports} reports in a row</span>
            {l.reports >= STUCK_AFTER_REPORTS && (
              <Badge variant="destructive" className="ml-1.5 align-middle">
                Stuck
              </Badge>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}

/** One row per person for the day: report, what moved, clients, repeated lines, workload. */
export function ProgressTable({ rows, day, timeZone }: { rows: PersonDay[]; day: string; timeZone: string }) {
  if (rows.length === 0) return <p className="rounded-xl border bg-card py-10 text-center text-sm text-muted-foreground">Nobody matches these filters.</p>;
  return (
    <div className="rounded-xl border bg-card">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Person</TableHead>
            <TableHead>Report</TableHead>
            <TableHead className="text-right" title="Tasks finished">
              Completed
            </TableHead>
            <TableHead className="text-right" title="Status changes that weren't finishing">
              Moved
            </TableHead>
            <TableHead className="text-right" title="&quot;What did you do?&quot; updates posted">
              Updates
            </TableHead>
            <TableHead className="text-right">Files</TableHead>
            <TableHead>Clients worked on</TableHead>
            <TableHead title="Lines also on their previous report(s), with no status change; stuck = 3+ reports in a row">Repeated</TableHead>
            <TableHead>Workload now</TableHead>
            <TableHead>Last activity</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((r) => (
            <TableRow key={r.person.id} className={cn(r.needsLook && "bg-amber-50/60 dark:bg-amber-950/20")}>
              <TableCell className="font-medium">
                <Link href={`/eod/team/person/${r.person.id}?date=${day}`} className="underline-offset-4 hover:underline">
                  {r.person.name}
                </Link>
                {r.noProgress && (
                  <span className="ml-2 inline-flex items-center gap-1 text-xs font-semibold text-amber-800 dark:text-amber-300">
                    <AlertTriangle className="size-3" aria-hidden /> No progress
                  </span>
                )}
              </TableCell>
              <TableCell>
                {r.eod.reportId ? (
                  <Link href={`/eod/r/${r.eod.reportId}`}>
                    <Badge variant={EOD_STATE[r.eod.state].variant}>{EOD_STATE[r.eod.state].label}</Badge>
                  </Link>
                ) : (
                  <Badge variant={EOD_STATE[r.eod.state].variant}>{EOD_STATE[r.eod.state].label}</Badge>
                )}
              </TableCell>
              <TableCell className="text-right">
                <Num n={r.counts.completed} strong />
                {r.late > 0 && <span className="block text-xs text-destructive">{r.late} late</span>}
              </TableCell>
              <TableCell className="text-right">
                <Num n={r.counts.status} />
              </TableCell>
              <TableCell className="text-right">
                <Num n={r.counts.updates} />
              </TableCell>
              <TableCell className="text-right">
                <Num n={r.counts.files} />
              </TableCell>
              <TableCell className="max-w-56 text-sm whitespace-normal">{r.clients.length ? r.clients.join(", ") : <span className="text-muted-foreground">—</span>}</TableCell>
              <TableCell>
                {r.repeated.length > 0 ? (
                  <span className="text-sm font-semibold text-amber-800 dark:text-amber-300" title={r.repeated.map((l) => `${l.title} (${l.reports} reports)`).join("\n")}>
                    {r.repeated.length} repeated
                    {r.stuck > 0 && <span className="block text-xs text-destructive">{r.stuck} stuck</span>}
                  </span>
                ) : (
                  <span className="text-muted-foreground">—</span>
                )}
              </TableCell>
              <TableCell>
                <WorkloadCell workload={r.workload} />
              </TableCell>
              <TableCell className="text-sm whitespace-nowrap text-muted-foreground">{r.lastActivity ? time(r.lastActivity, timeZone) : "—"}</TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  );
}

const dayHead = (day: string) => new Date(`${day}T12:00:00Z`).toLocaleDateString("en-US", { weekday: "short", month: "numeric", day: "numeric", timeZone: "UTC" });

/** People × Mon–Sun: finished tasks per day, the report each day, and the week's totals. */
export function WeekTable({ rows, days, today }: { rows: PersonWeek[]; days: string[]; today: string }) {
  return (
    <div className="overflow-x-auto rounded-xl border bg-card">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Person</TableHead>
            {days.map((d) => (
              <TableHead key={d} className={cn("text-center", d === today && "text-foreground")}>
                {dayHead(d)}
              </TableHead>
            ))}
            <TableHead className="text-right">Completed</TableHead>
            <TableHead className="text-right">Updates</TableHead>
            <TableHead className="text-right" title="Finished by the due date / after it (tasks with a due date)">
              On time / late
            </TableHead>
            <TableHead className="text-right">Reports</TableHead>
            <TableHead>Workload now</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((r) => (
            <TableRow key={r.person.id}>
              <TableCell className="font-medium">{r.person.name}</TableCell>
              {r.days.map((d) => (
                <TableCell key={d.day} className={cn("text-center", d.day > today && "opacity-40")}>
                  <Link href={`/eod/team/person/${r.person.id}?date=${d.day}`} className="inline-flex flex-col items-center rounded-md px-2 py-0.5 hover:bg-muted" aria-label={`${r.person.name}, ${dayHead(d.day)}: ${d.completed} completed`}>
                    <Num n={d.completed} strong />
                    <span className="text-[0.65rem] text-muted-foreground">{d.eod === "SUBMITTED" ? "EOD ✓" : d.eod === "DRAFT" ? "Draft" : "No EOD"}</span>
                  </Link>
                </TableCell>
              ))}
              <TableCell className="text-right">
                <Num n={r.totals.completed} strong />
              </TableCell>
              <TableCell className="text-right">
                <Num n={r.totals.updates} />
              </TableCell>
              <TableCell className="text-right text-sm tabular-nums">
                {r.onTime} / <span className={cn(r.late > 0 && "font-semibold text-destructive")}>{r.late}</span>
              </TableCell>
              <TableCell className="text-right tabular-nums">{r.reportsSubmitted}</TableCell>
              <TableCell className="min-w-32 whitespace-normal">
                <WorkloadCell workload={r.workload} />
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  );
}
