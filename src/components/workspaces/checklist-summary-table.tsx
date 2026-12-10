import Link from "next/link";
import type { ChecklistSummary } from "@/lib/service-checklists";
import { NO_MOVEMENT_WORKING_DAYS } from "@/lib/checklist-outline";
import { cn } from "@/lib/utils";
import { Badge } from "@/components/ui/badge";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";

// Checklist progress across client workspaces (docs/service-checklists-plan.md,
// Phase 2b): Client workspaces → Client progress, and a client's own page.

const day = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });

export function ChecklistSummaryTable({
  rows,
  showWorkspace = true,
  canFollow,
  clientOf,
}: {
  rows: ChecklistSummary[];
  showWorkspace?: boolean;
  /** Workspace ids whose checklist pages the viewer may open. */
  canFollow: Set<string>;
  /** Workspace id → our linked client, for a link to it. */
  clientOf?: Map<string, { id: string; name: string }>;
}) {
  return (
    <Table>
      <TableHeader>
        <TableRow>
          {showWorkspace && <TableHead>Client</TableHead>}
          <TableHead>Checklist</TableHead>
          <TableHead>Progress</TableHead>
          <TableHead className="text-right">This week</TableHead>
          <TableHead className="text-right">Overdue</TableHead>
          <TableHead className="text-right" title={`Started items with no update, file or status change in ${NO_MOVEMENT_WORKING_DAYS}+ working days`}>
            No movement
          </TableHead>
          <TableHead>Last update</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {rows.map((r) => {
          const client = clientOf?.get(r.workspace.id);
          const href = `/client-workspaces/${r.workspace.slug}/checklists/${r.projectId}`;
          return (
            <TableRow key={`${r.workspace.id}:${r.projectId}`}>
              {showWorkspace && (
                <TableCell className="font-medium">
                  {r.workspace.name}
                  {client && (
                    <Link href={`/clients/${client.id}`} className="block text-xs font-normal text-muted-foreground hover:underline">
                      Client: {client.name}
                    </Link>
                  )}
                </TableCell>
              )}
              <TableCell>
                {canFollow.has(r.workspace.id) ? (
                  <Link href={href} className="font-medium hover:underline">
                    {r.name}
                  </Link>
                ) : (
                  <span className="font-medium">{r.name}</span>
                )}
                {r.status !== "ACTIVE" && (
                  <Badge variant="outline" className="ml-2">
                    {r.status === "DONE" ? "Done" : "On hold"}
                  </Badge>
                )}
              </TableCell>
              <TableCell className="tabular-nums">
                <span className="flex items-center gap-2 whitespace-nowrap">
                  <span className="h-1.5 w-20 overflow-hidden rounded-full bg-muted" aria-hidden>
                    <span className="block h-full rounded-full bg-teal-600" style={{ width: `${r.pct}%` }} />
                  </span>
                  {r.pct}% · {r.done} of {r.total}
                </span>
              </TableCell>
              <TableCell className={cn("text-right tabular-nums", r.completedThisWeek === 0 && "text-muted-foreground")}>{r.completedThisWeek}</TableCell>
              <TableCell className={cn("text-right tabular-nums", r.overdue ? "font-semibold text-destructive" : "text-muted-foreground")}>{r.overdue}</TableCell>
              <TableCell className={cn("text-right tabular-nums", r.noMovement ? "font-semibold text-amber-700 dark:text-amber-400" : "text-muted-foreground")}>{r.noMovement}</TableCell>
              <TableCell className="text-sm whitespace-nowrap">
                {r.lastUpdate ? (
                  <>
                    {day(r.lastUpdate.day)}
                    {r.lastUpdate.by && <span className="text-muted-foreground"> · {r.lastUpdate.by}</span>}
                  </>
                ) : (
                  <span className="text-muted-foreground">Nothing yet</span>
                )}
              </TableCell>
            </TableRow>
          );
        })}
      </TableBody>
    </Table>
  );
}
