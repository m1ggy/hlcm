import type { checklistsForClient } from "@/lib/service-checklists";
import { switchingAvailable } from "@/lib/workspace-switch";
import { Card, CardContent } from "@/components/ui/card";
import { ChecklistSummaryTable } from "@/components/workspaces/checklist-summary-table";
import { OpenInWorkspace } from "@/components/workspaces/open-in-workspace";

// A client's own workspace(s), on its page (docs/service-checklists-plan.md,
// Phase 2b): checklist progress and a way in for whoever is assigned there.

export function ClientWorkspaceCard({ workspaces }: { workspaces: Awaited<ReturnType<typeof checklistsForClient>> }) {
  if (workspaces.length === 0) return null;
  const canSwitch = switchingAvailable();
  return (
    <>
      {workspaces.map((w) => (
        <Card key={w.id}>
          <CardContent className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-base font-medium">Workspace: {w.name}</h2>
                <p className="text-sm text-muted-foreground">Their service checklists and how far along each is. The client sees these in their workspace.</p>
              </div>
              {w.myLinkedUserId && canSwitch && (
                <OpenInWorkspace slug={w.slug} path="/work" className="w-auto rounded-md border px-3 py-1.5 text-sm font-medium hover:bg-muted">
                  Open workspace
                </OpenInWorkspace>
              )}
            </div>
            {w.checklists.length === 0 ? (
              <p className="text-sm text-muted-foreground">No checklists yet.</p>
            ) : (
              <div className="overflow-x-auto">
                <ChecklistSummaryTable rows={w.checklists} showWorkspace={false} canFollow={new Set(w.canFollow ? [w.id] : [])} />
              </div>
            )}
          </CardContent>
        </Card>
      ))}
    </>
  );
}
