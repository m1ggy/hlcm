"use client";

import { useState, useTransition } from "react";
import { toast } from "sonner";
import { updateClientUpdates } from "@/lib/actions/account";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";

// Account → Notifications, for the managing company's people assigned to
// client workspaces: each one's evening text and Monday summary
// (User.clientUpdates, src/lib/work-summary-notes.ts).
export function ClientUpdatesToggle({ initialEnabled, hasPhone }: { initialEnabled: boolean; hasPhone: boolean }) {
  const [enabled, setEnabled] = useState(initialEnabled);
  const [isPending, startTransition] = useTransition();

  function handleChange(checked: boolean) {
    const previous = enabled;
    setEnabled(checked);
    startTransition(async () => {
      try {
        await updateClientUpdates(checked);
      } catch (error) {
        setEnabled(previous);
        toast.error(error instanceof Error ? error.message : "Couldn't save that");
      }
    });
  }

  return (
    <div className="space-y-1">
      <div className="flex items-center gap-2">
        <Checkbox id="client-updates" checked={enabled} onCheckedChange={handleChange} disabled={isPending} />
        <Label htmlFor="client-updates" className="text-sm font-normal">
          Send me the updates of the client workspaces I manage: each one&apos;s evening text and Monday summary email
        </Label>
      </div>
      {enabled && !hasPhone && (
        <p className="pl-6 text-xs text-muted-foreground">Add your mobile number under text alerts to get the evening texts too.</p>
      )}
    </div>
  );
}
