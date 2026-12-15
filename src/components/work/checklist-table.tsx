"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { FileWarning, Paperclip } from "lucide-react";
import { updateTaskAction } from "@/lib/actions/work";
import { checklistProgress, groupBySection, type ChecklistRow } from "@/lib/checklist-outline";
import { WORK_TASK_STATUSES, WORK_TASK_STATUS_LABELS, isOverdue, type WorkTaskStatus } from "@/lib/work";
import { cn } from "@/lib/utils";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { TaskCheck, TaskUpdateButton, TaskUpdateDialog } from "./task-update-dialog";
import { StatusDot, WorkStatusPill, formatDay } from "./work-status";

// The service checklist table (docs/service-checklists-plan.md): every item
// with who it's assigned to, when it's due, when it was finished and by whom,
// its status and its files, grouped by section. The team edits status and due
// dates in place and ticks items off through "What did you do?"; the client
// (and the managing company's read-only page) sees the same table.

export function ChecklistProgress({ rows, className }: { rows: { status: string }[]; className?: string }) {
  const { done, total, pct } = checklistProgress(rows);
  return (
    <div className={cn("flex items-center gap-3", className)}>
      <span className="text-sm font-semibold whitespace-nowrap tabular-nums">
        {done} of {total} complete
      </span>
      <span role="progressbar" aria-label="Checklist complete" aria-valuemin={0} aria-valuemax={total} aria-valuenow={done} className="h-2 w-full max-w-md overflow-hidden rounded-full bg-muted">
        <span className={cn("block h-full rounded-full transition-[width]", done === total && total > 0 ? "bg-emerald-600" : "bg-teal-600")} style={{ width: `${pct}%` }} />
      </span>
      <span className="text-xs text-muted-foreground tabular-nums">{pct}%</span>
    </div>
  );
}

export function ChecklistTable({
  rows,
  today,
  editable,
  projectClientVisible,
  onOpen,
  highlightId = null,
}: {
  rows: ChecklistRow[];
  /** YYYY-MM-DD in the workspace's timezone, for "Overdue". */
  today: string;
  /** The team in this workspace: tick, status and due date in place. */
  editable: boolean;
  projectClientVisible: boolean;
  /** Opens the task's panel (files, comments, details). Omitted = rows don't open. */
  onOpen?: (id: string) => void;
  /** A row to point out (opened from a notification). */
  highlightId?: string | null;
}) {
  if (rows.length === 0) return <p className="py-10 text-center text-sm text-muted-foreground">This checklist has no items.</p>;
  const groups = groupBySection(rows);
  return (
    <div className="overflow-x-auto rounded-lg border bg-card">
      <table className="w-full min-w-[56rem] text-sm">
        <thead>
          <tr className="border-b bg-muted/50 text-left text-xs font-semibold tracking-wide text-muted-foreground uppercase">
            <th className="px-3 py-2.5">Task</th>
            <th className="px-3 py-2.5">Assigned to</th>
            <th className="px-3 py-2.5">Due date</th>
            <th className="px-3 py-2.5">Completion date</th>
            <th className="px-3 py-2.5">Status</th>
            <th className="px-3 py-2.5 text-right">Files</th>
          </tr>
        </thead>
        {groups.map((g, gi) => {
          const p = checklistProgress(g.rows);
          return (
            <tbody key={g.section ?? `__none_${gi}`}>
              {g.section && (
                <tr className="border-b bg-teal-50/70 dark:bg-teal-950/30">
                  <th colSpan={6} scope="colgroup" className="px-3 py-2 text-left text-xs font-semibold text-teal-800 dark:text-teal-200">
                    {g.section} <span className="ml-1 font-normal text-muted-foreground tabular-nums">{p.done} of {p.total}</span>
                  </th>
                </tr>
              )}
              {g.rows.map((r) => (
                <ChecklistTableRow key={r.id} row={r} today={today} editable={editable} projectClientVisible={projectClientVisible} onOpen={onOpen} highlighted={r.id === highlightId} />
              ))}
            </tbody>
          );
        })}
      </table>
    </div>
  );
}

function ChecklistTableRow({
  row,
  today,
  editable,
  projectClientVisible,
  onOpen,
  highlighted,
}: {
  row: ChecklistRow;
  today: string;
  editable: boolean;
  projectClientVisible: boolean;
  onOpen?: (id: string) => void;
  highlighted: boolean;
}) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [due, setDue] = useState(row.dueDate ?? "");
  // Done and Blocked from the status menu go through the update box: what was
  // done, or what it's waiting on.
  const [asking, setAsking] = useState<null | "DONE" | "BLOCKED">(null);
  const clientCanSee = projectClientVisible && row.clientVisible;
  const overdue = isOverdue({ status: row.status, dueDate: row.dueDate }, today);
  const finished = row.status === "DONE" || row.status === "CANCELLED";

  function save(patch: { status?: WorkTaskStatus; dueDate?: string | null }, ok: string) {
    startTransition(async () => {
      const r = await updateTaskAction(row.id, patch);
      if (!r.ok) {
        toast.error(r.error);
        setDue(row.dueDate ?? "");
        return;
      }
      toast.success(ok);
      router.refresh();
    });
  }

  const title = (
    <span className={cn("min-w-0", finished && "text-muted-foreground", row.status === "CANCELLED" && "line-through")}>
      {row.title}
      {row.description && <span className="mt-0.5 block text-xs whitespace-pre-line text-muted-foreground">{row.description}</span>}
    </span>
  );

  return (
    <tr id={`item-${row.id}`} className={cn("border-b last:border-b-0 align-top hover:bg-muted/40", highlighted && "bg-amber-50 dark:bg-amber-950/40", isPending && "opacity-60")}>
      <td className="px-3 py-2.5">
        <div className="flex items-start gap-2.5">
          {editable && <TaskCheck className="mt-0.5" task={{ id: row.id, title: row.title, status: row.status, clientCanSee }} />}
          {onOpen ? (
            <button type="button" className="min-w-0 text-left hover:underline focus-visible:underline" onClick={() => onOpen(row.id)}>
              {title}
            </button>
          ) : (
            title
          )}
          {editable && <TaskUpdateButton className="-my-1 ml-auto shrink-0" task={{ id: row.id, title: row.title, status: row.status, clientCanSee }} />}
        </div>
        {asking && (
          <TaskUpdateDialog
            open
            onOpenChange={(o) => !o && setAsking(null)}
            target={{ taskId: row.id }}
            taskTitle={row.title}
            mode={asking === "DONE" ? "complete" : "update"}
            initialStatus={asking === "BLOCKED" ? "BLOCKED" : undefined}
            clientCanSee={clientCanSee}
            currentStatus={row.status}
          />
        )}
      </td>
      <td className="px-3 py-2.5 whitespace-nowrap">
        {row.assignees.length ? row.assignees.map((a) => a.name).join(", ") : <span className="text-muted-foreground">Unassigned</span>}
      </td>
      <td className="px-3 py-2.5 whitespace-nowrap">
        {editable && !finished ? (
          <span className="flex flex-col gap-0.5">
            <input
              type="date"
              aria-label={`Due date for "${row.title}"`}
              value={due}
              disabled={isPending}
              onChange={(e) => setDue(e.target.value)}
              onBlur={() => {
                if ((due || null) !== row.dueDate) save({ dueDate: due || null }, due ? "Due date saved" : "Due date removed");
              }}
              className={cn("rounded-md border bg-background px-2 py-1 text-sm", overdue && "border-destructive text-destructive")}
            />
            {overdue && <span className="text-xs font-semibold text-destructive">Overdue</span>}
          </span>
        ) : row.dueDate ? (
          <span className={cn(overdue && "font-semibold text-destructive")}>
            {formatDay(row.dueDate, { month: "short", day: "numeric", year: "numeric" })}
            {overdue && " · Overdue"}
          </span>
        ) : (
          <span className="text-muted-foreground">None</span>
        )}
      </td>
      <td className="px-3 py-2.5 whitespace-nowrap">
        {row.completedDay ? (
          <span>
            {formatDay(row.completedDay, { month: "short", day: "numeric", year: "numeric" })}
            {row.completedBy && <span className="block text-xs text-muted-foreground">by {row.completedBy}</span>}
          </span>
        ) : (
          <span className="text-muted-foreground">Not yet</span>
        )}
      </td>
      <td className="px-3 py-2.5">
        {editable ? (
          <Select
            items={Object.fromEntries(WORK_TASK_STATUSES.map((s) => [s, WORK_TASK_STATUS_LABELS[s]]))}
            value={row.status}
            onValueChange={(v) => {
              if (!v || v === row.status) return;
              if (v === "DONE" || v === "BLOCKED") return setAsking(v);
              save({ status: v as WorkTaskStatus }, `Moved to ${WORK_TASK_STATUS_LABELS[v as WorkTaskStatus]}`);
            }}
          >
            <SelectTrigger size="sm" className="w-36" aria-label={`Status of "${row.title}"`} disabled={isPending}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {WORK_TASK_STATUSES.map((s) => (
                <SelectItem key={s} value={s}>
                  <StatusDot status={s} /> {WORK_TASK_STATUS_LABELS[s]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        ) : (
          <WorkStatusPill status={row.status} />
        )}
      </td>
      <td className="px-3 py-2.5 text-right">
        {row.waitingOnFile ? (
          // Can't be ticked off until a file arrives (on it or in its folder).
          <button
            type="button"
            onClick={onOpen ? () => onOpen(row.id) : undefined}
            disabled={!onOpen}
            className="inline-flex items-center gap-1 rounded-full bg-amber-100 px-2 py-0.5 text-xs font-medium whitespace-nowrap text-amber-800 hover:bg-amber-200 dark:bg-amber-950/50 dark:text-amber-300"
            aria-label={`"${row.title}" needs a file before it's done`}
            title="Needs a file before it can be marked done"
          >
            <FileWarning className="size-3.5" aria-hidden /> Needs a file
          </button>
        ) : onOpen ? (
          <button
            type="button"
            onClick={() => onOpen(row.id)}
            className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 tabular-nums text-muted-foreground hover:bg-muted hover:text-foreground"
            aria-label={row.fileCount ? `${row.fileCount} files on "${row.title}"` : `Add a file to "${row.title}"`}
          >
            <Paperclip className="size-3.5" aria-hidden /> {row.fileCount || (editable ? "Add" : "0")}
          </button>
        ) : (
          <span className="inline-flex items-center gap-1 tabular-nums text-muted-foreground">
            <Paperclip className="size-3.5" aria-hidden /> {row.fileCount}
          </span>
        )}
      </td>
    </tr>
  );
}
