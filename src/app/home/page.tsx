import type { Metadata } from "next";
import Link from "next/link";
import {
  ArrowRight,
  BarChart3,
  Bell,
  CalendarClock,
  Check,
  ClipboardCheck,
  Clock,
  FileSignature,
  FileText,
  FolderLock,
  HeartHandshake,
  KeyRound,
  LayoutDashboard,
  ListChecks,
  MessageSquare,
  Receipt,
  ScrollText,
  ShieldCheck,
  Sparkles,
  Users,
  Workflow,
} from "lucide-react";
import { buttonVariants } from "@/components/ui/button";
import { PRODUCT_NAME } from "@/lib/branding";
import { PLANS, TRIAL_DAYS } from "@/lib/pricing";
import { WorkspaceDemo } from "@/components/home/workspace-demo";
import { LandingIntakeForm } from "@/components/home/landing-intake-form";
import { SiteFooter, SiteHeader, getStartedHref } from "@/components/home/site-chrome";

// The product's public home page, shown at "/" on the bare root domain (the
// proxy in src/auth.ts rewrites "/" to here when the host isn't a workspace).
// It sells the whole platform to care agencies, group homes and licensing
// firms (feature list: FEATURES.txt; prices: src/lib/pricing.ts), and its
// "Get started" form at #get-started lands in the managing workspace's intake
// inbox (src/lib/landing-intake-fields.ts). /pricing links here with ?plan=.

export const metadata: Metadata = {
  title: `${PRODUCT_NAME}: software to run your home care agency`,
  description:
    "Clients, licensing, caregivers, scheduling, time clock, invoicing, payroll and client workspaces in one secure place. Start a 30-day free trial.",
};

const REPLACES = ["Spreadsheets", "A separate CRM", "Scheduling apps", "Paper timesheets", "Invoicing software", "Form builders", "Shared drives"];

const MODULES = [
  { icon: Users, label: "Clients & leads" },
  { icon: ScrollText, label: "Licensing" },
  { icon: HeartHandshake, label: "Caregivers" },
  { icon: CalendarClock, label: "Scheduling" },
  { icon: Clock, label: "Time clock" },
  { icon: Receipt, label: "Invoices" },
  { icon: FileSignature, label: "Documents" },
  { icon: LayoutDashboard, label: "Workspaces" },
  { icon: BarChart3, label: "Reports" },
];

// Every feature group from FEATURES.txt, written for the buyer.
const FEATURE_GROUPS = [
  {
    icon: Users,
    title: "Clients, leads and pipeline",
    body: "Know every client, every case and every conversation.",
    points: [
      "Client records with contacts, owners, groups and statuses",
      "Cases with pipeline stages and alerts when one gets stuck",
      "Leads that arrive straight from Calendly bookings, with reminders",
      "A log of every call, email and note, including uploaded emails",
      "Read-only share links so a client can check progress without an account",
    ],
  },
  {
    icon: ScrollText,
    title: "Licensing and compliance",
    body: "Turn the licensing paperwork into a checklist anyone can follow.",
    points: [
      "Service checklists copied into each client's workspace",
      "Tasks that need a file, with the right folder already picked",
      "Completion notices that name who did what, and when",
      "Progress across every client you're getting licensed",
    ],
  },
  {
    icon: HeartHandshake,
    title: "Caregivers and visits",
    body: "Schedule the care, then know it actually happened.",
    points: [
      "Caregivers and care recipients in one place",
      "Visit scheduling, with missed visits and concerns flagged",
      "Caregiver clock in and out, with location captured",
      "Shift forms filled in at the end of each visit",
    ],
  },
  {
    icon: Clock,
    title: "Time and activity",
    body: "Hours you can trust, without chasing timesheets.",
    points: [
      "Time clock, timesheets and hours for the whole team",
      "Desktop app for Windows and Mac with activity and screenshots",
      "Activity rules, scores and per-person pages",
      "Data retention limits you set",
    ],
  },
  {
    icon: Receipt,
    title: "Billing and payroll",
    body: "Get paid faster and pay your people on time.",
    points: [
      "Invoices with line items, PDFs, profiles and receipts",
      "Online card payments through Stripe",
      "Care recipient invoices",
      "Payroll with attachments, locking and payouts",
    ],
  },
  {
    icon: FileText,
    title: "Forms and documents",
    body: "Stop retyping the same information into five places.",
    points: [
      "Form builder with conditional questions and a submissions inbox",
      "Public intake forms you can put on your website",
      "Word templates filled in from your records",
      "DocuSign sending and tracking",
      "Files and folders, with every upload virus-scanned",
    ],
  },
  {
    icon: ListChecks,
    title: "Tasks, projects and EODs",
    body: "Everyone knows what to do today, and you know what got done.",
    points: [
      "Projects and tasks with updates, comments and history",
      "A Today page with what's urgent",
      "One-box end-of-day reports, pulled from the day's task updates",
      "A calendar with your CRM dates and your own events",
    ],
  },
  {
    icon: BarChart3,
    title: "Reports and notifications",
    body: "The numbers and the nudges, without asking for them.",
    points: [
      "Reports with filters and export",
      "Weekly client report PDF, emailed every Monday",
      "In-app, email and text notifications with follow-ups",
      "Due-date digests so nothing slips",
    ],
  },
];

const WORKSPACE_POINTS = [
  { icon: LayoutDashboard, text: "Every client gets their own workspace, linked to their record" },
  { icon: MessageSquare, text: "Clients send requests and ask questions right on the task" },
  { icon: Sparkles, text: "A weekly summary, written for them, emailed every Monday" },
  { icon: Workflow, text: "Your team switches between client workspaces in one click" },
];

const SECURITY = [
  { icon: KeyRound, title: "Two-factor sign-in", body: "Plus login throttling, device tracking and secure password reset." },
  { icon: ScrollText, title: "A full audit log", body: "Every change is recorded: who, what and when." },
  { icon: FolderLock, title: "Walled-off data", body: "Each workspace's data is kept apart at the database level." },
  { icon: ShieldCheck, title: "Virus-scanned uploads", body: "Every file anyone uploads is scanned before it's stored." },
  { icon: ClipboardCheck, title: "BAA available", body: "A business associate agreement and a published list of subprocessors." },
  { icon: Users, title: "Roles and permissions", body: "Owners, admins, managers, staff and caregivers each see what they should." },
];

const STEPS = [
  { title: "Tell us about your business", body: "Send the short form below. We'll set up your workspace and get in touch within one business day." },
  { title: "Bring your data over", body: "Import your clients and caregivers from spreadsheets or your old system, or let us do it for you." },
  { title: "Run your agency from one place", body: `Invite your team and get going. Starter and Growth come with ${TRIAL_DAYS} days free.` },
];

export default async function HomePage({ searchParams }: { searchParams: Promise<{ plan?: string | string[] }> }) {
  const { plan } = await searchParams;
  const pickedPlan = typeof plan === "string" ? plan : null;
  return (
    <div className="min-h-screen scroll-smooth bg-background text-foreground">
      <SiteHeader />

      <main>
        {/* Hero */}
        <section className="relative overflow-hidden">
          <div aria-hidden className="pointer-events-none absolute inset-x-0 -top-40 -z-10 h-[32rem] bg-[radial-gradient(ellipse_at_top,var(--marigold-tint),transparent_65%)]" />
          <div className="mx-auto grid max-w-6xl items-center gap-12 px-4 pb-16 pt-12 sm:px-6 md:grid-cols-[1.1fr_1fr] md:pt-20">
            <div className="space-y-6">
              <p className="inline-flex items-center gap-2 rounded-full bg-marigold-tint px-3 py-1 text-xs font-medium text-marigold-ink">
                <span className="size-1.5 rounded-full bg-marigold" aria-hidden />
                Built for home care agencies, group homes and licensing firms
              </p>
              <h1 className="font-heading text-4xl font-semibold leading-[1.1] tracking-tight sm:text-5xl lg:text-6xl">
                Run your whole care agency from one place.
              </h1>
              <p className="max-w-xl text-lg text-muted-foreground">
                {PRODUCT_NAME} brings your clients, licensing, caregivers, schedules, time clock, invoices and payroll together, so your team stops
                juggling tools and starts getting ahead.
              </p>
              <div className="flex flex-wrap gap-3">
                <Link href={getStartedHref()} className={buttonVariants({ size: "lg", className: "px-4" })}>
                  Start your free trial
                  <ArrowRight data-icon="inline-end" aria-hidden />
                </Link>
                <Link href="/pricing" className={buttonVariants({ size: "lg", variant: "outline", className: "px-4" })}>
                  See pricing
                </Link>
              </div>
              <ul className="flex flex-wrap gap-x-5 gap-y-2 text-sm text-muted-foreground">
                {[`${TRIAL_DAYS}-day free trial`, "No setup fee during the trial", "BAA available"].map((t) => (
                  <li key={t} className="flex items-center gap-1.5">
                    <Check className="size-4 text-primary" aria-hidden />
                    {t}
                  </li>
                ))}
              </ul>
            </div>

            <div className="rounded-2xl border bg-card p-5 shadow-lg shadow-black/5 sm:p-6">
              <div className="flex items-center justify-between">
                <p className="font-heading text-sm font-semibold">Everything in one workspace</p>
                <span className="inline-flex items-center gap-1 rounded-full bg-primary/10 px-2 py-0.5 text-xs font-medium text-primary">
                  <Bell className="size-3" aria-hidden /> Live
                </span>
              </div>
              <div className="mt-5 grid grid-cols-3 gap-3">
                {MODULES.map(({ icon: Icon, label }) => (
                  <div key={label} className="flex flex-col items-center gap-2 rounded-xl border bg-background px-2 py-4 text-center">
                    <span className="flex size-10 items-center justify-center rounded-lg bg-primary/10 text-primary">
                      <Icon className="size-5" aria-hidden />
                    </span>
                    <span className="text-xs font-medium">{label}</span>
                  </div>
                ))}
              </div>
              <div className="mt-4 space-y-2 rounded-xl bg-muted/60 p-3 text-xs">
                {[
                  ["Maria R. clocked in at Oak St. visit", "8:02 AM"],
                  ["New lead booked a call through Calendly", "8:15 AM"],
                  ["Invoice #1042 paid online", "9:30 AM"],
                ].map(([text, time]) => (
                  <div key={text} className="flex items-center justify-between gap-3">
                    <span className="flex items-center gap-2">
                      <span className="size-1.5 rounded-full bg-marigold" aria-hidden />
                      {text}
                    </span>
                    <span className="shrink-0 font-mono text-muted-foreground">{time}</span>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </section>

        {/* What it replaces */}
        <section className="border-y bg-card">
          <div className="mx-auto flex max-w-6xl flex-col gap-4 px-4 py-8 sm:px-6 md:flex-row md:items-center md:gap-8">
            <p className="shrink-0 text-sm font-medium">One login instead of:</p>
            <ul className="flex flex-wrap gap-2">
              {REPLACES.map((r) => (
                <li key={r} className="rounded-full border bg-background px-3 py-1 text-sm text-muted-foreground line-through decoration-muted-foreground/50">
                  {r}
                </li>
              ))}
            </ul>
          </div>
        </section>

        {/* Features */}
        <section id="features" className="scroll-mt-20">
          <div className="mx-auto max-w-6xl px-4 py-20 sm:px-6">
            <div className="max-w-2xl">
              <p className="text-sm font-medium text-primary">Features</p>
              <h2 className="mt-2 font-heading text-3xl font-semibold tracking-tight sm:text-4xl">Everything your agency runs on</h2>
              <p className="mt-3 text-lg text-muted-foreground">
                From the first phone call with a lead to the invoice and the paycheck, every step lives in the same place, connected.
              </p>
            </div>
            <div className="mt-12 grid gap-5 sm:grid-cols-2 lg:grid-cols-4">
              {FEATURE_GROUPS.map(({ icon: Icon, title, body, points }) => (
                <div key={title} className="flex flex-col rounded-2xl border bg-card p-6 transition-shadow hover:shadow-md">
                  <span className="flex size-10 items-center justify-center rounded-lg bg-primary/10 text-primary">
                    <Icon className="size-5" aria-hidden />
                  </span>
                  <h3 className="mt-4 font-heading text-lg font-semibold leading-snug">{title}</h3>
                  <p className="mt-1 text-sm text-muted-foreground">{body}</p>
                  <ul className="mt-4 space-y-2 text-sm">
                    {points.map((p) => (
                      <li key={p} className="flex gap-2">
                        <Check className="mt-0.5 size-4 shrink-0 text-primary" aria-hidden />
                        <span>{p}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* Client workspaces spotlight */}
        <section id="workspaces" className="scroll-mt-20 border-y bg-card">
          <div className="mx-auto grid max-w-6xl items-center gap-12 px-4 py-20 sm:px-6 md:grid-cols-[1fr_1.1fr]">
            <div className="space-y-5">
              <p className="text-sm font-medium text-primary">Client workspaces</p>
              <h2 className="font-heading text-3xl font-semibold tracking-tight sm:text-4xl">Let your clients see the work, without the status calls</h2>
              <p className="text-lg text-muted-foreground">
                Give each business you work for its own workspace. They follow every project and task as it happens, and you spend less time
                writing updates.
              </p>
              <ul className="space-y-3">
                {WORKSPACE_POINTS.map(({ icon: Icon, text }) => (
                  <li key={text} className="flex items-start gap-3">
                    <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-marigold-tint text-marigold-ink">
                      <Icon className="size-4" aria-hidden />
                    </span>
                    <span className="pt-1">{text}</span>
                  </li>
                ))}
              </ul>
            </div>
            <WorkspaceDemo />
          </div>
        </section>

        {/* Security */}
        <section id="security" className="scroll-mt-20">
          <div className="mx-auto max-w-6xl px-4 py-20 sm:px-6">
            <div className="max-w-2xl">
              <p className="text-sm font-medium text-primary">Security</p>
              <h2 className="mt-2 font-heading text-3xl font-semibold tracking-tight sm:text-4xl">Built for health information from day one</h2>
              <p className="mt-3 text-lg text-muted-foreground">
                You handle sensitive client and caregiver records. {PRODUCT_NAME} is built to keep them safe and to show who touched what.
              </p>
            </div>
            <div className="mt-12 grid gap-x-8 gap-y-10 sm:grid-cols-2 lg:grid-cols-3">
              {SECURITY.map(({ icon: Icon, title, body }) => (
                <div key={title} className="flex gap-4">
                  <Icon className="mt-0.5 size-6 shrink-0 text-primary" aria-hidden />
                  <div>
                    <h3 className="font-heading font-semibold">{title}</h3>
                    <p className="mt-1 text-sm text-muted-foreground">{body}</p>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* Pricing teaser */}
        <section className="border-y bg-brand-deep text-white">
          <div className="mx-auto max-w-6xl px-4 py-20 sm:px-6">
            <div className="flex flex-col justify-between gap-6 md:flex-row md:items-end">
              <div className="max-w-2xl">
                <p className="text-sm font-medium text-marigold">Pricing</p>
                <h2 className="mt-2 font-heading text-3xl font-semibold tracking-tight sm:text-4xl">Simple plans that grow with you</h2>
                <p className="mt-3 text-lg text-white/75">One monthly price per workspace, not per feature. Pay annually and get two months free.</p>
              </div>
              <Link href="/pricing" className={buttonVariants({ size: "lg", className: "bg-marigold px-4 text-on-marigold hover:bg-marigold/90" })}>
                Compare plans
                <ArrowRight data-icon="inline-end" aria-hidden />
              </Link>
            </div>
            <div className="mt-10 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
              {PLANS.map((p) => (
                <Link
                  key={p.id}
                  href={`/pricing#${p.id}`}
                  className="group rounded-2xl border border-white/15 bg-white/5 p-5 transition-colors hover:border-marigold/60 hover:bg-white/10"
                >
                  <p className="flex items-center justify-between font-heading font-semibold">
                    {p.name}
                    {p.highlight && <span className="rounded-full bg-marigold px-2 py-0.5 text-[11px] font-medium text-on-marigold">Most popular</span>}
                  </p>
                  <p className="mt-3">
                    {p.startingAt && <span className="text-sm text-white/70">From </span>}
                    <span className="font-heading text-3xl font-semibold">${p.monthly}</span>
                    <span className="text-sm text-white/70"> / month</span>
                  </p>
                  <p className="mt-1 text-sm text-white/70">{p.users}</p>
                  <p className="mt-3 text-sm text-white/85">{p.audience}</p>
                </Link>
              ))}
            </div>
          </div>
        </section>

        {/* How it works */}
        <section className="mx-auto max-w-6xl px-4 py-20 sm:px-6">
          <h2 className="font-heading text-3xl font-semibold tracking-tight sm:text-4xl">Up and running in days, not months</h2>
          <ol className="mt-10 grid gap-6 md:grid-cols-3">
            {STEPS.map(({ title, body }, i) => (
              <li key={title} className="rounded-2xl border bg-card p-6">
                <span className="flex size-9 items-center justify-center rounded-full bg-primary font-mono text-sm text-primary-foreground">{i + 1}</span>
                <h3 className="mt-4 font-heading text-lg font-semibold">{title}</h3>
                <p className="mt-1 text-sm text-muted-foreground">{body}</p>
              </li>
            ))}
          </ol>
        </section>

        {/* Intake form */}
        <section id="get-started" className="scroll-mt-20 border-t bg-muted/40">
          <div className="mx-auto grid max-w-6xl gap-12 px-4 py-20 sm:px-6 md:grid-cols-[1fr_1.2fr]">
            <div className="space-y-6 self-start md:sticky md:top-24">
              <p className="text-sm font-medium text-primary">Get started</p>
              <h2 className="font-heading text-3xl font-semibold tracking-tight sm:text-4xl">See {PRODUCT_NAME} with your own agency&apos;s work</h2>
              <p className="text-lg text-muted-foreground">
                Tell us a little about your business. We&apos;ll set up your workspace, show you around and help you bring your data over.
              </p>
              <div className="space-y-4 rounded-2xl border bg-card p-6">
                <p className="font-heading font-semibold">What happens next</p>
                <ul className="space-y-3 text-sm">
                  {[
                    "We reach out within one business day",
                    "A short call to learn how your agency works today",
                    `Your workspace, ready for a ${TRIAL_DAYS}-day free trial`,
                    "Help moving your clients, caregivers and forms over",
                  ].map((t) => (
                    <li key={t} className="flex gap-2">
                      <Check className="mt-0.5 size-4 shrink-0 text-primary" aria-hidden />
                      {t}
                    </li>
                  ))}
                </ul>
              </div>
              <p className="text-sm text-muted-foreground">
                Already have a workspace?{" "}
                <Link href="/find-workspace" className="text-primary underline-offset-4 hover:underline">
                  Sign in here
                </Link>
              </p>
            </div>
            <LandingIntakeForm plan={pickedPlan} />
          </div>
        </section>
      </main>

      <SiteFooter />
    </div>
  );
}
