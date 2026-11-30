import { db } from "@/lib/db";
import { UserFacingError } from "@/lib/user-facing-error";
import type { AgentContext } from "@/lib/agent-auth";

// Clock skew allowed between the desktop app's timestamps and the server's.
export const CLOCK_SKEW_MS = 60 * 1000;

/**
 * The AGENT session an upload claims to belong to. It must be this user's,
 * opened by this same device: a second laptop can't attach activity to a
 * session it isn't tracking. May already be closed (offline queue catch-up).
 */
export async function ownedAgentEntry(ctx: AgentContext, timeEntryId: string) {
  const entry = await db.timeEntry.findUnique({
    where: { id: timeEntryId },
    select: { id: true, userId: true, source: true, agentDeviceId: true, clockIn: true, clockOut: true },
  });
  if (!entry || entry.userId !== ctx.user.id || entry.source !== "AGENT" || entry.agentDeviceId !== ctx.device.id) {
    throw new UserFacingError("That session isn't tracked by this device");
  }
  return entry;
}

/** How far off a computer's clock may be and still have its uploads moved into place. */
export const MAX_CLOCK_OFF_MS = 12 * 60 * 60 * 1000;

/**
 * [start, end] from the app, moved into the session if the computer's clock
 * is off. The app's times come from the computer's clock: one running ahead
 * stamps everything in the future, one running behind before clock-in.
 * Rejecting those lost the person's activity and screenshots over a setting
 * they never see, so the whole span is moved by how far it overshoots (the
 * clock's error, give or take), then kept within the session. Only nonsense
 * (more than 12 hours off) is refused.
 */
export function fitToSession(entry: { clockIn: Date; clockOut: Date | null }, start: Date, end: Date, now = new Date()): { start: Date; end: Date } {
  const clockIn = entry.clockIn.getTime();
  const sessionEnd = (entry.clockOut ?? now).getTime();
  let shift = 0;
  if (end.getTime() > sessionEnd + CLOCK_SKEW_MS) shift = sessionEnd - end.getTime();
  else if (start.getTime() < clockIn - CLOCK_SKEW_MS) shift = clockIn - start.getTime();
  if (Math.abs(shift) > MAX_CLOCK_OFF_MS) {
    console.warn(
      `Agent upload refused, clock off by more than 12 h: ${start.toISOString()}–${end.toISOString()}, session ${entry.clockIn.toISOString()}–${entry.clockOut?.toISOString() ?? "open"}, server now ${now.toISOString()}`
    );
    throw new UserFacingError("Outside the clocked-in session");
  }
  if (shift === 0) return { start, end };
  const fittedStart = Math.min(Math.max(start.getTime() + shift, clockIn), sessionEnd);
  const fittedEnd = Math.max(Math.min(end.getTime() + shift, sessionEnd), fittedStart);
  console.warn(`Agent upload moved ${Math.round(shift / 1000)} s into its session (computer clock off)`);
  return { start: new Date(fittedStart), end: new Date(fittedEnd) };
}
