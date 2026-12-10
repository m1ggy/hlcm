import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { currentOrganization } from "@/lib/db";
import { eodActor } from "@/lib/eod-session";
import { canManageEods, eodToday } from "@/lib/eod";
import { addDays, personDay, type OpenTask, type TeamEvent } from "@/lib/team-updates";
import { WORK_TASK_STATUS_LABELS, type WorkTaskStatus } from "@/lib/work";
import { TASK_STATUS_LABELS, type TaskStatusValue } from "@/lib/task-status";
import { cn } from "@/lib/utils";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { DateJump } from "@/components/eod/eod-controls";
import { RepeatedLinesNote, WorkloadCell } from "@/components/eod/team-updates";

// One person's day (docs/service-checklists-plan.md, Phase 2a): everything
// they did, in order, across CTK and the client workspaces they work in,
// with their report, repeated lines and open tasks.

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const SHOWN = 15;
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

const statusLabel = (s: string | null, licensing: boolean) =>
  !s ? "—" : licensing ? (TASK_STATUS_LABELS[s as TaskStatusValue] ?? s) : (WORK_TASK_STATUS_LABELS[s as WorkTaskStatus] ?? s);

function what(e: TeamEvent) {
  switch (e.kind) {
    case "completed":
      return "Completed";
    case "status":
      return `${statusLabel(e.from, e.licensing)} → ${statusLabel(e.to, e.licensing)}`;
    case "update":
      return "Posted an update";
    case "file":
      return `Added ${e.to ?? "a file"}`;
    case "comment":
      return "Commented";
    default:
      return "Created the task";
  }
}

/** Where a task opens from the managing company, when it can. */
function taskHref(t: { place: { own: boolean; slug: string }; licensing: boolean; checklist: boolean; taskId: string; projectId: string | null }) {
  if (t.place.own) return t.licensing ? `/tasks/${t.taskId}` : `/work/tasks/${t.taskId}`;
  if (t.checklist && t.projectId) return `/client-workspaces/${t.place.slug}/checklists/${t.projectId}?task=${t.taskId}`;
  return null;
}

function TaskLink({ t, children }: { t: Parameters<typeof taskHref>[0]; children: React.ReactNode }) {
  const href = taskHref(t);
  return href ? (
    <Link href={href} className="font-medium underline-offset-4 hover:underline">
      {children}
    </Link>
  ) : (
    <span className="font-medium">{children}</span>
  );
}

export default async function PersonDayPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ date?: string }> }) {
  const org = await currentOrganization();
  if (org.kind === "TASKS") redirect("/work");
  const actor = await eodActor();
  if (!canManageEods(actor.role)) redirect("/eod");
  const zone = org.timezone || actor.timeZone;
  const today = eodToday(zone);
  const [{ id }, { date }] = await Promise.all([params, searchParams]);
  const day = date && DAY.test(date) && !Number.isNaN(Date.parse(date)) && date <= today ? date : today;
  const data = await personDay({ day, today, timeZone: zone, home: { id: org.id, slug: org.slug, name: org.name }, personId: id });
  if (!data) notFound();
  const { person, events, counts, onTime, late, report, repeated, openTasks, workload } = data;
  const longDate = new Date(`${day}T12:00:00Z`).toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric", year: "numeric", timeZone: "UTC" });
  const base = `/eod/team/person/${person.id}`;
  const isToday = day === today;

  return (
    <div className="space-y-6">
      <div className="space-y-3">
        <Link href={`/eod/team?date=${day}`} className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
          <ChevronLeft className="size-4" /> Team progress
        </Link>
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <p className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">{person.name}</p>
            <h1 className="font-heading text-2xl font-semibold tracking-tight">{longDate}</h1>
            <p className="mt-1 text-sm text-muted-foreground tabular-nums">
              {counts.completed} completed{late > 0 ? ` (${onTime} on time, ${late} late)` : ""} · {counts.status} moved · {plural(counts.updates, "update")} · {plural(counts.files, "file")} · {plural(counts.comments, "comment")}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button variant="outline" size="icon" aria-label="Previous day" nativeButton={false} render={<Link href={`${base}?date=${addDays(day, -1)}`} />}>
              <ChevronLeft className="size-4" />
            </Button>
            <Button
              variant="outline"
              size="icon"
              aria-label="Next day"
              nativeButton={false}
              render={<Link href={`${base}?date=${addDays(day, 1)}`} aria-disabled={isToday} />}
              className={cn(isToday && "pointer-events-none opacity-50")}
            >
              <ChevronRight className="size-4" />
            </Button>
            <DateJump value={day} max={today} basePath={base} />
          </div>
        </div>
      </div>

      <div className="grid gap-6 lg:grid-cols-[1fr_22rem]">
        <Card className="min-w-0">
          <CardHeader>
            <CardTitle>What they did</CardTitle>
          </CardHeader>
          <CardContent>
            {events.length === 0 ? (
              <p className="text-sm text-muted-foreground">No task activity this day.</p>
            ) : (
              <ol className="space-y-3">
                {events.map((e, i) => (
                  <li key={i} className="grid grid-cols-[4.5rem_1fr] gap-3 text-sm">
                    <time className="pt-0.5 text-xs text-muted-foreground tabular-nums">{e.at.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", timeZone: zone })}</time>
                    <div className="min-w-0 space-y-0.5">
                      <p className="text-xs text-muted-foreground">
                        {e.place.name}
                        {e.projectName && ` · ${e.projectName}`}
                      </p>
                      <p>
                        <TaskLink t={e}>{e.taskTitle}</TaskLink>{" "}
                        <span className={cn("text-muted-foreground", e.kind === "completed" && "font-semibold text-green-700 dark:text-green-400")}>— {what(e)}</span>
                        {e.kind === "completed" && e.due && (
                          <span className="ml-1 text-xs text-muted-foreground">(due {new Date(`${e.due}T12:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" })})</span>
                        )}
                      </p>
                      {e.kind === "update" && e.to && <p className="rounded-md bg-muted px-2.5 py-1.5 whitespace-pre-line">{e.to}</p>}
                    </div>
                  </li>
                ))}
              </ol>
            )}
          </CardContent>
        </Card>

        <div className="space-y-6">
          <Card>
            <CardHeader>
              <CardTitle>End-of-day report</CardTitle>
            </CardHeader>
            <CardContent className="space-y-2 text-sm">
              {report ? (
                <>
                  <p>
                    <Badge variant={report.status === "SUBMITTED" ? "default" : "secondary"}>{report.status === "SUBMITTED" ? "Submitted" : "Drafting"}</Badge>{" "}
                    <Link href={`/eod/r/${report.id}`} className="underline underline-offset-4">
                      Open report
                    </Link>
                  </p>
                  {report.summary && <p className="line-clamp-6 whitespace-pre-line text-muted-foreground">{report.summary}</p>}
                </>
              ) : (
                <p className="text-muted-foreground">{person.required ? "Missing" : "No report (not expected daily)"}</p>
              )}
              <RepeatedLinesNote lines={repeated} />
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Open work now</CardTitle>
              <WorkloadCell workload={workload} />
            </CardHeader>
            <CardContent>
              {openTasks.length === 0 ? (
                <p className="text-sm text-muted-foreground">Nothing open is assigned to them.</p>
              ) : (
                <ul className="divide-y text-sm">
                  {openTasks.slice(0, SHOWN).map((t: OpenTask) => {
                    const overdue = t.due && t.due < today;
                    return (
                      <li key={`${t.place.orgId}:${t.taskId}`} className="py-2">
                        <TaskLink t={t}>{t.title}</TaskLink>
                        <p className="text-xs text-muted-foreground">
                          {t.place.name}
                          {t.projectName && ` · ${t.projectName}`} · {statusLabel(t.status, t.licensing)}
                          {t.due && (
                            <span className={cn(overdue && "font-semibold text-destructive")}>
                              {" "}
                              · {overdue ? "Overdue, was due" : "Due"} {new Date(`${t.due}T12:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" })}
                            </span>
                          )}
                        </p>
                      </li>
                    );
                  })}
                  {openTasks.length > SHOWN && <li className="pt-2 text-xs text-muted-foreground">…and {openTasks.length - SHOWN} more, later due or with no due date.</li>}
                </ul>
              )}
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  );
}
