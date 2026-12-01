// Desktop notifications for the person's unread action-needed notifications
// (an assignment, a mention, a review request...). The heartbeat hands back
// the current unread ones; this decides which to pop up so each shows once.

export type Alert = { id: string; title: string; message: string; url: string };

/** What to show now: nothing, one notification, or "N things waiting". */
export type AlertPopup = { kind: "one"; alert: Alert } | { kind: "many"; count: number } | null;

export class AlertInbox {
  private shown = new Set<string>();

  /**
   * The heartbeat's unread alerts in, the pop-up to show out. Several new
   * at once (the first heartbeat after starting, or back online) become one
   * summary instead of a stack.
   */
  take(alerts: Alert[] | undefined): AlertPopup {
    if (!alerts) return null; // a server too old to send them
    const fresh = alerts.filter((a) => !this.shown.has(a.id));
    for (const a of fresh) this.shown.add(a.id);
    // Forget what's been read since, so the set doesn't grow forever.
    const current = new Set(alerts.map((a) => a.id));
    for (const id of this.shown) if (!current.has(id)) this.shown.delete(id);
    if (fresh.length === 0) return null;
    return fresh.length === 1 ? { kind: "one", alert: fresh[0] } : { kind: "many", count: fresh.length };
  }

  /** Signed out: the next person starts fresh. */
  clear() {
    this.shown.clear();
  }
}
