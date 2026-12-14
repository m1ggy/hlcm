"use client";

import { useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { removeChecklistAction } from "@/lib/actions/service-checklists";
import { Button } from "@/components/ui/button";

/** Removes a checklist nobody has started on (added by mistake, or the wrong one). */
export function RemoveChecklistButton({ orgId, projectId, name, workspaceName }: { orgId: string; projectId: string; name: string; workspaceName: string }) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  function remove() {
    if (!confirm(`Remove "${name}" from ${workspaceName}? Its tasks are deleted and the client stops seeing it. Nobody has started on it yet. Its folders in Files go too while they're empty.`)) return;
    startTransition(async () => {
      const r = await removeChecklistAction(orgId, projectId);
      if (!r.ok) return void toast.error(r.error);
      toast.success(
        `Removed "${r.data.name}" from ${workspaceName}${r.data.foldersRemoved ? ", with its folders" : r.data.foldersKept ? ". Its folders stay in Files: they have files in them" : ""}`
      );
      router.refresh();
    });
  }
  return (
    <Button variant="ghost" size="sm" onClick={remove} loading={isPending} aria-label={`Remove "${name}"`}>
      Remove
    </Button>
  );
}
