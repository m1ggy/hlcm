"use client";

import { useEffect, useState, useTransition } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { toast } from "sonner";
import { Expand, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from "@/components/ui/sheet";
import { MultiUserSelect } from "@/components/ui/multi-user-select";
import { CommentThread } from "@/components/comment-thread";
import { AuditLogPanel } from "@/components/applications/audit-log-panel";
import { TaskFilePool } from "@/components/tasks/task-file-pool";
import { CorrespondencePanel } from "@/components/correspondence/correspondence-panel";
import { AddTaskTimeDialog } from "@/components/time-clock/add-task-time-dialog";
import { updateTask, setTaskReviewers, getTaskAuditLog } from "@/lib/actions/tasks";
import { listTaskNotes, addTaskNote } from "@/lib/actions/notes";
import { listTaskFiles } from "@/lib/actions/files";
import { getTaskTimeSummary } from "@/lib/actions/task-time-entries";
import { getMyWorkingTimezone } from "@/lib/actions/account";
import { budgetSeverity } from "@/lib/task-time-entries";
import { formatDuration } from "@/lib/time-entries";
import { TaskStatusValue } from "@/lib/task-status";
import { TaskStatusSelect } from "./task-status-select";
import { Option } from "./task-types";
import type { FileRow } from "@/components/files/types";

type Note = { id: string; body: string; createdAt: Date; author: { id: string; name: string } };
type AuditEntry = {
  id: string;
  action: string;
  field: string | null;
  oldValue: string | null;
  newValue: string | null;
  createdAt: Date;
  actor: { name: string };
};

function toDateInputValue(date: Date | null) {
  if (!date) return "";
  return new Date(date).toISOString().slice(0, 10);
}

export function TaskDetailDialog({
  taskId,
  label,
  description,
  status,
  dueDate,
  blockedReason,
  assignedUserIds,
  reviewerIds,
  hasReviewer,
  assignableUsers,
  isCaregiver,
  open: openProp,
  onOpenChange,
  hideTrigger,
}: {
  taskId: string;
  label: string;
  description: string | null;
  status: TaskStatusValue;
  dueDate: Date | null;
  blockedReason: string | null;
  assignedUserIds: string[];
  reviewerIds: string[];
  hasReviewer: boolean;
  assignableUsers: Option[];
  // Caregivers only get to touch status + comments here — label,
  // description, due date, and assignees render as plain text. updateTask
  // (src/lib/actions/tasks.ts) enforces the same restriction server-side
  // regardless of what this prop is set to, so this only controls what
  // the dialog offers to edit, not what's actually permitted.
  isCaregiver?: boolean;
  // Controlled use: a table opens the sheet from its own row (task name,
  // notes cell) instead of the built-in expand button (hideTrigger).
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  hideTrigger?: boolean;
}) {
  const router = useRouter();
  const [openState, setOpenState] = useState(false);
  // Either side can open it (deep link ?task= sets the local state); closing
  // clears both through setOpen.
  const open = openState || !!openProp;
  function setOpen(next: boolean) {
    setOpenState(next);
    onOpenChange?.(next);
  }
  const [isSaving, startTransition] = useTransition();

  const [localLabel, setLocalLabel] = useState(label);
  const [localDescription, setLocalDescription] = useState(description ?? "");
  const [localStatus, setLocalStatus] = useState(status);
  const [localAssignedUserIds, setLocalAssignedUserIds] = useState(assignedUserIds);
  const [localDueDate, setLocalDueDate] = useState(toDateInputValue(dueDate));
  const [localBlockedReason, setLocalBlockedReason] = useState(blockedReason ?? "");
  const [localReviewerIds, setLocalReviewerIds] = useState(reviewerIds);

  // The sheet stays mounted with its row, so the copies above were taken
  // when the row first rendered (for a fresh row: "New Task", Not started).
  // Reload them from the current task each time the sheet opens, or a later
  // edit here would show, and used to save back, those stale values.
  const [wasOpen, setWasOpen] = useState(open);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) {
      setLocalLabel(label);
      setLocalDescription(description ?? "");
      setLocalStatus(status);
      setLocalAssignedUserIds(assignedUserIds);
      setLocalDueDate(toDateInputValue(dueDate));
      setLocalBlockedReason(blockedReason ?? "");
      setLocalReviewerIds(reviewerIds);
    }
  }

  const [notes, setNotes] = useState<Note[]>([]);
  const [notesLoaded, setNotesLoaded] = useState(false);
  const [auditLog, setAuditLog] = useState<AuditEntry[]>([]);
  const [auditLoaded, setAuditLoaded] = useState(false);
  const [files, setFiles] = useState<FileRow[]>([]);
  const [filesLoaded, setFilesLoaded] = useState(false);
  const [timeSummary, setTimeSummary] = useState<{ hours: number; estimatedHours: number | null } | null>(null);
  const [timeLoaded, setTimeLoaded] = useState(false);
  const [workingTimezone, setWorkingTimezone] = useState<string | null>(null);

  // Opened from a notification link (/tasks/<id> redirects here with
  // ?task=), also when it's clicked while already on this page.
  const linkedTaskId = useSearchParams().get("task");
  useEffect(() => {
    if (linkedTaskId !== taskId) return;
    const timer = setTimeout(() => setOpenState(true), 0);
    return () => clearTimeout(timer);
  }, [linkedTaskId, taskId]);

  useEffect(() => {
    if (!open || workingTimezone) return;
    getMyWorkingTimezone().then(setWorkingTimezone, () => {});
  }, [open, workingTimezone]);

  useEffect(() => {
    if (!open || notesLoaded) return;
    listTaskNotes(taskId).then((data) => {
      setNotes(data);
      setNotesLoaded(true);
    });
  }, [open, notesLoaded, taskId]);

  useEffect(() => {
    if (!open || auditLoaded) return;
    getTaskAuditLog(taskId).then((data) => {
      setAuditLog(data);
      setAuditLoaded(true);
    });
  }, [open, auditLoaded, taskId]);

  useEffect(() => {
    if (!open || filesLoaded) return;
    listTaskFiles(taskId).then((data) => {
      setFiles(data);
      setFilesLoaded(true);
    });
  }, [open, filesLoaded, taskId]);

  function refreshTimeSummary() {
    getTaskTimeSummary(taskId).then(setTimeSummary);
  }

  useEffect(() => {
    if (!open || timeLoaded) return;
    getTaskTimeSummary(taskId).then((data) => {
      setTimeSummary(data);
      setTimeLoaded(true);
    });
  }, [open, timeLoaded, taskId]);

  function save(overrides: Partial<{ label: string; description: string; status: string; assignedUserIds: string[]; dueDate: string; blockedReason: string }>) {
    // Only the field being edited: updateTask leaves anything not sent
    // alone, so a stale value elsewhere in the sheet can't overwrite the task.
    const formData = new FormData();
    if (overrides.label !== undefined) formData.set("label", overrides.label);
    if (overrides.description !== undefined) formData.set("description", overrides.description);
    if (overrides.status !== undefined) formData.set("status", overrides.status);
    for (const id of overrides.assignedUserIds ?? []) formData.append("assignedUserId", id);
    if (overrides.dueDate !== undefined) formData.set("dueDate", overrides.dueDate);
    if (overrides.blockedReason !== undefined) formData.set("blockedReason", overrides.blockedReason);
    startTransition(async () => {
      try {
        await updateTask(taskId, formData);
        router.refresh();
      } catch (error) {
        toast.error(error instanceof Error ? error.message : "Failed to update task");
      }
    });
  }

  function handleEstimatedHoursChange(value: string) {
    const formData = new FormData();
    formData.set("estimatedHours", value);
    startTransition(async () => {
      try {
        await updateTask(taskId, formData);
        refreshTimeSummary();
      } catch (error) {
        toast.error(error instanceof Error ? error.message : "Failed to update budget");
      }
    });
  }

  function handleReviewersChange(ids: string[]) {
    setLocalReviewerIds(ids);
    startTransition(async () => {
      try {
        await setTaskReviewers(taskId, ids);
        router.refresh();
      } catch (error) {
        toast.error(error instanceof Error ? error.message : "Failed to update reviewers");
      }
    });
  }

  async function handleCommentSubmit(body: string, mentionedUserIds: string[]) {
    const note = await addTaskNote({ taskId, body, mentionedUserIds });
    setNotes((prev) => [...prev, note]);
  }

  return (
    <Sheet open={open} onOpenChange={setOpen}>
      {!hideTrigger && (
        <SheetTrigger
          render={
            <Button variant="ghost" size="icon-sm" title="Expand task">
              <Expand className="size-3.5" />
            </Button>
          }
        />
      )}
      <SheetContent
        side="right"
        className="w-full sm:max-w-none data-[side=right]:w-full data-[side=right]:sm:max-w-none"
      >
        <SheetHeader className="pb-0">
          <SheetTitle className="flex items-center gap-2 pr-6">
            {isCaregiver ? (
              <span className="h-9 flex-1 py-1.5 text-lg font-semibold">{localLabel}</span>
            ) : (
              <Input
                value={localLabel}
                onChange={(e) => setLocalLabel(e.target.value)}
                onBlur={() => localLabel.trim() && localLabel !== label && save({ label: localLabel })}
                className="h-9 flex-1 border-transparent px-0 text-lg font-semibold hover:border-input focus-visible:border-ring"
              />
            )}
            {isSaving && (
              <span className="flex shrink-0 items-center gap-1 text-xs font-normal text-muted-foreground">
                <Loader2 className="size-3 animate-spin" /> Saving...
              </span>
            )}
          </SheetTitle>
        </SheetHeader>

        <div className="flex min-h-0 flex-1 items-stretch overflow-hidden">
          <div className="min-h-0 min-w-0 flex-1 overflow-y-auto px-4 pb-4 space-y-4">
            <div className="space-y-1">
              <label className="text-xs text-muted-foreground">Description</label>
              {isCaregiver ? (
                <p className="whitespace-pre-wrap p-2.5 text-sm text-muted-foreground">
                  {localDescription || "No description"}
                </p>
              ) : (
                <textarea
                  value={localDescription}
                  onChange={(e) => setLocalDescription(e.target.value)}
                  onBlur={() => localDescription !== (description ?? "") && save({ description: localDescription })}
                  rows={3}
                  placeholder="Add more detail..."
                  className="w-full rounded-lg border border-input bg-transparent p-2.5 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50"
                />
              )}
            </div>

            <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <div className="space-y-1">
              <label className="text-xs text-muted-foreground">Status</label>
              <TaskStatusSelect
                value={localStatus}
                onValueChange={(next) => {
                  setLocalStatus(next);
                  save({ status: next });
                }}
                className="w-full"
                loading={isSaving}
              />
            </div>

            <div className="space-y-1">
              <label className="text-xs text-muted-foreground">Assigned</label>
              {isCaregiver ? (
                <p className="py-1.5 text-sm">
                  {assignableUsers.filter((u) => localAssignedUserIds.includes(u.id)).map((u) => u.name).join(", ") || "—"}
                </p>
              ) : (
                <MultiUserSelect
                  items={Object.fromEntries(assignableUsers.map((u) => [u.id, u.name]))}
                  value={localAssignedUserIds}
                  onValueChange={(next) => {
                    setLocalAssignedUserIds(next);
                    if (next.length > 0) save({ assignedUserIds: next });
                  }}
                />
              )}
            </div>

            <div className="space-y-1">
              <label className="text-xs text-muted-foreground">Due date</label>
              {isCaregiver ? (
                <p className="py-1.5 text-sm">{localDueDate || "No due date"}</p>
              ) : (
                <Input
                  type="date"
                  value={localDueDate}
                  onChange={(e) => {
                    setLocalDueDate(e.target.value);
                    save({ dueDate: e.target.value });
                  }}
                  className="h-8"
                />
              )}
            </div>

            {hasReviewer && !isCaregiver && (
              <div className="space-y-1">
                <label className="text-xs text-muted-foreground">Reviewers</label>
                <MultiUserSelect
                  items={Object.fromEntries(assignableUsers.map((u) => [u.id, u.name]))}
                  value={localReviewerIds}
                  onValueChange={handleReviewersChange}
                />
              </div>
            )}
          </div>

          {localStatus === "BLOCKED" && (
            <div className="space-y-1">
              <label className="text-xs text-muted-foreground">Blocked on</label>
              <Input
                value={localBlockedReason}
                onChange={(e) => setLocalBlockedReason(e.target.value)}
                onBlur={() => save({ blockedReason: localBlockedReason })}
                placeholder="What/who is this waiting on?"
              />
            </div>
          )}

          <div className="border-t pt-4">
            <div className="mb-3 flex items-center justify-between gap-2">
              <h3 className="text-sm font-medium">Time tracked</h3>
              <AddTaskTimeDialog
                tasks={[]}
                fixedTaskId={taskId}
                accountTimezone={workingTimezone}
                triggerLabel="Log time"
                onAdded={refreshTimeSummary}
              />
            </div>
            {timeSummary && (() => {
              const severity = budgetSeverity(timeSummary.hours, timeSummary.estimatedHours);
              const severityClass = severity === "critical" ? "bg-red-500" : severity === "warning" ? "bg-amber-500" : "bg-emerald-500";
              return (
              <div className="space-y-1.5">
                <p className="text-sm">
                  {formatDuration(timeSummary.hours)}
                  {timeSummary.estimatedHours != null && ` / ${formatDuration(timeSummary.estimatedHours)} estimated`}
                </p>
                {timeSummary.estimatedHours != null && (
                  <div className="h-1.5 w-full max-w-56 overflow-hidden rounded-full bg-muted">
                    <div
                      className={`h-full ${severityClass}`}
                      style={{ width: `${Math.min(100, (timeSummary.hours / timeSummary.estimatedHours) * 100)}%` }}
                    />
                  </div>
                )}
                {!isCaregiver && (
                  <Input
                    type="number"
                    min="0"
                    step="0.5"
                    placeholder="Budget hours"
                    defaultValue={timeSummary.estimatedHours ?? ""}
                    onBlur={(e) => handleEstimatedHoursChange(e.target.value)}
                    className="h-7 w-32 text-xs"
                  />
                )}
              </div>
              );
            })()}
          </div>

          <div className="border-t pt-4">
            <h3 className="mb-3 text-sm font-medium">Files</h3>
            <TaskFilePool taskId={taskId} files={files} onFilesChange={setFiles} />
          </div>

          {!isCaregiver && (
            <div className="border-t pt-4">
              <h3 className="mb-3 text-sm font-medium">Correspondence</h3>
              <CorrespondencePanel parent={{ taskId }} canAdd />
            </div>
          )}

          <div className="border-t pt-4">
            <h3 className="mb-3 text-sm font-medium">Comments</h3>
            <CommentThread notes={notes} mentionableUsers={assignableUsers} onSubmit={handleCommentSubmit} />
          </div>
        </div>

          <div className="flex min-h-0 w-80 shrink-0 flex-col overflow-hidden border-l lg:w-96">
            <h3 className="shrink-0 px-4 pt-4 pb-3 text-sm font-medium">Activity</h3>
            <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-4">
              <AuditLogPanel
                auditLog={auditLog}
                users={Object.fromEntries(assignableUsers.map((u) => [u.id, u.name]))}
              />
            </div>
          </div>
        </div>
      </SheetContent>
    </Sheet>
  );
}
