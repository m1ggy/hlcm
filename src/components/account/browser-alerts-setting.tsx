"use client";

import { useState, useSyncExternalStore } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  browserAlertPermission,
  requestBrowserAlerts,
  type BrowserAlertPermission,
} from "@/components/notifications/browser-alerts";

const COPY: Record<BrowserAlertPermission, string> = {
  granted: "On in this browser. You'll get a desktop alert when something needs you and this tab isn't in front.",
  default: "Get a desktop alert from this browser when something needs you (an assignment, a mention, a review request) and this tab isn't in front.",
  denied: "Blocked in this browser. To turn them on, allow notifications in the site settings (the icon left of the address), then reload.",
  unsupported: "This browser can't show desktop alerts. The Carenela desktop app shows them too.",
};

const noop = () => () => {};

/** Account → Notifications: this browser's permission for desktop alerts (src/components/notifications/browser-alerts.ts). */
export function BrowserAlertsSetting() {
  // The permission lives in the browser: read it there, "unsupported" on the server.
  const initial = useSyncExternalStore(noop, browserAlertPermission, () => "unsupported" as const);
  const [asked, setAsked] = useState<BrowserAlertPermission | null>(null);
  const permission = asked ?? initial;

  async function turnOn() {
    const result = await requestBrowserAlerts();
    setAsked(result);
    if (result === "granted") toast.success("Desktop alerts are on for this browser");
  }

  return (
    <div className="space-y-2">
      <p className="text-sm font-medium">Desktop alerts</p>
      <p className="text-xs text-muted-foreground">{COPY[permission]}</p>
      {permission === "default" && (
        <Button variant="outline" size="sm" onClick={turnOn}>
          Turn on desktop alerts
        </Button>
      )}
    </div>
  );
}
