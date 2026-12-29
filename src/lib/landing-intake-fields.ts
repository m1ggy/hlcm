import type { FormFieldDef } from "@/lib/form-logic";
import { PLANS } from "@/lib/pricing";

// The home page's "Get started" form (src/app/home). Rendered with the app's
// own FormRenderer, and saved as a submission of a regular form template in
// the managing workspace (HOME_CTA_ORG_SLUG, default "ctk"), so requests land
// in that workspace's intake inbox (/intake) with its usual alerts. The
// template is created from these fields the first time someone sends the form
// (src/lib/landing-intake.ts). Change the questions here, not in the builder:
// the page renders this list, so the stored template has to match its keys.
// No database or server imports: the client component reads this file too.

export const LANDING_INTAKE_SLUG = "carenela-get-started";
export const LANDING_INTAKE_NAME = "Carenela: get started";
export const LANDING_INTAKE_THANKS =
  "Thanks, your request is in. Someone from our team will reach out within one business day to set up your trial and walk you through it. We've emailed you a copy of what you sent.";

export const PLAN_NOT_SURE = "Not sure yet";
export const PLAN_CHOICES = [PLAN_NOT_SURE, ...PLANS.map((p) => p.name), "Client compliance workspace"];

export const LANDING_INTAKE_FIELDS: FormFieldDef[] = [
  { key: "name", label: "Your name", type: "TEXT", required: true, options: [] },
  { key: "business_name", label: "Business name", type: "TEXT", required: true, options: [] },
  { key: "email", label: "Work email", type: "EMAIL", required: true, options: [] },
  { key: "phone", label: "Phone", type: "PHONE", required: false, options: [] },
  {
    key: "business_type",
    label: "What kind of business is it?",
    type: "RADIO",
    required: true,
    options: ["Home care agency", "Group home or CILA", "Licensing or consulting firm", "Starting a new agency", "Something else"],
  },
  { key: "team_size", label: "How many people would use it?", type: "RADIO", required: true, options: ["1–5", "6–15", "16–40", "More than 40"] },
  { key: "plan", label: "Which plan are you thinking about?", type: "SELECT", required: false, options: PLAN_CHOICES },
  {
    key: "interests",
    label: "What do you want to get organized first?",
    type: "MULTI_CHECKBOX",
    required: false,
    options: [
      "Clients, leads and pipeline",
      "Licensing and compliance",
      "Caregivers and visit scheduling",
      "Time clock and timesheets",
      "Invoices, payments and payroll",
      "Forms and documents",
      "Client workspaces and reports",
    ],
  },
  {
    key: "details",
    label: "Anything else we should know?",
    type: "LONG_TEXT",
    required: false,
    options: [],
    placeholder: "What you use today, what's not working, when you'd like to start…",
  },
];
