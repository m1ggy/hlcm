import type { Metadata } from "next";
import Link from "next/link";
import { ArrowRight, Check, Minus } from "lucide-react";
import { buttonVariants } from "@/components/ui/button";
import { PRODUCT_NAME } from "@/lib/branding";
import { ADD_ONS, COMPLIANCE_WORKSPACE, PLANS, SERVICES, TRIAL_DAYS } from "@/lib/pricing";
import { PricingPlans } from "@/components/home/pricing-plans";
import { SiteFooter, SiteHeader, getStartedHref } from "@/components/home/site-chrome";

// The public pricing page (prices in src/lib/pricing.ts). Public: see
// isPublicPath in src/auth.config.ts. Every "get started" button goes to the
// home page's intake form with the plan filled in.

export const metadata: Metadata = {
  title: `Pricing | ${PRODUCT_NAME}`,
  description: `Plans for home care agencies from $${PLANS[0].monthly} a month. ${TRIAL_DAYS}-day free trial on Starter and Growth, and two months free when you pay annually.`,
};

// Which plan first includes each feature: 0 Starter … 3 Enterprise.
const COMPARE: { group: string; rows: [string, number][] }[] = [
  {
    group: "Run the office",
    rows: [
      ["Clients, contacts, leads and pipeline", 0],
      ["Correspondence log", 0],
      ["Projects, tasks, EOD reports and calendar", 0],
      ["Files and folders, virus-scanned", 0],
      ["Form builder and public intake forms", 0],
      ["Email notifications", 0],
    ],
  },
  {
    group: "Run the care",
    rows: [
      ["Caregivers, care recipients and visit scheduling", 1],
      ["Time clock with location, timesheets and hours", 1],
      ["Service checklists", 1],
      ["Calendly lead booking", 1],
      ["Text message notifications", 1],
    ],
  },
  {
    group: "Money",
    rows: [
      ["Invoices, PDFs and receipts", 1],
      ["Online payments", 1],
      ["Payroll with payouts", 2],
    ],
  },
  {
    group: "Clients and reporting",
    rows: [
      ["Reports and exports", 1],
      ["Client workspaces with progress tracking", 2],
      ["Weekly client report PDF, emailed automatically", 2],
      ["AI-written weekly summaries", 2],
      ["DocuSign and Word document templates", 2],
      ["Desktop activity tracking with screenshots", 2],
      ["Custom workflows and reports", 3],
    ],
  },
  {
    group: "Security and support",
    rows: [
      ["Audit log and two-factor login", 0],
      ["Priority support", 2],
      ["Several locations", 3],
      ["Dedicated onboarding and account manager", 3],
      ["Signed BAA and security review support", 3],
    ],
  },
];

const FAQ = [
  {
    q: "How does the free trial work?",
    a: `Starter and Growth come with a ${TRIAL_DAYS}-day free trial, with no setup fee while you try it. Send the form and we'll set up your workspace and show you around.`,
  },
  {
    q: "What counts as a user?",
    a: "Anyone on your team who signs in: office staff, managers and caregivers. Need a few more than your plan includes? Add them for $8 a user per month.",
  },
  { q: "Can I change plans later?", a: "Yes. Move up or down whenever you need to, and your data stays exactly where it is." },
  { q: "How does annual billing work?", a: "Pay for 10 months and get 12. The price per month shown on the annual switch is what that works out to." },
  {
    q: "Can you move our data over?",
    a: "Yes. We bring in your clients, caregivers and records from spreadsheets or another system, starting at $399, and we can build your forms and checklists for you.",
  },
  {
    q: "Is my data safe?",
    a: "Every workspace's data is kept apart, every change is in the audit log, every upload is virus-scanned and sign-in supports two-factor. A business associate agreement is available.",
  },
];

export default function PricingPage() {
  const hrefs = Object.fromEntries(PLANS.map((p) => [p.id, getStartedHref(p.name)]));
  return (
    <div className="min-h-screen scroll-smooth bg-background text-foreground">
      <SiteHeader />
      <main>
        <section className="relative overflow-hidden">
          <div aria-hidden className="pointer-events-none absolute inset-x-0 -top-40 -z-10 h-[28rem] bg-[radial-gradient(ellipse_at_top,var(--marigold-tint),transparent_65%)]" />
          <div className="mx-auto max-w-6xl px-4 pb-20 pt-14 sm:px-6 md:pt-20">
            <div className="mx-auto max-w-2xl text-center">
              <p className="text-sm font-medium text-primary">Pricing</p>
              <h1 className="mt-2 font-heading text-4xl font-semibold tracking-tight sm:text-5xl">One price for your whole agency</h1>
              <p className="mt-4 text-lg text-muted-foreground">
                Every plan includes the CRM, tasks, forms, files and security. Pick the one that fits the size of your team and how you work.
              </p>
            </div>
            <div className="mt-10">
              <PricingPlans plans={PLANS} getStartedHrefs={hrefs} />
            </div>
          </div>
        </section>

        {/* Compliance workspace */}
        <section className="border-y bg-card">
          <div className="mx-auto grid max-w-6xl items-center gap-8 px-4 py-14 sm:px-6 md:grid-cols-[1.3fr_1fr]">
            <div>
              <p className="text-sm font-medium text-primary">Getting licensed?</p>
              <h2 className="mt-2 font-heading text-2xl font-semibold tracking-tight sm:text-3xl">{COMPLIANCE_WORKSPACE.name}</h2>
              <p className="mt-2 text-muted-foreground">{COMPLIANCE_WORKSPACE.audience}.</p>
              <ul className="mt-5 grid gap-2.5 text-sm sm:grid-cols-2">
                {COMPLIANCE_WORKSPACE.features.map((f) => (
                  <li key={f} className="flex gap-2">
                    <Check className="mt-0.5 size-4 shrink-0 text-primary" aria-hidden />
                    {f}
                  </li>
                ))}
              </ul>
            </div>
            <div className="rounded-2xl border bg-background p-6">
              <p>
                <span className="font-heading text-4xl font-semibold tracking-tight">${COMPLIANCE_WORKSPACE.monthly}</span>
                <span className="text-sm text-muted-foreground"> / month per business</span>
              </p>
              <p className="mt-2 text-sm text-muted-foreground">{COMPLIANCE_WORKSPACE.note}</p>
              <Link href={getStartedHref("Client compliance workspace")} className={buttonVariants({ variant: "outline", className: "mt-5 w-full" })}>
                Ask about it
                <ArrowRight data-icon="inline-end" aria-hidden />
              </Link>
            </div>
          </div>
        </section>

        {/* Comparison */}
        <section className="mx-auto max-w-6xl px-4 py-20 sm:px-6">
          <h2 className="font-heading text-2xl font-semibold tracking-tight sm:text-3xl">Compare plans</h2>
          <div className="mt-8 overflow-x-auto rounded-2xl border">
            <table className="w-full min-w-[40rem] text-sm">
              <thead className="bg-muted/60">
                <tr>
                  <th scope="col" className="px-4 py-3 text-left font-medium">Feature</th>
                  {PLANS.map((p) => (
                    <th key={p.id} scope="col" className="px-4 py-3 text-center font-heading font-semibold">
                      {p.name}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                <tr className="border-t">
                  <th scope="row" className="px-4 py-3 text-left font-normal">Users</th>
                  {PLANS.map((p) => (
                    <td key={p.id} className="px-4 py-3 text-center">{p.users.replace("Up to ", "")}</td>
                  ))}
                </tr>
                {COMPARE.map((g) => [
                  <tr key={g.group} className="border-t bg-muted/30">
                    <th colSpan={PLANS.length + 1} scope="colgroup" className="px-4 py-2 text-left text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                      {g.group}
                    </th>
                  </tr>,
                  ...g.rows.map(([label, from]) => (
                    <tr key={label} className="border-t">
                      <th scope="row" className="px-4 py-3 text-left font-normal">{label}</th>
                      {PLANS.map((p, i) => (
                        <td key={p.id} className="px-4 py-3 text-center">
                          {i >= from ? (
                            <Check className="mx-auto size-4 text-primary" aria-label="Included" />
                          ) : (
                            <Minus className="mx-auto size-4 text-muted-foreground/50" aria-label="Not included" />
                          )}
                        </td>
                      ))}
                    </tr>
                  )),
                ])}
              </tbody>
            </table>
          </div>
        </section>

        {/* Add-ons and services */}
        <section className="border-y bg-card">
          <div className="mx-auto grid max-w-6xl gap-12 px-4 py-20 sm:px-6 md:grid-cols-2">
            <div>
              <h2 className="font-heading text-2xl font-semibold tracking-tight">Add-ons</h2>
              <p className="mt-2 text-muted-foreground">Grow past your plan without moving up a tier.</p>
              <ul className="mt-6 divide-y rounded-2xl border bg-background">
                {ADD_ONS.map((a) => (
                  <li key={a.name} className="flex items-center justify-between gap-4 px-5 py-4">
                    <span className="font-medium">{a.name}</span>
                    <span className="text-right">
                      <span className="font-heading font-semibold">{a.price}</span>
                      <span className="block text-xs text-muted-foreground">{a.unit}</span>
                    </span>
                  </li>
                ))}
              </ul>
            </div>
            <div>
              <h2 className="font-heading text-2xl font-semibold tracking-tight">Setup and services</h2>
              <p className="mt-2 text-muted-foreground">One-time help to get you running fast.</p>
              <ul className="mt-6 divide-y rounded-2xl border bg-background">
                {SERVICES.map((s) => (
                  <li key={s.name} className="px-5 py-4">
                    <p className="flex items-center justify-between gap-4">
                      <span className="font-medium">{s.name}</span>
                      <span className="shrink-0 font-heading font-semibold">{s.price}</span>
                    </p>
                    <p className="mt-1 text-sm text-muted-foreground">{s.detail}</p>
                  </li>
                ))}
              </ul>
            </div>
          </div>
        </section>

        {/* FAQ */}
        <section className="mx-auto max-w-3xl px-4 py-20 sm:px-6">
          <h2 className="font-heading text-2xl font-semibold tracking-tight sm:text-3xl">Questions</h2>
          <div className="mt-8 divide-y rounded-2xl border bg-card">
            {FAQ.map((f) => (
              <details key={f.q} className="group px-5 py-4 [&_summary::-webkit-details-marker]:hidden">
                <summary className="flex cursor-pointer list-none items-center justify-between gap-4 font-medium">
                  {f.q}
                  <span aria-hidden className="text-xl leading-none text-muted-foreground transition-transform group-open:rotate-45">+</span>
                </summary>
                <p className="mt-3 text-sm text-muted-foreground">{f.a}</p>
              </details>
            ))}
          </div>
        </section>

        <section className="mx-auto max-w-6xl px-4 pb-20 sm:px-6">
          <div className="flex flex-col items-start justify-between gap-6 rounded-2xl bg-brand-deep px-6 py-10 text-white sm:flex-row sm:items-center sm:px-10">
            <div>
              <h2 className="font-heading text-2xl font-semibold">Ready to see it with your own agency?</h2>
              <p className="mt-1 text-white/80">Tell us about your business and we&apos;ll set up your free trial.</p>
            </div>
            <Link href={getStartedHref()} className={buttonVariants({ size: "lg", className: "bg-marigold px-4 text-on-marigold hover:bg-marigold/90" })}>
              Start your free trial
              <ArrowRight data-icon="inline-end" aria-hidden />
            </Link>
          </div>
        </section>
      </main>
      <SiteFooter />
    </div>
  );
}
