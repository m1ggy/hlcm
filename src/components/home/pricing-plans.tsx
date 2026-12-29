"use client";

import { useState } from "react";
import Link from "next/link";
import { ArrowRight, Check } from "lucide-react";
import { cn } from "@/lib/utils";
import { buttonVariants } from "@/components/ui/button";
import { annualMonthly, TRIAL_DAYS, type Plan } from "@/lib/pricing";

/** The plan cards on /pricing, with the monthly / annual switch. */
export function PricingPlans({ plans, getStartedHrefs }: { plans: Plan[]; getStartedHrefs: Record<string, string> }) {
  const [annual, setAnnual] = useState(false);
  return (
    <div>
      <div className="flex justify-center">
        <div role="radiogroup" aria-label="Billing" className="inline-flex rounded-full border bg-card p-1 text-sm">
          {[
            { value: false, label: "Monthly" },
            { value: true, label: "Annual · 2 months free" },
          ].map((o) => (
            <button
              key={o.label}
              type="button"
              role="radio"
              aria-checked={annual === o.value}
              onClick={() => setAnnual(o.value)}
              className={cn(
                "rounded-full px-4 py-1.5 font-medium transition-colors",
                annual === o.value ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:text-foreground"
              )}
            >
              {o.label}
            </button>
          ))}
        </div>
      </div>

      <div className="mt-10 grid gap-5 md:grid-cols-2 xl:grid-cols-4">
        {plans.map((p) => {
          const price = annual ? annualMonthly(p.monthly) : p.monthly;
          return (
            <div
              key={p.id}
              id={p.id}
              className={cn(
                "relative flex scroll-mt-24 flex-col rounded-2xl border bg-card p-6",
                p.highlight && "border-primary shadow-lg shadow-primary/10 ring-1 ring-primary"
              )}
            >
              {p.highlight && (
                <span className="absolute -top-3 left-6 rounded-full bg-marigold px-2.5 py-0.5 text-xs font-medium text-on-marigold">Most popular</span>
              )}
              <h2 className="font-heading text-xl font-semibold">{p.name}</h2>
              <p className="mt-1 min-h-10 text-sm text-muted-foreground">{p.audience}</p>
              <p className="mt-5">
                {p.startingAt && <span className="text-sm text-muted-foreground">From </span>}
                <span className="font-heading text-4xl font-semibold tracking-tight">${price}</span>
                <span className="text-sm text-muted-foreground"> / month</span>
              </p>
              <p className="mt-1 h-5 text-xs text-muted-foreground">
                {annual ? `$${(p.monthly * 10).toLocaleString("en-US")} billed yearly` : "Billed monthly"}
              </p>
              <p className="mt-3 text-sm font-medium">{p.users}</p>
              <Link
                href={getStartedHrefs[p.id]}
                className={buttonVariants({ variant: p.highlight ? "default" : "outline", className: "mt-5 w-full" })}
              >
                {p.trial ? `Start ${TRIAL_DAYS}-day free trial` : p.id === "enterprise" ? "Talk to us" : "Get started"}
                <ArrowRight data-icon="inline-end" aria-hidden />
              </Link>
              <div className="mt-6 border-t pt-5 text-sm">
                {p.includesPrevious && <p className="mb-3 font-medium">Everything in {p.includesPrevious}, plus:</p>}
                <ul className="space-y-2.5">
                  {p.features.map((f) => (
                    <li key={f} className="flex gap-2">
                      <Check className="mt-0.5 size-4 shrink-0 text-primary" aria-hidden />
                      <span>{f}</span>
                    </li>
                  ))}
                </ul>
              </div>
              <p className="mt-auto pt-6 text-xs text-muted-foreground">
                {p.setupFee === "Free"
                  ? "Setup and onboarding included"
                  : `Setup and onboarding: ${p.setupFee}${p.trial ? ", waived during the trial" : ""}`}
              </p>
            </div>
          );
        })}
      </div>
    </div>
  );
}
