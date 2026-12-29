import { db } from "@/lib/db";
import { LANDING_INTAKE_FIELDS, LANDING_INTAKE_NAME, LANDING_INTAKE_SLUG, LANDING_INTAKE_THANKS } from "@/lib/landing-intake-fields";

// Server side of the home page's "Get started" form (fields and why in
// src/lib/landing-intake-fields.ts). Run inside runAsTenant(managing org).

/** The intake template in the current workspace, created from the fields on first use. */
export async function ensureLandingIntakeTemplate() {
  const existing = await db.formTemplate.findFirst({ where: { slug: LANDING_INTAKE_SLUG }, select: { id: true } });
  if (existing) return existing;
  const creator = await db.user.findFirst({
    where: { role: { in: ["OWNER", "ADMIN"] }, active: true, isSupport: false },
    orderBy: { createdAt: "asc" },
    select: { id: true },
  });
  if (!creator) throw new Error("ensureLandingIntakeTemplate: the managing workspace has no active owner or admin");
  return db.formTemplate.create({
    data: {
      name: LANDING_INTAKE_NAME,
      slug: LANDING_INTAKE_SLUG,
      description: "Sent from the Carenela home page. Questions are set in code (src/lib/landing-intake-fields.ts).",
      thankYouMessage: LANDING_INTAKE_THANKS,
      sendCopyToSubmitter: true,
      createdById: creator.id,
      fields: {
        create: LANDING_INTAKE_FIELDS.map((f, i) => ({
          key: f.key,
          label: f.label,
          type: f.type,
          required: f.required,
          options: f.options,
          placeholder: f.placeholder ?? null,
          helpText: f.helpText ?? null,
          sortOrder: i,
        })),
      },
    },
    select: { id: true },
  });
}
