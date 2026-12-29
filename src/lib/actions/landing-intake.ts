"use server";

import { after } from "next/server";
import { createRateLimiter, getClientIp } from "@/lib/rate-limit";
import { runAsTenant } from "@/lib/db";
import { getOrgBySlug } from "@/lib/tenant";
import { toActionResult } from "@/lib/action-result";
import { UserFacingError } from "@/lib/user-facing-error";
import { alertForSubmission, recordSubmission } from "@/lib/form-submit";
import { ensureLandingIntakeTemplate } from "@/lib/landing-intake";
import type { Answers } from "@/lib/form-logic";

// The home page's "Get started" form (src/app/home), sent with no session
// from the bare root domain, so there's no host workspace: it writes into
// the managing workspace (HOME_CTA_ORG_SLUG, default "ctk") as a form
// submission, nothing else. Same guards as submitForm in public-forms.ts.

const isRateLimited = createRateLimiter({ windowMs: 60 * 60 * 1000, max: 10 });
const MIN_FILL_MS = 2500;

export async function submitLandingIntake(formData: FormData) {
  return toActionResult(async () => {
    const startedAt = Number(formData.get("startedAt") ?? 0);
    if (((formData.get("website") as string | null) ?? "").trim() || (startedAt && Date.now() - startedAt < MIN_FILL_MS)) {
      return { thankYouMessage: null as string | null };
    }
    const ip = await getClientIp();
    if (ip && isRateLimited(ip)) throw new UserFacingError("Too many requests from this connection. Please try again in a little while.");

    let answers: Answers;
    try {
      answers = JSON.parse(String(formData.get("answers") ?? "{}"));
    } catch {
      throw new UserFacingError("Something went wrong reading the form. Please try again.");
    }

    const org = await getOrgBySlug(process.env.HOME_CTA_ORG_SLUG?.trim() || "ctk");
    if (!org || org.status !== "ACTIVE") {
      console.error("submitLandingIntake: the managing workspace isn't available");
      throw new UserFacingError("We couldn't send your request just now. Please try again later.");
    }
    const ref = { id: org.id, slug: org.slug };
    const { submissionId, thankYouMessage } = await runAsTenant(ref, async () => {
      const template = await ensureLandingIntakeTemplate();
      return recordSubmission({ templateId: template.id, answers, files: [], ip });
    });
    after(() => runAsTenant(ref, () => alertForSubmission(submissionId)).catch((error) => console.error("submitLandingIntake: alerts failed:", error)));
    return { thankYouMessage };
  });
}
