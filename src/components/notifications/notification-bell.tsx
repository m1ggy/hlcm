"use client";

import { useEffect, useEffectEvent, useRef, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Bell, BellRing } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { markNotificationRead, markAllNotificationsRead } from "@/lib/actions/notifications";
import { ENTITY_LINKS, type EntityLinkVariant } from "@/lib/entity-links";
import { isActionNeeded } from "@/lib/notification-tiers";
import { cn } from "@/lib/utils";
import { NotificationIcon } from "./notification-icon";
import { useTabBadge } from "./use-tab-badge";
import {
  browserAlertPermission,
  requestBrowserAlerts,
  showBrowserAlert,
  type BrowserAlertPermission,
} from "./browser-alerts";

type NotificationRow = {
  id: string;
  type: string;
  message: string;
  entityType: string;
  entityId: string;
  read: boolean;
  createdAt: Date;
};

type View = "action" | "all";

// Once per browser session: "N things waiting on you" on first load.
const WAITING_SHOWN_KEY = "notifications:waiting-shown";
// How long the bell rings after something new arrives.
const RING_MS = 6000;

function timeAgo(date: Date) {
  const minutes = Math.round((Date.now() - new Date(date).getTime()) / 60000);
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  return new Date(date).toLocaleDateString();
}

export function NotificationBell({ variant = "staff" }: { variant?: EntityLinkVariant }) {
  const entityLinks = ENTITY_LINKS[variant];
  const [unread, setUnread] = useState(0);
  const [notifications, setNotifications] = useState<NotificationRow[]>([]);
  const [actionItems, setActionItems] = useState<NotificationRow[]>([]);
  const [open, setOpen] = useState(false);
  const [view, setView] = useState<View>("action");
  const [ringing, setRinging] = useState(false);
  // Only read inside the list, which never renders on the server.
  const [permission, setPermission] = useState<BrowserAlertPermission>(browserAlertPermission);
  const [isPending, startTransition] = useTransition();
  const router = useRouter();
  // Ids already seen in this tab, so only notifications that arrive while it's
  // open pop up (null until the first load: nothing pops up on page load).
  const seen = useRef<Set<string> | null>(null);
  const ringTimer = useRef<ReturnType<typeof setTimeout>>(undefined);

  useTabBadge(unread);

  const hrefFor = (n: NotificationRow) => entityLinks[n.entityType]?.(n.entityId);

  function ring() {
    setRinging(true);
    clearTimeout(ringTimer.current);
    ringTimer.current = setTimeout(() => setRinging(false), RING_MS);
  }

  function announce(fresh: NotificationRow[]) {
    const actions = fresh.filter((n) => isActionNeeded(n.type));
    ring();
    // Action-needed pop-ups stay until dismissed; FYI ones fade on their own.
    const sticky = actions.length > 0 ? { duration: Infinity, closeButton: true } : {};
    if (fresh.length === 1) {
      const n = fresh[0];
      const href = hrefFor(n);
      toast(n.message, {
        ...sticky,
        icon: <NotificationIcon type={n.type} className={cn("size-4", actions.length && "text-destructive")} />,
        ...(href && { action: { label: "Open", onClick: () => handleClickNotification(n.id, href) } }),
      });
    } else {
      const label = actions.length > 0 ? `${actions.length} new ${actions.length === 1 ? "item needs" : "items need"} you` : `${fresh.length} new notifications`;
      toast(label, { ...sticky, action: { label: "Show", onClick: () => openList(actions.length ? "action" : "all") } });
    }
    for (const n of actions) {
      showBrowserAlert({
        tag: n.id,
        title: "Carenela",
        body: n.message,
        onClick: () => handleClickNotification(n.id, hrefFor(n)),
      });
    }
  }

  async function refresh(options?: { silent?: boolean }) {
    try {
      const res = await fetch("/api/notifications");
      if (!res.ok) throw new Error("Failed to load notifications");
      const data = (await res.json()) as { count: number; notifications: NotificationRow[]; actionItems?: NotificationRow[] };
      const items = data.actionItems ?? [];
      const all = [...data.notifications, ...items];
      if (seen.current) {
        const ids = new Set<string>();
        const fresh = all.filter((n) => !n.read && !seen.current!.has(n.id) && !ids.has(n.id) && ids.add(n.id));
        if (fresh.length > 0) announce(fresh);
      } else if (items.length > 0 && !sessionStorage.getItem(WAITING_SHOWN_KEY)) {
        // First load this session: a reminder of what's still waiting.
        sessionStorage.setItem(WAITING_SHOWN_KEY, "1");
        toast(`${items.length} ${items.length === 1 ? "thing is" : "things are"} waiting on you`, {
          icon: <BellRing className="size-4 text-destructive" />,
          duration: 10000,
          action: { label: "Show", onClick: () => openList("action") },
        });
      }
      seen.current = new Set([...(seen.current ?? []), ...all.map((n) => n.id)]);
      setUnread(data.count);
      setNotifications(data.notifications);
      setActionItems(items);
    } catch (error) {
      if (!options?.silent) {
        toast.error(error instanceof Error ? error.message : "Failed to load notifications");
      }
    }
  }

  const poll = useEffectEvent(() => refresh({ silent: true }));
  useEffect(() => {
    const initial = setTimeout(poll, 0);
    const interval = setInterval(poll, 30000);
    // Back to the tab: catch up now instead of at the next tick.
    const onVisible = () => document.visibilityState === "visible" && poll();
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      clearTimeout(initial);
      clearInterval(interval);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, []);

  function openList(next: View) {
    setView(next);
    setOpen(true);
  }

  function handleOpenChange(next: boolean) {
    setOpen(next);
    if (next) {
      setView(actionItems.length > 0 ? "action" : "all");
      setRinging(false);
      refresh();
    }
  }

  function handleClickNotification(id: string, goTo?: string) {
    // The list stays open over the page otherwise, which on a phone looks
    // like the tap did nothing.
    setOpen(false);
    if (goTo) router.push(goTo);
    startTransition(async () => {
      try {
        await markNotificationRead(id);
        refresh({ silent: true });
      } catch (error) {
        toast.error(error instanceof Error ? error.message : "Failed to mark notification read");
      }
    });
  }

  function handleMarkAll() {
    startTransition(async () => {
      try {
        await markAllNotificationsRead();
        refresh({ silent: true });
      } catch (error) {
        toast.error(error instanceof Error ? error.message : "Failed to mark all as read");
      }
    });
  }

  async function handleEnableAlerts() {
    const result = await requestBrowserAlerts();
    setPermission(result);
    if (result === "granted") toast.success("Desktop alerts are on for this browser");
    else if (result === "denied") toast.error("Your browser blocked alerts. Allow them in the site settings (the icon left of the address).");
  }

  const needsYou = actionItems.length;
  const list = view === "action" ? actionItems : notifications;

  return (
    <DropdownMenu open={open} onOpenChange={handleOpenChange}>
      <DropdownMenuTrigger
        render={
          <Button
            variant={needsYou > 0 ? "outline" : "ghost"}
            size={needsYou > 0 ? "sm" : "icon-sm"}
            className={cn(
              "relative",
              needsYou > 0 && "border-destructive/40 bg-destructive/10 text-destructive hover:bg-destructive/15 hover:text-destructive"
            )}
            data-tour="notifications"
            aria-label={unread > 0 ? `Notifications, ${unread} unread` : "Notifications"}
          >
            {ringing && <span className="absolute inset-0 animate-ping rounded-md bg-destructive/30" aria-hidden />}
            {needsYou > 0 || ringing ? (
              <BellRing className={cn("size-4", ringing && "animate-bounce")} />
            ) : (
              <Bell className="size-4" />
            )}
            {needsYou > 0 && <span className="hidden text-xs font-semibold sm:inline">{needsYou} need{needsYou === 1 ? "s" : ""} you</span>}
            {unread > 0 && needsYou === 0 && (
              <Badge variant="destructive" className="absolute -top-1 -right-1 h-4 min-w-4 px-1">
                {unread > 9 ? "9+" : unread}
              </Badge>
            )}
            {needsYou > 0 && (
              <Badge variant="destructive" className="absolute -top-1.5 -right-1.5 h-4 min-w-4 px-1 sm:hidden">
                {needsYou > 9 ? "9+" : needsYou}
              </Badge>
            )}
          </Button>
        }
      />
      <DropdownMenuContent align="end" className="w-96 max-w-[calc(100vw-1rem)] p-0">
        <div className="flex items-center justify-between border-b px-3 py-2">
          <span className="text-sm font-medium">Notifications</span>
          {unread > 0 && (
            <Button variant="ghost" size="xs" onClick={handleMarkAll} loading={isPending}>
              Mark all read
            </Button>
          )}
        </div>
        <div className="flex gap-1 border-b px-2 py-1.5" role="tablist">
          {(
            [
              ["action", `Needs you${needsYou ? ` (${needsYou})` : ""}`],
              ["all", `All${unread ? ` (${unread} unread)` : ""}`],
            ] as const
          ).map(([key, label]) => (
            <button
              key={key}
              type="button"
              role="tab"
              aria-selected={view === key}
              onClick={() => setView(key)}
              className={cn(
                "rounded-md px-2 py-1 text-xs font-medium",
                view === key ? "bg-muted text-foreground" : "text-muted-foreground hover:text-foreground"
              )}
            >
              {label}
            </button>
          ))}
        </div>
        {permission === "default" && (
          <div className="flex items-center justify-between gap-2 border-b bg-muted/50 px-3 py-2 text-xs">
            <span className="text-muted-foreground">Get a desktop alert when something needs you.</span>
            <Button variant="outline" size="xs" onClick={handleEnableAlerts}>
              Turn on
            </Button>
          </div>
        )}
        <div className="max-h-96 overflow-y-auto">
          {list.length === 0 && (
            <p className="p-4 text-center text-sm text-muted-foreground">
              {view === "action" ? "Nothing needs you right now" : "No notifications yet"}
            </p>
          )}
          {list.map((n) => {
            const action = isActionNeeded(n.type);
            return (
              <Link
                key={n.id}
                href={hrefFor(n) ?? "/"}
                onClick={() => handleClickNotification(n.id)}
                className={cn(
                  "flex gap-2.5 border-b border-l-2 border-l-transparent px-3 py-2 text-sm last:border-b-0 hover:bg-muted",
                  n.read ? "text-muted-foreground" : "font-medium",
                  !n.read && action && "border-l-destructive bg-destructive/5"
                )}
              >
                <NotificationIcon
                  type={n.type}
                  className={cn("mt-0.5 size-4 shrink-0", !n.read && action ? "text-destructive" : "text-muted-foreground")}
                />
                <span className="min-w-0 flex-1">
                  <span className="block">{n.message}</span>
                  <span className="block text-xs font-normal text-muted-foreground">{timeAgo(n.createdAt)}</span>
                </span>
                {!n.read && <span className="mt-1.5 size-2 shrink-0 rounded-full bg-primary" aria-label="Unread" />}
              </Link>
            );
          })}
        </div>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
