// Carenela's public prices, shown on the
// home page and /pricing: launch prices, about half of PRICING.txt's
// draft of 2026-12-28, lowered on 2026-12-29 while we're just starting.
// Monthly prices in US dollars. Annual billing is
// "pay 10 months, get 12". Internal quote rules (discount approvals, pilot
// offers) stay out of here: this is what the public sees.

export type Plan = {
  id: "starter" | "growth" | "professional" | "enterprise";
  name: string;
  /** Per month, billed monthly. Enterprise: the "starting at" price. */
  monthly: number;
  startingAt?: boolean;
  users: string;
  audience: string;
  /** "Everything in …, plus:" */
  includesPrevious?: string;
  features: string[];
  setupFee: string;
  trial: boolean;
  highlight?: boolean;
};

export const PLANS: Plan[] = [
  {
    id: "starter",
    name: "Starter",
    monthly: 79,
    users: "Up to 5 users",
    audience: "Small agencies getting organized",
    features: [
      "CRM: clients, contacts, leads and pipeline",
      "Correspondence log for calls, emails and notes",
      "Projects, tasks, end-of-day reports and calendar",
      "Files and folders, with every upload virus-scanned",
      "Form builder and public intake forms",
      "Email notifications",
      "Audit log and two-factor login",
    ],
    setupFee: "Free",
    trial: true,
  },
  {
    id: "growth",
    name: "Growth",
    monthly: 149,
    users: "Up to 15 users",
    audience: "Growing care providers",
    includesPrevious: "Starter",
    features: [
      "Caregivers, care recipients and visit scheduling",
      "Time clock with location, timesheets and hours",
      "Invoices, PDFs, online payments and receipts",
      "Service checklists",
      "Reports and exports",
      "Calendly lead booking",
      "Text message notifications",
    ],
    setupFee: "$199",
    trial: true,
    highlight: true,
  },
  {
    id: "professional",
    name: "Professional",
    monthly: 279,
    users: "Up to 40 users",
    audience: "Established agencies",
    includesPrevious: "Growth",
    features: [
      "Payroll with payouts",
      "Desktop activity tracking with screenshots",
      "DocuSign and Word document templates",
      "Client workspaces with progress tracking",
      "Weekly client report PDF, emailed automatically",
      "AI-written weekly summaries",
      "Priority support",
    ],
    setupFee: "$399",
    trial: false,
  },
  {
    id: "enterprise",
    name: "Enterprise",
    monthly: 499,
    startingAt: true,
    users: "Unlimited users",
    audience: "Multi-location organizations",
    includesPrevious: "Professional",
    features: [
      "Several locations under one account",
      "Custom workflows and reports",
      "Dedicated onboarding and account manager",
      "Signed BAA and security review support",
    ],
    setupFee: "Quoted",
    trial: false,
  },
];

export const COMPLIANCE_WORKSPACE = {
  name: "Client compliance workspace",
  monthly: 49,
  audience: "For businesses getting licensed with CTK (IDOA, CILA)",
  features: [
    "Their own workspace with licensing checklists",
    "Required documents and folders",
    "Progress the business can see",
    "Weekly progress report",
  ],
  note: "Free while the CTK licensing package is active, then $49 a month per business.",
};

export const ADD_ONS = [
  { name: "Extra user", price: "$8", unit: "per user / month" },
  { name: "Extra location", price: "$49", unit: "per month" },
  { name: "Text messages", price: "At cost + 20%", unit: "billed monthly" },
];

export const SERVICES = [
  { name: "Setup and onboarding", price: "Free on Starter", detail: "Growth $199 · Professional $399 · Enterprise quoted. Waived during the free trial." },
  { name: "Data migration", price: "From $399", detail: "We move your clients, caregivers and records over from spreadsheets or another system." },
  { name: "Training", price: "$75 / hour", detail: "Or a 4-hour block for $249, live with your team." },
  { name: "Custom form or checklist", price: "$99 each", detail: "We build a form or service checklist to match your paperwork." },
];

/** What a month costs on annual billing: 10 months' price spread over 12, rounded down. */
export function annualMonthly(monthly: number) {
  return Math.floor((monthly * 10) / 12);
}

export const TRIAL_DAYS = 30;
