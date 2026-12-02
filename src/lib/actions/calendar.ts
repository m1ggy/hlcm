"use server";

import { revalidatePath } from "next/cache";
import { db } from "@/lib/db";
import { toActionResult } from "@/lib/action-result";
import { UserFacingError } from "@/lib/user-facing-error";
import { calendarActor } from "@/lib/calendar-session";
import { parseItemId } from "@/lib/calendar-shared";
import { isDay } from "@/lib/calendar-dates";
import { createEvent, dayDiff, deleteEvent, moveEvent, shiftDays, updateEvent, type EventInput } from "@/lib/calendar-events";
import { updateTask } from "@/lib/actions/tasks";
import { updateTaskAction as updateWorkTaskAction } from "@/lib/actions/work";

// Calendar writes (docs/calendar-plan.md, Phase 2): own events, and drag to
// reschedule. Moving a task goes through that task's own update action, so
// its permission check, history and notifications are exactly the same as
// changing the date on the task itself.

function refresh() {
  revalidatePath("/calendar");
}

export async function createEventAction(input: EventInput) {
  return toActionResult(async () => {
    const event = await createEvent(await calendarActor(), input);
    refresh();
    return { id: `event:${event.id}` };
  });
}

export async function updateEventAction(itemId: string, input: EventInput) {
  return toActionResult(async () => {
    await updateEvent(await calendarActor(), parseItemId(itemId).rowId, input);
    refresh();
  });
}

export async function deleteEventAction(itemId: string) {
  return toActionResult(async () => {
    await deleteEvent(await calendarActor(), parseItemId(itemId).rowId);
    refresh();
  });
}

/**
 * Drops a calendar item, picked up on `fromDay`, on `toDay` (and, on the
 * time grid, at `toMinutes`). Own events move; a licensing task's due date
 * becomes that day; a project task's start and due dates shift together by
 * the days it moved.
 */
export async function moveItemAction(itemId: string, fromDay: string, toDay: string, toMinutes: number | null) {
  return toActionResult(async () => {
    if (!isDay(toDay) || !isDay(fromDay)) throw new UserFacingError("Pick a date");
    const { kind, rowId } = parseItemId(itemId);
    const actor = await calendarActor();
    if (kind === "event") {
      await moveEvent(actor, rowId, fromDay, toDay, toMinutes);
    } else if (kind === "task") {
      const form = new FormData();
      form.set("dueDate", toDay);
      await updateTask(rowId, form);
    } else if (kind === "work") {
      const task = await db.workTask.findUnique({ where: { id: rowId }, select: { startDate: true, dueDate: true } });
      if (!task) throw new UserFacingError("That task is gone — it may have just been deleted");
      if (!task.startDate && !task.dueDate) throw new UserFacingError("That task has no dates to move");
      const days = dayDiff(fromDay, toDay);
      const result = await updateWorkTaskAction(rowId, { startDate: shiftDays(task.startDate, days), dueDate: shiftDays(task.dueDate, days) });
      if (!result.ok) throw new UserFacingError(result.error);
    } else {
      throw new UserFacingError("That can't be moved from the calendar");
    }
    refresh();
  });
}
