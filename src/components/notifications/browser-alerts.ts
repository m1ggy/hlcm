"use client";

// System notifications from the browser for action-needed notifications,
// while the app is open in a tab the person isn't looking at. Off until they
// allow it (the bell and Account offer the one-time browser prompt).

export type BrowserAlertPermission = NotificationPermission | "unsupported";

export function browserAlertPermission(): BrowserAlertPermission {
  if (typeof window === "undefined" || !("Notification" in window)) return "unsupported";
  return Notification.permission;
}

export async function requestBrowserAlerts(): Promise<BrowserAlertPermission> {
  if (browserAlertPermission() === "unsupported") return "unsupported";
  return Notification.requestPermission();
}

/**
 * Shows one system notification, unless the tab is in front (the in-app
 * pop-up covers that). Several open tabs each try; the shared `tag` makes
 * the browser show it once.
 */
export function showBrowserAlert(opts: { tag: string; title: string; body: string; onClick: () => void }) {
  if (browserAlertPermission() !== "granted" || document.visibilityState === "visible") return;
  try {
    const n = new Notification(opts.title, { body: opts.body, tag: opts.tag, icon: "/icon.svg" });
    n.onclick = () => {
      window.focus();
      opts.onClick();
      n.close();
    };
  } catch {
    // Some mobile browsers only allow notifications from a service worker.
  }
}
