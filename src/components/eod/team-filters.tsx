"use client";

import { useRouter } from "next/navigation";
import { Checkbox } from "@/components/ui/checkbox";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";

const ALL = "__all__";

/** Progress view filters: one client workspace, and only people with no progress or repeated lines. */
export function TeamFilters({ day, client, stuck, clients }: { day: string; client: string | null; stuck: boolean; clients: { orgId: string; name: string }[] }) {
  const router = useRouter();
  const go = (next: { client?: string | null; stuck?: boolean }) => {
    const q = new URLSearchParams({ date: day });
    const c = next.client !== undefined ? next.client : client;
    if (c) q.set("client", c);
    if (next.stuck ?? stuck) q.set("stuck", "1");
    router.push(`/eod/team?${q.toString()}`);
  };
  const items = { [ALL]: "All clients and CTK", ...Object.fromEntries(clients.map((c) => [c.orgId, c.name])) };
  return (
    <div className="flex flex-wrap items-center gap-4">
      {clients.length > 0 && (
        <Select items={items} value={client ?? ALL} onValueChange={(v) => go({ client: !v || v === ALL ? null : v })}>
          <SelectTrigger size="sm" className="w-56" aria-label="Filter by client workspace">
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
      )}
      <label className="flex items-center gap-2 text-sm">
        <Checkbox checked={stuck} onCheckedChange={(v) => go({ stuck: Boolean(v) })} />
        Only people who need a look
      </label>
    </div>
  );
}
