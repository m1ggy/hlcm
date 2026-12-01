import { db } from "@/lib/db";
import { agentJson, authenticateAgent } from "@/lib/agent-auth";
import { clockState } from "@/lib/agent-state";
import { getEmailBranding } from "@/lib/email";
import { NOTIFICATION_HEADINGS, notificationLink } from "@/lib/notifications";
import { ACTION_NEEDED_TYPES } from "@/lib/notification-tiers";

// Unread action-needed notifications from this long ago or newer ride along
// on the heartbeat; the app shows the ones it hasn't shown yet (app 0.6.0+).
const ALERT_LOOKBACK_MS = 24 * 60 * 60 * 1000;

async function desktopAlerts(userId: string) {
  const rows = await db.notification.findMany({
    where: {
      userId,
      read: false,
      type: { in: [...ACTION_NEEDED_TYPES] },
      createdAt: { gte: new Date(Date.now() - ALERT_LOOKBACK_MS) },
    },
    select: { id: true, type: true, message: true },
    orderBy: { createdAt: "desc" },
    take: 10,
  });
  if (rows.length === 0) return [];
  const { appUrl } = await getEmailBranding();
  return rows.map((r) => ({ id: r.id, title: NOTIFICATION_HEADINGS[r.type], message: r.message, url: notificationLink(appUrl, r.id) }));
}

/**
 * Sent once a minute while the app runs. Keeps this device's open session
 * alive (see closeSilentAgentSessions) and hands back the current clock
 * state, so the app notices a web clock-out or a server auto clock-out.
 * Also carries the person's unread action-needed notifications, which the
 * app shows as desktop notifications.
 */
export async function POST(request: Request) {
  return agentJson(async () => {
    const { user, device } = await authenticateAgent(request);
    await db.timeEntry.updateMany({
      where: { userId: user.id, clockOut: null, source: "AGENT", agentDeviceId: device.id },
      data: { lastHeartbeatAt: new Date() },
    });
    const [state, alerts] = await Promise.all([clockState(user.id, device.id), desktopAlerts(user.id)]);
    return { ...state, alerts };
  });
}
