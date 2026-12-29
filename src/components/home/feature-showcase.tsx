import Link from "next/link";
import {
  ArrowRight,
  BarChart3,
  Bell,
  CalendarClock,
  CalendarDays,
  Camera,
  CheckCircle2,
  ClipboardCheck,
  Clock,
  CreditCard,
  FileSignature,
  FileText,
  FolderOpen,
  Gauge,
  HeartHandshake,
  History,
  Inbox,
  Link2,
  ListChecks,
  ListTodo,
  Mail,
  MapPin,
  MessageSquare,
  Palette,
  PhoneCall,
  Plug,
  Printer,
  Receipt,
  Repeat,
  ScrollText,
  Search,
  Send,
  Settings2,
  ShieldCheck,
  Star,
  Sun,
  TimerReset,
  TriangleAlert,
  Upload,
  Users,
  Wallet,
  Workflow,
  type LucideIcon,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { Reveal } from "@/components/home/reveal";
import { PLANS, TRIAL_DAYS } from "@/lib/pricing";

// The home page's feature section (src/app/home): every feature group from
// FEATURES.txt, each with an intro, its features explained one by one, and a
// small made-up preview card. Only claim what the app does today; the
// "planned, not built yet" list stays off the page.

type Tone = "blue" | "gold" | "green" | "red" | "gray";

type FeatureGroup = {
  id: string;
  icon: LucideIcon;
  eyebrow: string;
  title: string;
  intro: string;
  items: { icon: LucideIcon; title: string; body: string }[];
  preview: { title: string; rows: { label: string; meta: string; tone: Tone }[] };
};

const GROUPS: FeatureGroup[] = [
  {
    id: "crm",
    icon: Users,
    eyebrow: "Clients, leads and pipeline",
    title: "Every client, every case, every conversation",
    intro:
      "Stop digging through inboxes and spreadsheets to find out where a client stands. Each client has one record with their people, their cases, their services and everything anyone said to them, and the pipeline shows you what's moving and what's stuck.",
    items: [
      { icon: Users, title: "Complete client records", body: "Contacts, owners, client groups, statuses and filters, with every case and service for that client on one page." },
      { icon: Workflow, title: "Pipelines with stages", body: "Track each application or case through stages you set up, by case type and license type, and see every stage change." },
      { icon: TriangleAlert, title: "Alerts for stuck cases", body: "Aging alerts flag a case that has sat in one stage too long, so nothing quietly stalls." },
      { icon: CalendarClock, title: "Leads from Calendly", body: "A booking on your Calendly page becomes a lead automatically, with meeting reminders and assignment to the right person." },
      { icon: PhoneCall, title: "Correspondence log", body: "Calls, emails and notes in one timeline. Drop in saved emails (.eml or .msg) and they're filed with the client." },
      { icon: Link2, title: "Share links for clients", body: "Send a client a read-only link to their case's progress. They can check in without an account." },
      { icon: Star, title: "Favorites and recents", body: "Pin the cases you work on every day and jump back to the ones you just had open." },
      { icon: Search, title: "Search everything", body: "One search box across clients, cases and the rest of the app." },
    ],
    preview: {
      title: "Pipeline · this week",
      rows: [
        { label: "Sunrise Home Care: IDOA license", meta: "Application sent", tone: "blue" },
        { label: "Oak Grove CILA: Step II", meta: "Stuck 12 days", tone: "red" },
        { label: "New lead: Riverbend Care", meta: "Call booked", tone: "gold" },
        { label: "Harbor Health: renewal", meta: "Approved", tone: "green" },
      ],
    },
  },
  {
    id: "licensing",
    icon: ScrollText,
    eyebrow: "Licensing and compliance",
    title: "Turn licensing paperwork into a checklist anyone can follow",
    intro:
      "Getting a business licensed takes dozens of steps and documents. Build the steps once as a service checklist, drop it into each client's workspace, and everyone can see what's done, what's missing and who did it.",
    items: [
      { icon: ListChecks, title: "Service checklists", body: "Reusable checklists that become projects in a client's workspace, step by step, with your own starter templates." },
      { icon: Upload, title: "Tasks that need a file", body: "Mark a step as needing a document. It isn't done until the file is uploaded." },
      { icon: FolderOpen, title: "Premade folders", body: "Each checklist comes with its folders, and tasks are linked to them, so every upload lands in the right place." },
      { icon: CheckCircle2, title: "Named completion notices", body: "When a step is finished, the notice says who did it and when, for a clean record of the work." },
      { icon: Gauge, title: "Progress across all clients", body: "One view of how far along every client you're getting licensed is, so you know who needs attention." },
      { icon: MessageSquare, title: "Visible to the client", body: "Clients follow their own checklist and progress in their workspace, without calling you to ask." },
    ],
    preview: {
      title: "CILA Step II checklist",
      rows: [
        { label: "Policies and procedures manual", meta: "Done · Jamie", tone: "green" },
        { label: "Floor plan and fire inspection", meta: "File needed", tone: "gold" },
        { label: "Staff background checks", meta: "In progress", tone: "blue" },
        { label: "Submit application packet", meta: "Not started", tone: "gray" },
      ],
    },
  },
  {
    id: "care",
    icon: HeartHandshake,
    eyebrow: "Caregivers and visits",
    title: "Schedule the care, then know it actually happened",
    intro:
      "Keep caregivers and the people they care for in one place, plan every visit, and see who showed up, when and where. Missed visits and concerns surface right away, not at the end of the month.",
    items: [
      { icon: HeartHandshake, title: "Caregivers and care recipients", body: "Profiles for your caregivers and the people they care for, connected to visits, hours and invoices." },
      { icon: CalendarDays, title: "Visit scheduling", body: "Plan visits for each care recipient and see the schedule at a glance." },
      { icon: TriangleAlert, title: "Missed visits and concerns", body: "Missed visits are flagged, and caregivers can report a concern so a manager sees it fast." },
      { icon: MapPin, title: "Clock in with location", body: "Caregivers clock in and out of each visit from their phone, and the location is captured." },
      { icon: ClipboardCheck, title: "Shift forms", body: "Caregivers fill in your end-of-visit form in the app before they can clock out." },
      { icon: Mail, title: "Care in the weekly summary", body: "The weekly summary includes a care line, so families and managers see the week's visits." },
    ],
    preview: {
      title: "Today's visits",
      rows: [
        { label: "Maria R. → Mrs. Alvarez", meta: "Clocked in 8:02", tone: "green" },
        { label: "Devon K. → Mr. Chen", meta: "Starts 11:00", tone: "blue" },
        { label: "Aisha B. → Ms. Patel", meta: "Missed", tone: "red" },
        { label: "Shift form: Mrs. Alvarez", meta: "Due at clock-out", tone: "gold" },
      ],
    },
  },
  {
    id: "time",
    icon: Clock,
    eyebrow: "Time and activity",
    title: "Hours you can trust, without chasing timesheets",
    intro:
      "Your team clocks in, the hours add up on their own, and for remote staff the desktop app shows the work behind the hours. You set the rules and how long the data is kept.",
    items: [
      { icon: Clock, title: "Time clock", body: "Clock in and out from anywhere, with timesheets and hours totaled for each person." },
      { icon: TimerReset, title: "Task timers", body: "Start a timer right on a task to see how long the work really takes." },
      { icon: Camera, title: "Desktop activity app", body: "A Windows and Mac app records activity and screenshots while someone is on the clock." },
      { icon: Gauge, title: "Activity rules and scores", body: "Set what counts as productive, and see a score and a page for each person." },
      { icon: ShieldCheck, title: "Retention limits", body: "Choose how long activity data and screenshots are kept. Older data is cleared automatically." },
    ],
    preview: {
      title: "Team hours · this week",
      rows: [
        { label: "Jamie Lee", meta: "38.5 h · 92%", tone: "green" },
        { label: "Alex Kim", meta: "41.0 h · 88%", tone: "green" },
        { label: "Maria Ruiz", meta: "On the clock", tone: "blue" },
        { label: "Sam Ortiz", meta: "Timesheet open", tone: "gold" },
      ],
    },
  },
  {
    id: "billing",
    icon: Receipt,
    eyebrow: "Billing and payroll",
    title: "Get paid faster, and pay your people on time",
    intro:
      "Send professional invoices, let clients pay online, and run payroll from the same hours and records you already have. No retyping between your scheduling tool, your invoicing app and your bank.",
    items: [
      { icon: Receipt, title: "Invoices and PDFs", body: "Invoices with line items and your own invoice profiles, sent as polished PDFs with receipts." },
      { icon: CreditCard, title: "Online payments", body: "Clients pay by card online through Stripe, and the invoice marks itself paid." },
      { icon: HeartHandshake, title: "Care recipient invoices", body: "Bill care recipients for their visits directly." },
      { icon: Wallet, title: "Payroll with payouts", body: "Run payroll with attachments, lock a pay run when it's final, and send payouts through Wise." },
    ],
    preview: {
      title: "Invoices",
      rows: [
        { label: "#1042 · Sunrise Home Care", meta: "Paid online", tone: "green" },
        { label: "#1043 · Oak Grove CILA", meta: "Sent", tone: "blue" },
        { label: "#1039 · Harbor Health", meta: "Overdue", tone: "red" },
        { label: "Payroll · Dec 16–31", meta: "Locked", tone: "gray" },
      ],
    },
  },
  {
    id: "forms",
    icon: FileText,
    eyebrow: "Forms and documents",
    title: "Stop retyping the same information into five places",
    intro:
      "Build your own forms, put them on your website, and have every answer land in an inbox your team works from. Generate documents from your records and send them for signature without leaving the app.",
    items: [
      { icon: FileText, title: "Form builder", body: "Build intake forms, applications and questionnaires, with questions that show only when they apply." },
      { icon: Inbox, title: "Submissions inbox", body: "Every response lands in one inbox, with alerts by bell, email or text, and turns into a client in a click." },
      { icon: Printer, title: "Public links and print view", body: "Share a form by link or put it on your website, and print any submission cleanly." },
      { icon: FileSignature, title: "Word templates", body: "Fill in letters and documents from your records with Word mail-merge templates." },
      { icon: Send, title: "DocuSign", body: "Send documents for signature and track them from the client's record." },
      { icon: ShieldCheck, title: "Files, scanned", body: "Folders and trash for every file, and every upload is virus-scanned before it's stored." },
    ],
    preview: {
      title: "Intake inbox",
      rows: [
        { label: "New client intake: J. Moreno", meta: "2 min ago", tone: "gold" },
        { label: "Caregiver application: T. Nguyen", meta: "Reviewed", tone: "green" },
        { label: "Service agreement", meta: "Out for signature", tone: "blue" },
        { label: "Care plan.docx", meta: "Scanned · clean", tone: "gray" },
      ],
    },
  },
  {
    id: "tasks",
    icon: ListTodo,
    eyebrow: "Tasks, projects and EODs",
    title: "Everyone knows what to do today. You know what got done.",
    intro:
      "Projects and tasks keep the work moving, the Today page keeps everyone focused, and one-box end-of-day reports tell you what happened without a single status meeting.",
    items: [
      { icon: ListTodo, title: "Projects and tasks", body: "Statuses, assignees, due dates, updates, comments and a full activity history on every task." },
      { icon: Sun, title: "Today page", body: "Each person's work for today and anything urgent, in one place when they sign in." },
      { icon: ClipboardCheck, title: "One-box EOD reports", body: "End-of-day reports in a single box, pre-filled from the day's task updates, with reminders to send them." },
      { icon: Users, title: "Team EOD view", body: "Managers see the whole team's EODs, per-person summaries and team updates." },
      { icon: CalendarDays, title: "Calendar", body: "Your CRM dates and your own events on one calendar, with filters to show just what you need." },
      { icon: Repeat, title: "Client workspaces", body: "Run projects inside each client's own workspace and switch between them in one click." },
    ],
    preview: {
      title: "Today",
      rows: [
        { label: "Call Riverbend about intake", meta: "Urgent", tone: "red" },
        { label: "Upload fire inspection", meta: "Due today", tone: "gold" },
        { label: "Draft March newsletter", meta: "2 of 4 steps", tone: "blue" },
        { label: "EOD report", meta: "Ready to send", tone: "green" },
      ],
    },
  },
  {
    id: "reports",
    icon: BarChart3,
    eyebrow: "Reports and notifications",
    title: "The numbers and the nudges, without asking for them",
    intro:
      "Reports answer the questions you'd otherwise build a spreadsheet for, and notifications make sure the right person hears about the right thing, at the right time, in the right way.",
    items: [
      { icon: BarChart3, title: "Reports and exports", body: "Reports on your clients, cases and team, with filters, and an export when you need the raw numbers." },
      { icon: Mail, title: "Weekly client report", body: "A PDF report for each client, emailed automatically every Monday." },
      { icon: Bell, title: "Notifications that fit", body: "In-app, email and text notifications, with levels so the urgent things stand out." },
      { icon: Repeat, title: "Follow-ups and digests", body: "Automatic follow-ups and due-date digests so deadlines don't sneak up on anyone." },
    ],
    preview: {
      title: "Notifications",
      rows: [
        { label: "Invoice #1042 was paid", meta: "Just now", tone: "green" },
        { label: "3 tasks due tomorrow", meta: "Digest", tone: "gold" },
        { label: "Weekly report sent to 12 clients", meta: "Monday", tone: "blue" },
        { label: "Visit missed: Ms. Patel", meta: "Text sent", tone: "red" },
      ],
    },
  },
  {
    id: "admin",
    icon: Settings2,
    eyebrow: "Your workspace, your way",
    title: "Set it up around how your agency already works",
    intro:
      "Your own address, your own branding, your own lists and stages. Connect the tools you already use, decide who can see what, and let us handle the setup if you'd rather not.",
    items: [
      { icon: Palette, title: "Your branding", body: "Your workspace at its own address, with your name and branding on pages and emails." },
      { icon: Users, title: "Roles and permissions", body: "Owners, admins, managers, staff and caregivers each see exactly what they should." },
      { icon: Settings2, title: "Configurable lists", body: "Set your own case types, license types, statuses and dropdown lists." },
      { icon: Plug, title: "Integrations", body: "Connect Calendly, DocuSign, Stripe and Twilio from settings, no developer needed." },
      { icon: History, title: "Audit log", body: "Every change is recorded with who made it and when." },
      { icon: ShieldCheck, title: "Secure sign-in", body: "Two-factor login, login throttling, device tracking and password reset." },
    ],
    preview: {
      title: "Settings",
      rows: [
        { label: "Calendly", meta: "Connected", tone: "green" },
        { label: "Stripe payments", meta: "Connected", tone: "green" },
        { label: "Two-factor login", meta: "Required", tone: "blue" },
        { label: "DocuSign", meta: "Set up", tone: "gold" },
      ],
    },
  },
];

const TONE: Record<Tone, string> = {
  blue: "bg-primary/10 text-primary",
  gold: "bg-marigold-tint text-marigold-ink",
  green: "bg-emerald-500/10 text-emerald-700 dark:text-emerald-400",
  red: "bg-red-500/10 text-red-700 dark:text-red-400",
  gray: "bg-muted text-muted-foreground",
};

const DOT: Record<Tone, string> = {
  blue: "bg-primary",
  gold: "bg-marigold",
  green: "bg-emerald-500",
  red: "bg-red-500",
  gray: "bg-muted-foreground/50",
};

function PreviewCard({ group }: { group: FeatureGroup }) {
  const Icon = group.icon;
  return (
    <div className="relative">
      <div aria-hidden className="absolute -inset-4 -z-10 rounded-[2rem] bg-gradient-to-br from-primary/25 via-marigold/20 to-transparent opacity-70 blur-2xl" />
      <div className="overflow-hidden rounded-2xl border bg-card shadow-xl shadow-black/5">
        <div className="flex items-center gap-2 border-b bg-muted/50 px-4 py-2.5">
          <span className="size-2.5 rounded-full bg-red-400" aria-hidden />
          <span className="size-2.5 rounded-full bg-marigold" aria-hidden />
          <span className="size-2.5 rounded-full bg-emerald-400" aria-hidden />
          <span className="ml-2 flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
            <Icon className="size-3.5" aria-hidden />
            {group.preview.title}
          </span>
        </div>
        <ul className="divide-y">
          {group.preview.rows.map((r) => (
            <li key={r.label} className="flex items-center justify-between gap-3 px-4 py-3 text-sm">
              <span className="flex min-w-0 items-center gap-2.5">
                <span className={cn("size-2 shrink-0 rounded-full", DOT[r.tone])} aria-hidden />
                <span className="truncate">{r.label}</span>
              </span>
              <span className={cn("shrink-0 rounded-full px-2 py-0.5 text-xs font-medium", TONE[r.tone])}>{r.meta}</span>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}

export function FeatureShowcase({ getStartedHref }: { getStartedHref: string }) {
  return (
    <section id="features" className="relative scroll-mt-20 overflow-hidden">
      <div aria-hidden className="pointer-events-none absolute left-1/2 top-0 -z-10 h-[40rem] w-[60rem] -translate-x-1/2 rounded-full bg-[radial-gradient(closest-side,color-mix(in_oklab,var(--primary)_14%,transparent),transparent)]" />
      <div className="mx-auto max-w-6xl px-4 pt-24 sm:px-6">
        <Reveal className="mx-auto max-w-3xl text-center">
          <p className="text-sm font-semibold uppercase tracking-widest text-primary">Features</p>
          <h2 className="mt-3 font-heading text-4xl font-semibold tracking-tight sm:text-5xl">
            Everything your agency runs on,{" "}
            <span className="bg-gradient-to-r from-primary via-sky-500 to-marigold bg-clip-text text-transparent">connected.</span>
          </h2>
          <p className="mt-4 text-lg text-muted-foreground">
            From the first call with a lead to the invoice and the paycheck, every step lives in the same place, so information you enter once
            shows up everywhere it&apos;s needed.
          </p>
        </Reveal>

        {/* Jump links */}
        <Reveal delay={100}>
          <nav aria-label="Feature groups" className="mt-10 flex flex-wrap justify-center gap-2">
            {GROUPS.map(({ id, icon: Icon, eyebrow }) => (
              <a
                key={id}
                href={`#feature-${id}`}
                className="group inline-flex items-center gap-2 rounded-full border bg-card px-3.5 py-1.5 text-sm font-medium shadow-sm transition-all hover:-translate-y-0.5 hover:border-primary/50 hover:text-primary hover:shadow-md"
              >
                <Icon className="size-4 text-primary transition-transform group-hover:scale-110" aria-hidden />
                {eyebrow}
              </a>
            ))}
          </nav>
        </Reveal>
      </div>

      <div className="mx-auto max-w-6xl space-y-28 px-4 py-24 sm:px-6">
        {GROUPS.map((g, i) => {
          const Icon = g.icon;
          const flip = i % 2 === 1;
          return (
            <article key={g.id} id={`feature-${g.id}`} className="scroll-mt-24">
              <div className={cn("grid items-center gap-10 lg:grid-cols-2 lg:gap-16", flip && "lg:[&>*:first-child]:order-2")}>
                <Reveal>
                  <div className="flex items-center gap-3">
                    <span className="flex size-11 items-center justify-center rounded-xl bg-gradient-to-br from-primary to-sky-500 text-white shadow-lg shadow-primary/30">
                      <Icon className="size-5" aria-hidden />
                    </span>
                    <span className="font-mono text-xs text-muted-foreground">{String(i + 1).padStart(2, "0")}</span>
                    <p className="text-sm font-semibold uppercase tracking-wider text-primary">{g.eyebrow}</p>
                  </div>
                  <h3 className="mt-5 font-heading text-3xl font-semibold leading-tight tracking-tight sm:text-4xl">{g.title}</h3>
                  <p className="mt-4 text-lg leading-relaxed text-muted-foreground">{g.intro}</p>
                </Reveal>
                <Reveal delay={150}>
                  <PreviewCard group={g} />
                </Reveal>
              </div>

              <div className="mt-10 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                {g.items.map(({ icon: ItemIcon, title, body }, j) => (
                  <Reveal key={title} delay={(j % 3) * 80}>
                    <div className="group h-full rounded-2xl border bg-card/80 p-5 backdrop-blur transition-all duration-300 hover:-translate-y-1 hover:border-primary/40 hover:shadow-lg hover:shadow-primary/10">
                      <span className="flex size-9 items-center justify-center rounded-lg bg-primary/10 text-primary transition-colors group-hover:bg-primary group-hover:text-primary-foreground">
                        <ItemIcon className="size-4" aria-hidden />
                      </span>
                      <h4 className="mt-3 font-heading font-semibold">{title}</h4>
                      <p className="mt-1 text-sm leading-relaxed text-muted-foreground">{body}</p>
                    </div>
                  </Reveal>
                ))}
              </div>
            </article>
          );
        })}

        <Reveal>
          <div className="relative overflow-hidden rounded-3xl bg-brand-deep px-6 py-12 text-center text-white sm:px-12">
            <div aria-hidden className="absolute -right-20 -top-20 size-72 rounded-full bg-marigold/30 blur-3xl" />
            <div aria-hidden className="absolute -bottom-24 -left-16 size-72 rounded-full bg-sky-400/30 blur-3xl" />
            <p className="relative font-heading text-2xl font-semibold sm:text-3xl">All of this in one workspace, from ${PLANS[0].monthly} a month.</p>
            <p className="relative mt-2 text-white/75">Try it free for {TRIAL_DAYS} days. We&apos;ll help you set it up.</p>
            <Link
              href={getStartedHref}
              className="relative mt-6 inline-flex items-center gap-2 rounded-lg bg-marigold px-5 py-2.5 font-medium text-on-marigold shadow-lg shadow-marigold/30 transition-transform hover:scale-105"
            >
              Start your free trial
              <ArrowRight className="size-4" aria-hidden />
            </Link>
          </div>
        </Reveal>
      </div>
    </section>
  );
}
