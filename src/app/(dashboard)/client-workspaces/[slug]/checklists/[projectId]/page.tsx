import Link from "next/link";
import { notFound } from "next/navigation";
import { ChevronLeft } from "lucide-react";
import { blockCaregiverRoute, requireSession } from "@/lib/rbac";
import { getWorkspaceChecklist } from "@/lib/service-checklists";
import { UserFacingError } from "@/lib/user-facing-error";
import { switchingAvailable } from "@/lib/workspace-switch";
import { ChecklistProgress, ChecklistTable } from "@/components/work/checklist-table";
import { OpenInWorkspace } from "@/components/workspaces/open-in-workspace";

// A client workspace's service checklist, read from the managing company
// (docs/service-checklists-plan.md): where named completion notices land.
// Read-only here; the team works on it inside the client's workspace.
export default async function WorkspaceChecklistPage({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string; projectId: string }>;
  searchParams: Promise<{ task?: string }>;
}) {
  await blockCaregiverRoute();
  const session = await requireSession();
  const [{ slug, projectId }, { task }] = await Promise.all([params, searchParams]);
  const actor = { userId: session.user.id, orgId: session.user.organizationId, role: session.user.role, name: session.user.name };
  let data;
  try {
    data = await getWorkspaceChecklist(actor, slug, projectId);
  } catch (error) {
    if (error instanceof UserFacingError) notFound();
    throw error;
  }
  if (!data) notFound();
  const { org, project, rows, today, canOpen } = data;

  return (
    <div className="space-y-6">
      <div className="space-y-3">
        <Link href={`/client-workspaces?w=${org.slug}`} className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
          <ChevronLeft className="size-4" /> {org.name}
        </Link>
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="min-w-0 flex-1 space-y-1">
            <p className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">{org.name} · Service checklist</p>
            <h1 className="font-heading text-2xl font-semibold tracking-tight">{project.name}</h1>
            {project.description && <p className="max-w-prose text-sm text-muted-foreground">{project.description}</p>}
            <ChecklistProgress rows={rows} className="pt-2" />
          </div>
          {canOpen && switchingAvailable() && (
            <OpenInWorkspace slug={org.slug} path={`/work/projects/${project.id}${task ? `?task=${task}` : ""}`} className="w-auto rounded-md border px-3 py-1.5 text-sm font-medium hover:bg-muted">
              Open in {org.name}
            </OpenInWorkspace>
          )}
        </div>
      </div>
      <ChecklistTable rows={rows} today={today} editable={false} projectClientVisible highlightId={task ?? null} />
      {!canOpen && <p className="text-xs text-muted-foreground">You&apos;re not assigned to {org.name}, so this is read-only. Assign yourself on Client workspaces to work on it.</p>}
    </div>
  );
}
