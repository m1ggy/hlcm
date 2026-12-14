import Link from "next/link";
import { Plus } from "lucide-react";
import { listChecklistTemplates } from "@/lib/service-checklists";
import { groupBySection } from "@/lib/checklist-outline";
import { PageInfoButton } from "@/components/shared/page-info-button";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { AddStarterChecklistsButton } from "@/components/admin/add-starter-checklists-button";
import { requireChecklistManager } from "./access";

// docs/service-checklists-plan.md, Phase 1: the checklist of tasks for each
// service, kept here and added to a client's workspace from Client workspaces.
export default async function ServiceChecklistsPage() {
  await requireChecklistManager();
  const templates = await listChecklistTemplates({ includeInactive: true });

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5">
          <h1 className="text-2xl font-semibold">Service checklists</h1>
          <PageInfoButton title="Service checklists">
            <p>The tasks your team does for each service, written once and reused for every client.</p>
            <p>
              Add one to a client from <b>Client workspaces</b>: it becomes a project in the client&apos;s own workspace, one task per item, which the
              client can follow as it&apos;s completed.
            </p>
          </PageInfoButton>
        </div>
        <div className="flex gap-2">
          <AddStarterChecklistsButton />
          <Button render={<Link href="/admin/service-checklists/new" />} nativeButton={false}>
            <Plus className="size-4" /> New checklist
          </Button>
        </div>
      </div>

      {templates.length === 0 ? (
        <div className="flex flex-col items-center gap-3 rounded-lg border border-dashed px-6 py-12 text-center">
          <p className="font-medium">No service checklists yet</p>
          <p className="max-w-md text-sm text-muted-foreground">Start with the CILA Step I and Step II application checklists, or write your own.</p>
          <AddStarterChecklistsButton variant="default" />
        </div>
      ) : (
        <div className="grid gap-4 md:grid-cols-2">
          {templates.map((t) => {
            const sections = groupBySection(t.items).filter((g) => g.section);
            return (
              <Link key={t.id} href={`/admin/service-checklists/${t.id}`}>
                <Card className="h-full transition-colors hover:bg-muted/40">
                  <CardHeader>
                    <CardTitle className="flex items-center gap-2">
                      {t.name}
                      {!t.active && <Badge variant="outline">Inactive</Badge>}
                    </CardTitle>
                  </CardHeader>
                  <CardContent className="space-y-1 text-sm text-muted-foreground">
                    {t.description && <p>{t.description}</p>}
                    <p className="tabular-nums">
                      {t.items.length} items
                      {t.folders.length > 0 && ` · ${t.folders.length} folder${t.folders.length === 1 ? "" : "s"}`}
                      {sections.length > 0 && ` · ${sections.map((s) => `${s.section} (${s.rows.length})`).join(", ")}`}
                    </p>
                  </CardContent>
                </Card>
              </Link>
            );
          })}
        </div>
      )}
    </div>
  );
}
