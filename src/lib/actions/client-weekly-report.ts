"use server";

import { db } from "@/lib/db";
import { toActionResult } from "@/lib/action-result";
import { UserFacingError } from "@/lib/user-facing-error";
import { parseWeek, viewer } from "@/lib/client-weekly-report-export";
import { saveWeeklyReportSettings, sendClientWeeklyReport, weeklyReportSendInfo } from "@/lib/client-weekly-report-send";

// The weekly report dialog's Send panel (docs/client-weekly-report-plan.md,
// Phase 4). Same people as the report itself (viewer(): ADMIN/MANAGER/STAFF
// and up, developers only while it's being finished).

async function knownClient(clientId: string) {
  const client = await db.client.findUnique({ where: { id: clientId }, select: { id: true } });
  if (!client) throw new UserFacingError("That client wasn't found");
}

export async function getWeeklyReportSendInfo(clientId: string) {
  return toActionResult(async () => {
    const v = await viewer();
    await knownClient(clientId);
    return weeklyReportSendInfo(v.org.id, clientId);
  });
}

export async function emailWeeklyReport(clientId: string, input: { week: string; recipients: string[]; message?: string; remember?: boolean }) {
  return toActionResult(async () => {
    const v = await viewer();
    await knownClient(clientId);
    const monday = parseWeek(input.week, v.timeZone);
    const result = await sendClientWeeklyReport(v.actor, clientId, monday, { recipients: input.recipients, message: input.message }, { name: v.org.name, timezone: v.org.timezone });
    if (input.remember) {
      const current = await db.client.findUniqueOrThrow({ where: { id: clientId }, select: { weeklyReportAutoSend: true } });
      await saveWeeklyReportSettings(v.actor, clientId, { recipients: result.recipients, autoSend: current.weeklyReportAutoSend });
    }
    return result;
  });
}

export async function updateWeeklyReportSettings(clientId: string, input: { recipients: string[]; autoSend: boolean }) {
  return toActionResult(async () => {
    const v = await viewer();
    await knownClient(clientId);
    await saveWeeklyReportSettings(v.actor, clientId, input);
    return weeklyReportSendInfo(v.org.id, clientId);
  });
}
