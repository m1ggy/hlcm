"use client";

import { useState, useTransition } from "react";
import { toast } from "sonner";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { setWorkspaceClientAction } from "@/lib/actions/service-checklists";

const NONE = "__none__";

/** Which of our clients this workspace belongs to (docs/service-checklists-plan.md, Phase 2b). */
export function LinkClientSelect({ orgId, value, clients }: { orgId: string; value: string | null; clients: { id: string; name: string }[] }) {
  const [current, setCurrent] = useState(value ?? NONE);
  const [pending, startTransition] = useTransition();
  const items: Record<string, string> = { [NONE]: "Not linked", ...Object.fromEntries(clients.map((c) => [c.id, c.name])) };
  return (
    <Select
      items={items}
      value={current}
      disabled={pending}
      onValueChange={(v) => {
        const next = !v || v === NONE ? null : String(v);
        const before = current;
        setCurrent(next ?? NONE);
        startTransition(async () => {
          const r = await setWorkspaceClientAction(orgId, next);
          if (r.ok) toast.success(next ? `Linked to ${items[next]}` : "Unlinked");
          else {
            setCurrent(before);
            toast.error(r.error);
          }
        });
      }}
    >
      <SelectTrigger size="sm" className="w-60" aria-label="Linked client">
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {Object.entries(items).map(([id, name]) => (
          <SelectItem key={id} value={id}>
            {name}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
