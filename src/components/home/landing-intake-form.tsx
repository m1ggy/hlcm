"use client";

import { useRef } from "react";
import { submitLandingIntake } from "@/lib/actions/landing-intake";
import { FormRenderer } from "@/components/forms/form-renderer";
import { LANDING_INTAKE_FIELDS, LANDING_INTAKE_THANKS, PLAN_CHOICES } from "@/lib/landing-intake-fields";

/** The home page's "Get started" form: the app's form renderer, sent to submitLandingIntake. */
export function LandingIntakeForm({ plan }: { plan?: string | null }) {
  const startedAt = useRef<number | null>(null);
  const honeypot = useRef<HTMLInputElement>(null);
  const picked = plan && PLAN_CHOICES.find((p) => p.toLowerCase() === plan.toLowerCase());
  return (
    <div onFocusCapture={() => (startedAt.current ??= Date.now())}>
      {/* Honeypot: off-screen, out of the tab order; people never fill it, bots do. */}
      <input ref={honeypot} type="text" name="website" tabIndex={-1} autoComplete="off" aria-hidden className="absolute -left-[9999px] h-0 w-0 opacity-0" />
      <FormRenderer
        fields={LANDING_INTAKE_FIELDS}
        title="Start your free trial"
        description="Tell us about your business. It takes about a minute."
        thankYouMessage={LANDING_INTAKE_THANKS}
        initialAnswers={picked ? { plan: picked } : undefined}
        onSubmit={async (answers) => {
          const data = new FormData();
          data.set("answers", JSON.stringify(answers));
          data.set("website", honeypot.current?.value ?? "");
          if (startedAt.current) data.set("startedAt", String(startedAt.current));
          const result = await submitLandingIntake(data);
          return result.ok ? { ok: true, thankYouMessage: result.data.thankYouMessage ?? LANDING_INTAKE_THANKS } : result;
        }}
      />
    </div>
  );
}
