// Which notifications ask something of the reader and which are just news.
// Shared by the bell (what pops up and stays up, what lights the bell), the
// browser and desktop alerts (action-needed only), and the email side
// (action-needed emailed at once, FYI batched into the evening digest).
// Plain strings, no server imports: the bell is a Client Component.
import type { NotificationType } from "@/generated/prisma/enums";

const ACTION_NEEDED: readonly NotificationType[] = [
  "TASK_ASSIGNED",
  "TASK_REASSIGNED",
  "TASK_REVIEW_REQUESTED",
  "MENTIONED",
  "WORK_TASK_ASSIGNED",
  "WORK_TASK_REQUESTED",
  "WORK_TASK_URGENT",
  "WORK_TASK_NUDGED",
  "PAYROLL_PROBLEM_REPORTED",
  "CARE_INCIDENT_REPORTED",
  "ENVELOPE_DECLINED",
  "MEETING_REMINDER",
  "EOD_REMINDER",
];

// Action-needed, but a reminder hours later is no use (the meeting has
// started, the day is over) or they were already texted the moment it
// happened (urgent tasks).
const NO_REMINDER: readonly NotificationType[] = ["MEETING_REMINDER", "EOD_REMINDER", "WORK_TASK_URGENT"];

export function isActionNeeded(type: string): boolean {
  return (ACTION_NEEDED as readonly string[]).includes(type);
}

export const ACTION_NEEDED_TYPES = ACTION_NEEDED;
export const REMINDER_TYPES: readonly NotificationType[] = ACTION_NEEDED.filter((t) => !NO_REMINDER.includes(t));

/** Unread this long and an action-needed notification gets its one reminder. */
export const REMINDER_AFTER_HOURS = 4;
