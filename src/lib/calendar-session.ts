import { currentOrganization, db } from "@/lib/db";
import { requireSession } from "@/lib/rbac";
import { DEFAULT_TIMEZONE } from "@/lib/time-entries";
import type { CalendarActor } from "@/lib/calendar";

/** The signed-in person as a calendar viewer: their own timezone, else the workspace's. */
export async function calendarActor(): Promise<CalendarActor> {
  const session = await requireSession();
  const [org, me] = await Promise.all([
    currentOrganization(),
    db.user.findUnique({ where: { id: session.user.id }, select: { timezone: true } }),
  ]);
  return {
    userId: session.user.id,
    role: session.user.role,
    timeZone: me?.timezone || org.timezone || DEFAULT_TIMEZONE,
    orgKind: org.kind,
    isAssigned: Boolean(session.user.isAssigned),
    careEnabled: org.careEnabled,
  };
}
