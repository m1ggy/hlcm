import type { Metadata } from "next";
import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { PRODUCT_NAME } from "@/lib/branding";
import { PLANS, TRIAL_DAYS } from "@/lib/pricing";
import { AppPreview } from "@/components/home/app-preview";
import { FeatureIndex } from "@/components/home/feature-index";
import { WorkspaceDemo } from "@/components/home/workspace-demo";
import { LandingIntakeForm } from "@/components/home/landing-intake-form";
import { SiteFooter, SiteHeader, getStartedHref } from "@/components/home/site-chrome";

// The product's public home page, shown at "/" on the bare root domain (the
// proxy in src/auth.ts rewrites "/" to here when the host isn't a workspace).
// It sells the whole platform to care agencies, group homes and licensing
// firms (feature list: FEATURES.txt; prices: src/lib/pricing.ts), and its
// "Get started" form at #get-started lands in the managing workspace's intake
// inbox (src/lib/landing-intake-fields.ts). /pricing links here with ?plan=.
//
// Style: plain wording, pictures of the app itself for color; no gradient
// text, icon tiles or badge pills.

export const metadata: Metadata = {
  title: `${PRODUCT_NAME}: software to run your home care agency`,
  description:
    "Clients, licensing, caregivers, scheduling, time clock, invoicing, payroll and client workspaces in one secure place. Start a 30-day free trial.",
};

const AUDIENCES = [
  {
    title: "Home care agencies",
    body: "Schedule visits, see caregivers clock in on site, collect shift notes, and bill care recipients from the hours that were actually worked.",
    accent: "bg-emerald-500",
    snippet: ["Devon K. → Mr. Chen, 11:00 AM", "Shift form due at clock-out"],
  },
  {
    title: "Group homes and CILAs",
    body: "Move each new home through licensing with a checklist the whole team can see, and keep its staff hours, forms and files in one place.",
    accent: "bg-marigold",
    snippet: ["Maple House CILA: Step I", "Fire inspection report uploaded · 18 of 39 steps done"],
  },
  {
    title: "Licensing consultants",
    body: "Run dozens of client applications at once. Each client gets a workspace where they can follow their own progress and upload what's missing.",
    accent: "bg-primary",
    snippet: ["Oak Grove Living: CILA Step II", "3 of 6 steps done · waiting on the client for 1 file"],
  },
];

const SECURITY: [string, string][] = [
  ["Two-factor sign-in", "With login throttling, device tracking and secure password reset."],
  ["Audit log", "Every change records who made it and when."],
  ["Separate data", "Each workspace's records are kept apart in the database itself."],
  ["Scanned uploads", "Every file is checked for viruses before it's stored."],
  ["Roles", "Owners, admins, managers, staff and caregivers each see only their part."],
  ["BAA available", "A business associate agreement and a published subprocessor list."],
];

export default async function HomePage({ searchParams }: { searchParams: Promise<{ plan?: string | string[] }> }) {
  const { plan } = await searchParams;
  const pickedPlan = typeof plan === "string" ? plan : null;
  return (
    <div className="min-h-screen scroll-smooth bg-background text-foreground">
      <SiteHeader />

      <main>
        {/* Hero */}
        <section className="relative bg-brand-deep text-white">
          <div
            aria-hidden
            className="pointer-events-none absolute inset-0 opacity-[0.07] [background-image:linear-gradient(white_1px,transparent_1px),linear-gradient(90deg,white_1px,transparent_1px)] [background-size:48px_48px] [mask-image:linear-gradient(to_bottom,black,transparent)]"
          />
          <div className="relative mx-auto max-w-6xl px-4 pb-56 pt-16 sm:px-6 md:pb-72 md:pt-24">
            <div className="max-w-3xl">
              <p className="text-sm text-white/70">For home care agencies, group homes and licensing consultants</p>
              <h1 className="mt-4 font-heading text-4xl font-semibold leading-[1.05] tracking-tight text-balance sm:text-6xl">
                Licenses, visits, timesheets and invoices. Finally in{" "}
                <span className="relative whitespace-nowrap">
                  one place.
                  <svg aria-hidden viewBox="0 0 300 16" preserveAspectRatio="none" className="absolute -bottom-2 left-0 h-3 w-full text-marigold">
                    <path d="M3 11c55-7 130-10 200-6 33 2 63 4 94 1" fill="none" stroke="currentColor" strokeWidth="5" strokeLinecap="round" />
                  </svg>
                </span>
              </h1>
              <p className="mt-7 max-w-2xl text-lg text-white/75 text-pretty">
                {PRODUCT_NAME}{" "}is the office system for care businesses: your clients and their cases, the steps to get them licensed, your
                caregivers&apos; schedules and hours, and the invoices and payroll that come out of it.
              </p>
              <div className="mt-8 flex flex-wrap items-center gap-x-6 gap-y-3">
                <Link
                  href={getStartedHref()}
                  className="inline-flex h-10 items-center rounded-lg bg-marigold px-5 text-sm font-medium text-on-marigold transition-colors hover:bg-marigold/90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-marigold"
                >
                  Start a {TRIAL_DAYS}-day trial
                </Link>
                <Link href="/pricing" className="inline-flex items-center gap-1 text-sm font-medium text-white underline-offset-4 hover:underline">
                  See pricing <ArrowRight className="size-3.5" aria-hidden />
                </Link>
              </div>
            </div>
          </div>
        </section>

        <div className="relative mx-auto -mt-44 max-w-6xl px-4 sm:px-6 md:-mt-60">
          <AppPreview />
          <div aria-hidden className="absolute -top-48 right-10 hidden w-64 rotate-2 rounded-xl border bg-card p-3 text-xs shadow-xl lg:block">
            <p className="flex items-center gap-2 font-medium">
              <span className="size-2 rounded-full bg-emerald-500" /> Maria R. clocked in
            </p>
            <p className="mt-1 pl-4 text-muted-foreground">Mrs. Alvarez&apos;s home · 8:02 AM · location captured</p>
          </div>
          <div aria-hidden className="absolute -left-2 bottom-10 hidden w-60 -rotate-1 rounded-xl border bg-card p-3 text-xs shadow-xl lg:block xl:-left-10">
            <p className="flex items-center gap-2 font-medium">
              <span className="size-2 rounded-full bg-marigold" /> Invoice #1042 paid
            </p>
            <p className="mt-1 pl-4 text-muted-foreground">$1,280.00 by card · just now</p>
          </div>
        </div>

        {/* Who it's for */}
        <section className="mx-auto max-w-6xl px-4 py-20 sm:px-6 md:py-28">
          <h2 className="max-w-2xl font-heading text-3xl font-semibold tracking-tight text-balance sm:text-4xl">
            Made for the paperwork-heavy side of care.
          </h2>
          <div className="mt-12 border-b">
            {AUDIENCES.map((a) => (
              <div key={a.title} className="grid gap-3 border-t py-8 md:grid-cols-[minmax(0,4fr)_minmax(0,5fr)_minmax(0,4fr)] md:gap-10">
                <h3 className="font-heading text-2xl font-semibold tracking-tight">
                  <span className={`mr-3 inline-block size-2.5 -translate-y-1 rounded-full ${a.accent}`} aria-hidden />
                  {a.title}
                </h3>
                <p className="text-muted-foreground">{a.body}</p>
                <p aria-hidden className="font-mono text-xs leading-relaxed text-muted-foreground md:pt-1.5 md:text-right">
                  {a.snippet[0]}
                  <br />
                  {a.snippet[1]}
                </p>
              </div>
            ))}
          </div>
        </section>

        {/* Features */}
        <section id="features" className="mx-auto max-w-6xl scroll-mt-20 px-4 pb-20 sm:px-6 md:pb-28">
          <div className="flex flex-col justify-between gap-4 md:flex-row md:items-end">
            <h2 className="max-w-xl font-heading text-3xl font-semibold tracking-tight sm:text-4xl">What&apos;s in it</h2>
            <p className="max-w-md text-muted-foreground">
              Everything below is in the product today. Which parts you get depends on your plan; the{" "}
              <Link href="/pricing" className="text-foreground underline underline-offset-4">
                pricing page
              </Link>{" "}
              has the details.
            </p>
          </div>
          <div className="mt-10">
            <FeatureIndex />
          </div>
        </section>

        {/* Client workspaces */}
        <section id="workspaces" className="scroll-mt-20 bg-card">
          <div className="mx-auto grid max-w-6xl items-center gap-12 px-4 py-20 sm:px-6 md:grid-cols-[1fr_1.15fr] md:py-28">
            <div>
              <h2 className="font-heading text-3xl font-semibold tracking-tight text-balance sm:text-4xl">Your clients can check on their work themselves.</h2>
              <p className="mt-5 text-lg text-muted-foreground">
                Each business you work for gets its own workspace. They see their tasks and checklists move, ask questions on the task itself,
                and get a short summary of the week every Monday. You get fewer &ldquo;any update?&rdquo; calls.
              </p>
              <p className="mt-4 text-muted-foreground">Your team switches between client workspaces from one menu.</p>
            </div>
            <WorkspaceDemo />
          </div>
        </section>

        {/* Security */}
        <section id="security" className="mx-auto max-w-6xl scroll-mt-20 px-4 py-20 sm:px-6 md:py-28">
          <div className="grid gap-12 md:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]">
            <div>
              <h2 className="font-heading text-3xl font-semibold tracking-tight sm:text-4xl">Security</h2>
              <p className="mt-4 text-muted-foreground">
                You hold health and personal records for clients and caregivers. {PRODUCT_NAME} is built to protect them and to show who
                touched what.
              </p>
            </div>
            <dl className="grid gap-x-10 gap-y-6 sm:grid-cols-2">
              {SECURITY.map(([term, def]) => (
                <div key={term} className="border-t pt-4">
                  <dt className="font-medium">{term}</dt>
                  <dd className="mt-1 text-sm text-muted-foreground">{def}</dd>
                </div>
              ))}
            </dl>
          </div>
        </section>

        {/* Pricing */}
        <section className="border-t bg-card">
          <div className="mx-auto max-w-6xl px-4 py-20 sm:px-6 md:py-28">
            <div className="flex flex-col justify-between gap-4 md:flex-row md:items-end">
              <div>
                <h2 className="font-heading text-3xl font-semibold tracking-tight sm:text-4xl">Pricing</h2>
                <p className="mt-3 max-w-xl text-muted-foreground">One monthly price per workspace. Pay yearly and two months are free.</p>
              </div>
              <Link href="/pricing" className="inline-flex items-center gap-1 text-sm font-medium underline-offset-4 hover:underline">
                Compare every plan <ArrowRight className="size-3.5" aria-hidden />
              </Link>
            </div>
            <div className="mt-10 grid border-y sm:grid-cols-2 lg:grid-cols-4">
              {PLANS.map((p) => (
                <Link
                  key={p.id}
                  href={`/pricing#${p.id}`}
                  className={
                    "flex flex-col border-b px-6 py-8 transition-colors last:border-b-0 sm:border-b-0 lg:border-l lg:first:border-l-0 " +
                    (p.highlight ? "bg-brand-deep text-white" : "hover:bg-muted/50")
                  }
                >
                  <span className="flex items-baseline justify-between gap-2 font-heading text-lg font-semibold">
                    {p.name}
                    {p.highlight && <span className="text-xs font-medium text-marigold">Most popular</span>}
                  </span>
                  <span className={p.highlight ? "mt-1 text-sm text-white/70" : "mt-1 text-sm text-muted-foreground"}>{p.audience}</span>
                  <span className="mt-8">
                    {p.startingAt && <span className={p.highlight ? "text-sm text-white/70" : "text-sm text-muted-foreground"}>from </span>}
                    <span className="font-heading text-4xl font-semibold">${p.monthly}</span>
                    <span className={p.highlight ? "text-sm text-white/70" : "text-sm text-muted-foreground"}> /month</span>
                  </span>
                  <span className={p.highlight ? "mt-1 text-sm text-white/70" : "mt-1 text-sm text-muted-foreground"}>{p.users}</span>
                </Link>
              ))}
            </div>
          </div>
        </section>

        {/* Get started */}
        <section id="get-started" className="scroll-mt-20">
          <div className="mx-auto grid max-w-6xl gap-12 px-4 py-20 sm:px-6 md:grid-cols-[1fr_1.2fr] md:py-28">
            <div className="self-start md:sticky md:top-24">
              <h2 className="font-heading text-3xl font-semibold tracking-tight text-balance sm:text-4xl">Try it with your own work.</h2>
              <p className="mt-5 text-lg text-muted-foreground">
                Tell us a little about your business. Within one business day we&apos;ll set up your workspace, walk you through it on a short
                call, and help bring over your clients, caregivers and forms.
              </p>
              <p className="mt-4 text-muted-foreground">
                Starter and Growth include {TRIAL_DAYS} days free. No setup fee during the trial.
              </p>
              <p className="mt-8 text-sm text-muted-foreground">
                Already have a workspace?{" "}
                <Link href="/find-workspace" className="text-foreground underline underline-offset-4">
                  Sign in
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
