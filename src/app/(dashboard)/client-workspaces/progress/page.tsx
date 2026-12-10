import Link from "next/link";
import { notFound } from "next/navigation";
import { ChevronLeft } from "lucide-react";
import { db } from "@/lib/db";
import { blockCaregiverRoute, requireSession } from "@/lib/rbac";
import { checklistOverview } from "@/lib/service-checklists";
import { NO_MOVEMENT_WORKING_DAYS } from "@/lib/checklist-outline";
import { Card, CardContent } from "@/components/ui/card";
import { ChecklistSummaryTable } from "@/components/workspaces/checklist-summary-table";

// Client progress (docs/service-checklists-plan.md, Phase 2b): every service
// checklist across the client workspaces, for managers and up (all of them)
// and account managers (theirs). Read-only; each checklist opens its page.

function Stat({ label, value, tone }: { label: string; value: string; tone?: "bad" | "warn" }) {
  return (
    <div className="rounded-xl border bg-card px-4 py-3">
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className={`text-2xl font-semibold tabular-nums ${tone === "bad" ? "text-destructive" : tone === "warn" ? "text-amber-700 dark:text-amber-400" : ""}`}>{value}</p>
    </div>
  );
}

export default async function ClientProgressPage({ searchParams }: { searchParams: Promise<{ only?: string }> }) {
  await blockCaregiverRoute();
  const session = await requireSession();
  const actor = { userId: session.user.id, orgId: session.user.organizationId, role: session.user.role, name: session.user.name };
  const { workspaces, rows: all } = await checklistOverview(actor);
  if (workspaces.length === 0) notFound();
  const { only } = await searchParams;
  const attention = only === "attention";
  const rows = (attention ? all.filter((r) => r.overdue || r.noMovement) : all).sort(
    (a, b) => b.overdue + b.noMovement - (a.overdue + a.noMovement) || a.workspace.name.localeCompare(b.workspace.name) || a.name.localeCompare(b.name)
  );

  const clientIds = [...new Set(workspaces.map((w) => w.linkedClientId).filter((id): id is string => Boolean(id)))];
  const clients = new Map((await db.client.findMany({ where: { id: { in: clientIds } }, select: { id: true, name: true } })).map((c) => [c.id, c]));
  const clientOf = new Map(workspaces.filter((w) => w.linkedClientId && clients.has(w.linkedClientId)).map((w) => [w.id, clients.get(w.linkedClientId!)!]));
  const done = all.reduce((n, r) => n + r.done, 0);
  const total = all.reduce((n, r) => n + r.total, 0);
  const without = workspaces.filter((w) => !all.some((r) => r.workspace.id === w.id));

  return (
    <div className="space-y-6">
      <div className="space-y-2">
        <Link href="/client-workspaces" className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
          <ChevronLeft className="size-4" /> Client workspaces
        </Link>
        <h1 className="font-heading text-2xl font-semibold tracking-tight">Client progress</h1>
        <p className="text-sm text-muted-foreground">Every service checklist in the client workspaces, with what moved this week and what needs a push.</p>
      </div>

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
        <Stat label="Checklists" value={String(all.length)} />
        <Stat label="Items done" value={total ? `${Math.round((done / total) * 100)}%` : "—"} />
        <Stat label="Completed this week" value={String(all.reduce((n, r) => n + r.completedThisWeek, 0))} />
        <Stat label="Overdue items" value={String(all.reduce((n, r) => n + r.overdue, 0))} tone={all.some((r) => r.overdue) ? "bad" : undefined} />
        <Stat label={`No movement ${NO_MOVEMENT_WORKING_DAYS}+ working days`} value={String(all.reduce((n, r) => n + r.noMovement, 0))} tone={all.some((r) => r.noMovement) ? "warn" : undefined} />
      </div>

      <nav className="flex gap-1 border-b" aria-label="Filter">
        {(
          [
            [false, "All checklists", "/client-workspaces/progress"],
            [true, "Needs attention", "/client-workspaces/progress?only=attention"],
          ] as const
        ).map(([on, label, href]) => (
          <Link
            key={label}
            href={href}
            aria-current={attention === on ? "page" : undefined}
            className={`-mb-px border-b-2 px-3 py-2 text-sm font-medium ${attention === on ? "border-primary text-foreground" : "border-transparent text-muted-foreground hover:text-foreground"}`}
          >
            {label}
          </Link>
        ))}
      </nav>

      <Card>
        <CardContent className="overflow-x-auto">
          {rows.length === 0 ? (
            <p className="py-6 text-center text-sm text-muted-foreground">{attention ? "Nothing overdue or stalled." : "No checklists yet. Add one from Client workspaces."}</p>
          ) : (
            <ChecklistSummaryTable rows={rows} canFollow={new Set(workspaces.map((w) => w.id))} clientOf={clientOf} />
          )}
        </CardContent>
      </Card>
      <p className="text-xs text-muted-foreground">
        <b>No movement</b>: items that were started but have had no update, file or status change in {NO_MOVEMENT_WORKING_DAYS}+ working days. Overdue and
        stalled checklists are listed first.
        {without.length > 0 && <> Workspaces with no checklist yet: {without.map((w) => w.name).join(", ")}.</>}
      </p>
    </div>
  );
}
