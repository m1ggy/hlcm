"use client";

import { useEffect, useRef } from "react";
import { enterSwitchedWorkspace } from "@/lib/actions/workspaces";
import { Button } from "@/components/ui/button";

// Submits itself once on load. No visible button: a click while the first
// submit is still on its way would send the one-time link twice. The button
// is only for browsers with scripts off.
export function SwitchEnterForm({ token, next }: { token: string; next?: string }) {
  const form = useRef<HTMLFormElement>(null);
  const sent = useRef(false);
  useEffect(() => {
    if (sent.current) return;
    sent.current = true;
    form.current?.requestSubmit();
  }, []);

  return (
    <form ref={form} action={enterSwitchedWorkspace}>
      <input type="hidden" name="token" value={token} />
      {next && <input type="hidden" name="next" value={next} />}
      <noscript>
        <Button type="submit">Continue</Button>
      </noscript>
    </form>
  );
}
