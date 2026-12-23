"use client";

import { useEffect, useState, useTransition } from "react";
import { toast } from "sonner";
import { Send, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { unexpectedErrorMessage } from "@/lib/action-result";
import { emailWeeklyReport, getWeeklyReportSendInfo, updateWeeklyReportSettings } from "@/lib/actions/client-weekly-report";

type Info = {
  recipients: string[];
  autoSend: boolean;
  autoSendBy: string | null;
  suggestions: { email: string; label: string }[];
  sends: { id: string; week: string; recipients: string[]; automatic: boolean; sentAt: string; sentBy: string | null }[];
};

const EMAIL_RE = /^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/;

function shortDate(iso: string, withTime = false) {
  const d = new Date(withTime ? iso : `${iso}T12:00:00Z`);
  return d.toLocaleString("en-US", withTime ? { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" } : { month: "short", day: "numeric", timeZone: "UTC" });
}

/**
 * The weekly report dialog's "Email" panel (docs/client-weekly-report-plan.md,
 * Phase 4): pick who gets it (saved list first, then the client's contacts),
 * an optional note, send; plus the Monday switch and what was sent before.
 */
export function WeeklyReportSendPanel({ clientId, week, weekLabel, onClose }: { clientId: string; week: string; weekLabel: string; onClose: () => void }) {
  const [info, setInfo] = useState<Info | null>(null);
  const [chosen, setChosen] = useState<string[]>([]);
  const [extra, setExtra] = useState("");
  const [message, setMessage] = useState("");
  const [remember, setRemember] = useState(true);
  const [sending, startSend] = useTransition();
  const [saving, startSave] = useTransition();

  useEffect(() => {
    let live = true;
    getWeeklyReportSendInfo(clientId).then((r) => {
      if (!live) return;
      if (!r.ok) return toast.error(r.error);
      setInfo(r.data);
      setChosen(r.data.recipients.length ? r.data.recipients : r.data.suggestions.slice(0, 1).map((s) => s.email));
    });
    return () => {
      live = false;
    };
  }, [clientId]);

  if (!info) return <div className="p-4 text-sm text-muted-foreground">Loading…</div>;

  // Saved addresses that aren't one of the client's contacts still show as choices.
  const options = [
    ...info.suggestions,
    ...[...info.recipients, ...chosen].filter((e, i, all) => all.indexOf(e) === i && !info.suggestions.some((s) => s.email === e)).map((email) => ({ email, label: "" })),
  ];
  const toggle = (email: string, on: boolean) => setChosen((c) => (on ? [...c.filter((e) => e !== email), email] : c.filter((e) => e !== email)));

  function addExtra() {
    const emails = extra.split(/[\s,;]+/).map((e) => e.trim().toLowerCase()).filter(Boolean);
    const bad = emails.find((e) => !EMAIL_RE.test(e));
    if (bad) return toast.error(`"${bad}" isn't an email address`);
    setChosen((c) => [...new Set([...c, ...emails])]);
    setExtra("");
  }

  const alreadySent = info.sends.filter((s) => s.week === week);
  const savedChanged = [...chosen].sort().join() !== [...info.recipients].sort().join();

  function send() {
    const pending = extra.trim() ? extra.split(/[\s,;]+/).map((e) => e.trim().toLowerCase()).filter(Boolean) : [];
    const recipients = [...new Set([...chosen, ...pending])];
    if (!recipients.length) return toast.error("Pick at least one person to send it to");
    startSend(async () => {
      try {
        const r = await emailWeeklyReport(clientId, { week, recipients, message, remember: remember && savedChanged });
        if (!r.ok) return void toast.error(r.error);
        toast.success(`Sent to ${r.data.recipients.join(", ")}${r.data.loggedOnApplication ? "" : " (no application to log it on, so it's kept in the send history only)"}`);
        setExtra("");
        setMessage("");
        const fresh = await getWeeklyReportSendInfo(clientId);
        if (fresh.ok) setInfo(fresh.data);
      } catch (error) {
        toast.error(unexpectedErrorMessage(error, "Couldn't send the report"));
      }
    });
  }

  function setAuto(on: boolean) {
    const recipients = chosen.length ? chosen : info!.recipients;
    startSave(async () => {
      try {
        const r = await updateWeeklyReportSettings(clientId, { recipients, autoSend: on });
        if (!r.ok) return void toast.error(r.error);
        setInfo(r.data);
        toast.success(on ? `Every Monday at 8 am, last week's report goes to ${r.data.recipients.join(", ")}` : "Monday send turned off");
      } catch (error) {
        toast.error(unexpectedErrorMessage(error, "Couldn't save that"));
      }
    });
  }

  return (
    <div className="flex h-full min-h-0 flex-col gap-4 overflow-y-auto p-4 text-sm">
      <div className="flex items-start justify-between gap-2">
        <div>
          <p className="font-medium">Email this report</p>
          <p className="text-xs text-muted-foreground">{weekLabel}, as a PDF attachment</p>
        </div>
        <Button size="icon-sm" variant="ghost" onClick={onClose} aria-label="Close">
          <X className="size-4" />
        </Button>
      </div>

      {alreadySent.length > 0 && (
        <p className="rounded-md bg-amber-50 px-2.5 py-2 text-xs text-amber-900 dark:bg-amber-950/40 dark:text-amber-200">
          This week already went to {alreadySent[0].recipients.join(", ")} on {shortDate(alreadySent[0].sentAt, true)}.
        </p>
      )}

      <fieldset className="flex flex-col gap-2">
        <legend className="mb-1 text-xs font-medium text-muted-foreground">To</legend>
        {options.length === 0 && <p className="text-xs text-muted-foreground">No emails on file for this client: type one below.</p>}
        {options.map((o) => (
          <label key={o.email} className="flex items-start gap-2">
            <Checkbox className="mt-0.5" checked={chosen.includes(o.email)} onCheckedChange={(v) => toggle(o.email, Boolean(v))} />
            <span className="min-w-0">
              <span className="block truncate">{o.email}</span>
              {o.label && <span className="block truncate text-xs text-muted-foreground">{o.label}</span>}
            </span>
          </label>
        ))}
        <div className="flex gap-1.5">
          <Input
            value={extra}
            onChange={(e) => setExtra(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                addExtra();
              }
            }}
            placeholder="Another email"
            aria-label="Another email"
            className="h-8"
          />
          <Button size="sm" variant="outline" onClick={addExtra} disabled={!extra.trim()}>
            Add
          </Button>
        </div>
      </fieldset>

      <label className="flex flex-col gap-1.5">
        <span className="text-xs font-medium text-muted-foreground">Note (optional, at the top of the email)</span>
        <Textarea value={message} onChange={(e) => setMessage(e.target.value)} rows={3} placeholder="Hi Maria, here's where things stand…" />
      </label>

      {savedChanged && (
        <label className="flex items-center gap-2 text-xs">
          <Checkbox checked={remember} onCheckedChange={(v) => setRemember(Boolean(v))} />
          Remember these people for next time
        </label>
      )}

      <Button onClick={send} disabled={sending || (!chosen.length && !extra.trim())}>
        <Send className="size-3.5" />
        {sending ? "Sending…" : `Send${chosen.length ? ` to ${chosen.length} ${chosen.length === 1 ? "person" : "people"}` : ""}`}
      </Button>

      <div className="border-t pt-3">
        <label className="flex items-start gap-2">
          <Checkbox className="mt-0.5" checked={info.autoSend} disabled={saving} onCheckedChange={(v) => setAuto(Boolean(v))} />
          <span>
            <span className="block">Send every Monday</span>
            <span className="block text-xs text-muted-foreground">
              {info.autoSend
                ? `Last week's report goes to ${info.recipients.join(", ")} at 8 am, unless it was a quiet week or it was already sent.${info.autoSendBy ? ` Signed by ${info.autoSendBy}.` : ""}`
                : "Last week's report, at 8 am, to the people ticked above. Quiet weeks are skipped."}
            </span>
          </span>
        </label>
      </div>

      {info.sends.length > 0 && (
        <div className="border-t pt-3">
          <p className="mb-2 text-xs font-medium text-muted-foreground">Sent before</p>
          <ul className="flex flex-col gap-2">
            {info.sends.map((s) => (
              <li key={s.id} className="text-xs">
                <span className="font-medium">Week of {shortDate(s.week)}</span> · {shortDate(s.sentAt, true)}
                <span className="block truncate text-muted-foreground">
                  {s.recipients.join(", ")} · {s.automatic ? "Monday send" : (s.sentBy ?? "someone")}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
