"use client";

import { useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { ChevronDown, ChevronRight, Plus, Briefcase, Archive } from "lucide-react";
import { updateTask, createStandaloneTask, archiveTask } from "@/lib/actions/tasks";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { MultiUserSelect } from "@/components/ui/multi-user-select";
import { TASK_STATUSES, isTaskOverdue, type TaskPriorityValue } from "@/lib/task-status";
import { TaskPriorityBadge } from "./task-priority-badge";
import { TaskStatusSelect } from "./task-status-select";
import { TaskDetailDialog } from "./task-detail-dialog";
import { TaskCheck } from "@/components/work/task-update-dialog";
import { Option, TaskUserRef } from "./task-types";

type Subtask = {
  id: string;
  label: string;
  description: string | null;
  status: (typeof TASK_STATUSES)[number];
  dueDate: Date | null;
  blockedReason: string | null;
  assignedUsers: TaskUserRef[];
};

type MyTask = {
  id: string;
  label: string;
  description: string | null;
  status: (typeof TASK_STATUSES)[number];
  dueDate: Date | null;
  blockedReason: string | null;
  recurrenceRule: string | null;
  createdById: string;
  assignedUsers: TaskUserRef[];
  subtasks: Subtask[];
  application: { id: string; name: string; client: { name: string } } | null;
  clientService: { id: string; name: string; client: { id: string; name: string } } | null;
  priority: TaskPriorityValue | null;
};

function toDateInputValue(date: Date | null) {
  if (!date) return "";
  return new Date(date).toISOString().slice(0, 10);
}

export function MyTaskRow({
  task,
  assignableUsers,
  isAdmin,
  isCaregiver,
}: {
  task: MyTask;
  assignableUsers: Option[];
  isAdmin?: boolean;
  isCaregiver?: boolean;
}) {
  const router = useRouter();
  const [isSaving, startTransition] = useTransition();
  const [isAdding, startAdding] = useTransition();
  const [isArchiving, startArchiving] = useTransition();
  const [status, setStatus] = useState(task.status);
  const [assignedUserIds, setAssignedUserIds] = useState(task.assignedUsers.map((u) => u.id));
  const [dueDate, setDueDate] = useState(toDateInputValue(task.dueDate));
  const [blockedReason, setBlockedReason] = useState(task.blockedReason ?? "");
  const [expanded, setExpanded] = useState(false);

  function save(overrides: Partial<{ status: string; assignedUserIds: string[]; dueDate: string; blockedReason: string }>) {
    const formData = new FormData();
    if (overrides.status !== undefined) formData.set("status", overrides.status);
    for (const id of overrides.assignedUserIds ?? []) formData.append("assignedUserId", id);
    if (overrides.dueDate !== undefined) formData.set("dueDate", overrides.dueDate);
    if (overrides.blockedReason !== undefined) formData.set("blockedReason", overrides.blockedReason);
    startTransition(async () => {
      try {
        await updateTask(task.id, formData);
        router.refresh();
      } catch (error) {
        toast.error(error instanceof Error ? error.message : "Failed to update task");
      }
    });
  }

  function addSubtask() {
    const formData = new FormData();
    formData.set("label", "New subtask");
    for (const id of assignedUserIds) formData.append("assignedUserId", id);
    formData.set("parentTaskId", task.id);
    startAdding(async () => {
      try {
        await createStandaloneTask(formData);
        setExpanded(true);
        router.refresh();
      } catch (error) {
        toast.error(error instanceof Error ? error.message : "Failed to add subtask");
      }
    });
  }

  const overdue = isTaskOverdue(dueDate, status);

  function archive() {
    if (!confirm(`Archive "${task.label}"? It'll drop out of My Tasks — nothing is deleted.`)) return;
    startArchiving(async () => {
      try {
        await archiveTask(task.id);
        toast.success("Archived");
        router.refresh();
      } catch (error) {
        toast.error(error instanceof Error ? error.message : "Failed to archive task");
      }
    });
  }

  return (
    <div className={`rounded-lg border p-3 ${overdue ? "border-destructive/40" : ""}`}>
      <div className="flex flex-wrap items-center gap-2">
        {task.subtasks.length > 0 ? (
          <button
            type="button"
            onClick={() => setExpanded((v) => !v)}
            className="flex items-center gap-0.5 text-muted-foreground"
            title={expanded ? "Collapse subtasks" : "Expand subtasks"}
          >
            {expanded ? <ChevronDown className="size-4" /> : <ChevronRight className="size-4" />}
            <span className="text-xs tabular-nums">{task.subtasks.length}</span>
          </button>
        ) : (
          <span className="inline-block w-4" />
        )}
        {!isCaregiver && (
          <TaskCheck
            licensing
            task={{ id: task.id, title: task.label, status, clientCanSee: Boolean(task.application || task.clientService) }}
            onChanged={(s) => setStatus(s as typeof status)}
          />
        )}
        <span className="min-w-[10rem] flex-1 font-medium">{task.label}</span>
        {task.application ? (
          <Link href={`/applications/${task.application.id}`} onClick={(e) => e.stopPropagation()}>
            <Badge variant="outline" className="hover:bg-accent">
              <Briefcase /> {task.application.name} · {task.application.client.name}
            </Badge>
          </Link>
        ) : task.clientService ? (
          <Link
            href={`/clients/${task.clientService.client.id}/services/${task.clientService.id}`}
            onClick={(e) => e.stopPropagation()}
          >
            <Badge variant="outline" className="hover:bg-accent">
              <Briefcase /> {task.clientService.name} · {task.clientService.client.name}
            </Badge>
          </Link>
        ) : (
          <Badge variant="outline" className="text-muted-foreground">
            <Briefcase /> Internal
          </Badge>
        )}
        {task.priority && <TaskPriorityBadge priority={task.priority} />}
        {task.recurrenceRule && <Badge variant="outline">Repeats {task.recurrenceRule}</Badge>}
        {overdue && <Badge variant="destructive">Overdue</Badge>}
        {!isCaregiver && (
          <Button variant="ghost" size="icon-sm" className="size-6" onClick={addSubtask} loading={isAdding} title="Add subtask">
            <Plus className="size-3.5" />
          </Button>
        )}
        <TaskDetailDialog
          taskId={task.id}
          label={task.label}
          description={task.description}
          status={task.status}
          dueDate={task.dueDate}
          blockedReason={task.blockedReason}
          assignedUserIds={assignedUserIds}
          reviewerIds={[]}
          hasReviewer={false}
          assignableUsers={assignableUsers}
          isCaregiver={isCaregiver}
        />
        {isAdmin && (
          <Button
            variant="ghost"
            size="icon-sm"
            className="size-6 text-muted-foreground hover:text-destructive"
            onClick={archive}
            loading={isArchiving}
            title="Archive task"
          >
            <Archive className="size-3.5" />
          </Button>
        )}
        <div className={status === "COMPLETED" ? "-m-1 rounded-lg bg-emerald-500/10 p-1 dark:bg-emerald-500/15" : undefined}>
          <TaskStatusSelect
            value={status}
            onValueChange={(next) => {
              setStatus(next);
              save({ status: next });
            }}
            className="w-40"
            loading={isSaving}
          />
        </div>
        {isCaregiver ? (
          <span className={overdue ? "text-sm text-destructive" : "text-sm text-muted-foreground"}>{dueDate || "No due date"}</span>
        ) : (
          <Input
            type="date"
            value={dueDate}
            onChange={(e) => {
              setDueDate(e.target.value);
              save({ dueDate: e.target.value });
            }}
            className={overdue ? "w-36 border-destructive/50 text-destructive focus-visible:border-ring" : "w-36"}
          />
        )}
      </div>

      {!isCaregiver && (
        <div className="mt-2 flex flex-wrap items-center gap-2 text-sm">
          <span className="text-muted-foreground">Assigned:</span>
          <MultiUserSelect
            items={Object.fromEntries(assignableUsers.map((u) => [u.id, u.name]))}
            value={assignedUserIds}
            onValueChange={(next) => {
              setAssignedUserIds(next);
              if (next.length > 0) save({ assignedUserIds: next });
            }}
            className="w-64"
          />
        </div>
      )}

      {status === "BLOCKED" && (
        <div className="mt-2">
          <Input
            placeholder="What/who is this blocked on?"
            value={blockedReason}
            onChange={(e) => setBlockedReason(e.target.value)}
            onBlur={() => save({ blockedReason })}
            className="text-sm"
          />
        </div>
      )}

      {expanded && task.subtasks.length > 0 && (
        <div className="mt-3 space-y-2 border-t pt-3">
          {task.subtasks.map((subtask) => (
            <SubtaskRow key={subtask.id} subtask={subtask} assignableUsers={assignableUsers} isAdmin={isAdmin} isCaregiver={isCaregiver} />
          ))}
        </div>
      )}
    </div>
  );
}

function SubtaskRow({
  subtask,
  assignableUsers,
  isAdmin,
  isCaregiver,
}: {
  subtask: Subtask;
  assignableUsers: Option[];
  isAdmin?: boolean;
  isCaregiver?: boolean;
}) {
  const router = useRouter();
  const [isSaving, startTransition] = useTransition();
  const [isArchiving, startArchiving] = useTransition();
  const [status, setStatus] = useState(subtask.status);
  const [assignedUserIds, setAssignedUserIds] = useState(subtask.assignedUsers.map((u) => u.id));
  const [dueDate, setDueDate] = useState(toDateInputValue(subtask.dueDate));

  function save(overrides: Partial<{ status: string; assignedUserIds: string[]; dueDate: string }>) {
    const formData = new FormData();
    if (overrides.status !== undefined) formData.set("status", overrides.status);
    for (const id of overrides.assignedUserIds ?? []) formData.append("assignedUserId", id);
    if (overrides.dueDate !== undefined) formData.set("dueDate", overrides.dueDate);
    startTransition(async () => {
      try {
        await updateTask(subtask.id, formData);
        router.refresh();
      } catch (error) {
        toast.error(error instanceof Error ? error.message : "Failed to update subtask");
      }
    });
  }

  const overdue = isTaskOverdue(dueDate, status);

  function archive() {
    if (!confirm(`Archive "${subtask.label}"? It'll drop out of My Tasks — nothing is deleted.`)) return;
    startArchiving(async () => {
      try {
        await archiveTask(subtask.id);
        toast.success("Archived");
        router.refresh();
      } catch (error) {
        toast.error(error instanceof Error ? error.message : "Failed to archive task");
      }
    });
  }

  return (
    <div className="flex flex-wrap items-center gap-2 rounded-lg bg-muted/30 p-2 pl-8 text-sm">
      {!isCaregiver && (
        <TaskCheck
          licensing
          task={{ id: subtask.id, title: subtask.label, status, clientCanSee: false }}
          allowSkip
          onChanged={(s) => setStatus(s as typeof status)}
        />
      )}
      <span className="min-w-[9rem] flex-1">{subtask.label}</span>
      {overdue && <Badge variant="destructive">Overdue</Badge>}
      <TaskDetailDialog
        taskId={subtask.id}
        label={subtask.label}
        description={subtask.description}
        status={subtask.status}
        dueDate={subtask.dueDate}
        blockedReason={subtask.blockedReason}
        assignedUserIds={assignedUserIds}
        reviewerIds={[]}
        hasReviewer={false}
        assignableUsers={assignableUsers}
        isCaregiver={isCaregiver}
      />
      <div className={status === "COMPLETED" ? "-m-1 rounded-lg bg-emerald-500/10 p-1 dark:bg-emerald-500/15" : undefined}>
        <TaskStatusSelect
          value={status}
          onValueChange={(next) => {
            setStatus(next);
            save({ status: next });
          }}
          className="w-40"
          loading={isSaving}
        />
      </div>
      {!isCaregiver && (
        <>
          <MultiUserSelect
            items={Object.fromEntries(assignableUsers.map((u) => [u.id, u.name]))}
            value={assignedUserIds}
            onValueChange={(next) => {
              setAssignedUserIds(next);
              if (next.length > 0) save({ assignedUserIds: next });
            }}
            className="w-56"
          />
          <Input
            type="date"
            value={dueDate}
            onChange={(e) => {
              setDueDate(e.target.value);
              save({ dueDate: e.target.value });
            }}
            className={overdue ? "w-36 border-destructive/50 text-destructive focus-visible:border-ring" : "w-36"}
          />
        </>
      )}
      {isAdmin && (
        <Button
          variant="ghost"
          size="icon-sm"
          className="size-6 text-muted-foreground hover:text-destructive"
          onClick={archive}
          loading={isArchiving}
          title="Archive task"
        >
          <Archive className="size-3.5" />
        </Button>
      )}
    </div>
  );
}
