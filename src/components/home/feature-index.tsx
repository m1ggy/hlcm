"use client";

import { useState } from "react";
// The home page's feature list (src/app/home): every group from FEATURES.txt
// as a picker: group names on the left, the chosen group's app view and
// features on the right. Every panel is rendered (inactive ones hidden), so
// all of it is in the page's HTML. Only claim what the app does
// today; the "planned, not built yet" list stays off the page.

import { cn } from "@/lib/utils";

type Tone = "blue" | "gold" | "green" | "red" | "gray";
type Group = {
  id: string;
  title: string;
  summary: string;
  items: [string, string][];
  preview: { title: string; rows: [string, string, Tone][] };
};

const TONE: Record<Tone, string> = {
  blue: "bg-primary/10 text-primary",
  gold: "bg-marigold-tint text-marigold-ink",
  green: "bg-emerald-500/10 text-emerald-700 dark:text-emerald-400",
  red: "bg-red-500/10 text-red-700 dark:text-red-400",
  gray: "bg-muted text-muted-foreground",
};

const GROUPS: Group[] = [
  {
    id: "crm",
    title: "Clients and cases",
    summary: "One record per client, with every case, service and conversation on it.",
    items: [
      ["Client records", "Contacts, owners, client groups and statuses, with every case and service on one page."],
      ["Pipelines", "Move each application through stages you define, by case type and license type."],
      ["Aging alerts", "A case that sits in one stage too long gets flagged."],
      ["Leads from Calendly", "A booking becomes a lead, with meeting reminders and an owner."],
      ["Correspondence", "Calls, emails and notes in one timeline. Drop in .eml or .msg files."],
      ["Share links", "Send a client a read-only view of their case. No account needed."],
    ],
    preview: {
      title: "Pipeline · this week",
      rows: [
        ["Sunrise Home Care: IDOA license", "Application sent", "blue"],
        ["Oak Grove CILA: Step II", "Stuck 12 days", "red"],
        ["New lead: Riverbend Care", "Call booked", "gold"],
        ["Harbor Health: renewal", "Approved", "green"],
      ],
    },
  },
  {
    id: "licensing",
    title: "Licensing checklists",
    summary: "Write the steps for a license once, then reuse them for every client.",
    items: [
      ["Service checklists", "Templates that become a project in the client's workspace."],
      ["Steps that need a file", "A step isn't done until its document is uploaded."],
      ["Folders that fill themselves", "Each checklist brings its folders, and uploads land in the right one."],
      ["Named completions", "Every finished step records who did it and when."],
      ["Progress across clients", "See how far along every client is, and who has stalled."],
    ],
    preview: {
      title: "CILA Step II checklist",
      rows: [
        ["Policies and procedures manual", "Done · Jamie", "green"],
        ["Floor plan and fire inspection", "File needed", "gold"],
        ["Staff background checks", "In progress", "blue"],
        ["Submit application packet", "Not started", "gray"],
      ],
    },
  },
  {
    id: "care",
    title: "Caregivers and visits",
    summary: "Plan the visits, then see who showed up, when and where.",
    items: [
      ["Caregivers and care recipients", "Profiles linked to visits, hours and invoices."],
      ["Visit scheduling", "Plan visits per care recipient and spot gaps."],
      ["Missed visits and concerns", "Flagged as they happen, not at month end."],
      ["Clock in with location", "Caregivers clock in and out from their phone."],
      ["Shift forms", "Your end-of-visit form, filled in before clock-out."],
    ],
    preview: {
      title: "Today's visits",
      rows: [
        ["Maria R. → Mrs. Alvarez", "Clocked in 8:02", "green"],
        ["Devon K. → Mr. Chen", "Starts 11:00", "blue"],
        ["Aisha B. → Ms. Patel", "Missed", "red"],
        ["Shift form: Mrs. Alvarez", "Due at clock-out", "gold"],
      ],
    },
  },
  {
    id: "time",
    title: "Time and activity",
    summary: "Hours that add up without chasing anyone for a timesheet.",
    items: [
      ["Time clock and timesheets", "Hours totaled per person and per week."],
      ["Task timers", "Track time against the task it was spent on."],
      ["Desktop app", "Windows and Mac. Records activity and screenshots while on the clock."],
      ["Retention limits", "Pick how long activity data is kept. Older data is cleared."],
    ],
    preview: {
      title: "Team hours · this week",
      rows: [
        ["Jamie Lee", "38.5 h", "green"],
        ["Alex Kim", "41.0 h", "green"],
        ["Maria Ruiz", "On the clock", "blue"],
        ["Sam Ortiz", "Timesheet open", "gold"],
      ],
    },
  },
  {
    id: "billing",
    title: "Billing and payroll",
    summary: "Invoice clients and care recipients, take payment, pay your team.",
    items: [
      ["Invoices", "Line items, invoice profiles, PDFs and receipts."],
      ["Card payments", "Clients pay online through Stripe and the invoice marks itself paid."],
      ["Care recipient invoices", "Bill for visits directly."],
      ["Payroll", "Attachments, locked pay runs and payouts through Wise."],
    ],
    preview: {
      title: "Invoices",
      rows: [
        ["#1042 · Sunrise Home Care", "Paid online", "green"],
        ["#1043 · Oak Grove CILA", "Sent", "blue"],
        ["#1039 · Harbor Health", "Overdue", "red"],
        ["Payroll · Dec 16–31", "Locked", "gray"],
      ],
    },
  },
  {
    id: "forms",
    title: "Forms and documents",
    summary: "Collect information once and reuse it everywhere it's needed.",
    items: [
      ["Form builder", "Intake forms and questionnaires, with questions that show only when they apply."],
      ["Submissions inbox", "Every response in one place, and a client record in one click."],
      ["Word templates", "Letters and documents filled in from your records."],
      ["DocuSign", "Send for signature and track it from the client."],
      ["Files", "Folders and trash, and every upload virus-scanned."],
    ],
    preview: {
      title: "Intake inbox",
      rows: [
        ["New client intake: J. Moreno", "2 min ago", "gold"],
        ["Caregiver application: T. Nguyen", "Reviewed", "green"],
        ["Service agreement", "Out for signature", "blue"],
        ["Care plan.docx", "Scanned · clean", "gray"],
      ],
    },
  },
  {
    id: "tasks",
    title: "Tasks and end-of-day reports",
    summary: "Everyone knows what to do today. Managers know what got done.",
    items: [
      ["Projects and tasks", "Assignees, due dates, comments and a full history."],
      ["Today page", "Each person's work and anything urgent, first thing."],
      ["End-of-day reports", "One box, pre-filled from the day's task updates."],
      ["Team view", "Every EOD, per-person summaries and repeat items with no progress."],
      ["Calendar", "Case dates and your own events together."],
    ],
    preview: {
      title: "Today",
      rows: [
        ["Call Riverbend about intake", "Urgent", "red"],
        ["Upload fire inspection", "Due today", "gold"],
        ["Draft March newsletter", "2 of 4 steps", "blue"],
        ["EOD report", "Ready to send", "green"],
      ],
    },
  },
  {
    id: "reports",
    title: "Reports and notifications",
    summary: "The numbers you need, and reminders before things slip.",
    items: [
      ["Reports", "Clients, cases and team, with filters and export."],
      ["Notifications", "In the app, by email or by text, with urgent ones set apart."],
      ["Digests and follow-ups", "Due dates and loose ends, sent to the right person."],
    ],
    preview: {
      title: "Notifications",
      rows: [
        ["Invoice #1042 was paid", "Just now", "green"],
        ["3 tasks due tomorrow", "Digest", "gold"],
        ["Weekly report sent to 12 clients", "Monday", "blue"],
        ["Visit missed: Ms. Patel", "Text sent", "red"],
      ],
    },
  },
];

export function FeatureIndex() {
  const [active, setActive] = useState(GROUPS[0].id);
  return (
    <div className="grid gap-10 md:grid-cols-[minmax(0,5fr)_minmax(0,7fr)] md:gap-16">
      <div role="tablist" aria-label="Features" aria-orientation="vertical" className="-mx-4 flex gap-6 overflow-x-auto px-4 md:mx-0 md:gap-1 md:flex-col md:overflow-visible md:px-0">
        {GROUPS.map((g) => {
          const on = g.id === active;
          return (
            <button
              key={g.id}
              id={`tab-${g.id}`}
              type="button"
              role="tab"
              aria-selected={on}
              aria-controls={`panel-${g.id}`}
              onClick={() => setActive(g.id)}
              className={cn(
                "group shrink-0 border-b-2 py-2 text-left transition-colors md:border-b-0 md:border-l-2 md:py-3 md:pl-5",
                on ? "border-marigold" : "border-transparent hover:border-border"
              )}
            >
              <span
                className={cn(
                  "block font-heading text-base font-semibold tracking-tight whitespace-nowrap md:text-2xl md:whitespace-normal",
                  on ? "text-foreground" : "text-muted-foreground group-hover:text-foreground"
                )}
              >
                {g.title}
              </span>
              <span className={cn("mt-1 hidden text-muted-foreground", on && "md:block")}>{g.summary}</span>
            </button>
          );
        })}
      </div>

      {GROUPS.map((g) => (
        <div key={g.id} id={`panel-${g.id}`} role="tabpanel" aria-labelledby={`tab-${g.id}`} hidden={g.id !== active}>
          <p className="text-muted-foreground md:hidden">{g.summary}</p>
          <Preview {...g.preview} />
          <dl className="mt-10 grid gap-x-10 gap-y-6 sm:grid-cols-2">
            {g.items.map(([term, def]) => (
              <div key={term}>
                <dt className="font-medium">{term}</dt>
                <dd className="mt-1 text-sm text-muted-foreground">{def}</dd>
              </div>
            ))}
          </dl>
        </div>
      ))}
    </div>
  );
}

function Preview({ title, rows }: Group["preview"]) {
  return (
    <div aria-hidden className="mt-6 overflow-hidden rounded-xl border bg-card text-[13px] shadow-[0_1px_2px_rgba(15,45,92,0.06),0_24px_48px_-24px_rgba(15,45,92,0.25)] md:mt-0">
      <div className="flex items-center gap-1.5 border-b bg-muted/50 px-4 py-2.5">
        <span className="size-2.5 rounded-full bg-foreground/15" />
        <span className="size-2.5 rounded-full bg-foreground/15" />
        <span className="size-2.5 rounded-full bg-foreground/15" />
        <span className="ml-3 font-heading text-xs font-semibold">{title}</span>
      </div>
      <ul className="divide-y">
        {rows.map(([label, meta, tone]) => (
          <li key={label} className="flex items-center justify-between gap-3 px-4 py-3">
            <span className="truncate">{label}</span>
            <span className={cn("shrink-0 rounded px-1.5 py-0.5 text-[11px] font-medium", TONE[tone])}>{meta}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}
