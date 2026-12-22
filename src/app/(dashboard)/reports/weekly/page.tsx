import Link from "next/link";
import { notFound } from "next/navigation";
import { Download, ExternalLink, Link2 } from "lucide-react";
import { auth } from "@/auth";
import { listWeeklyReports } from "@/lib/client-weekly-report-export";
import { canSeeWeeklyReports } from "@/lib/client-weekly-report-access";
import { weekLabel } from "@/lib/client-weekly-report-pdf";
import { addDays } from "@/lib/work-summary";
import { PageInfoButton } from "@/components/shared/page-info-button";
import { ReportsTabs } from "@/components/reports/reports-tabs";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";

const SELECT_CLASS =
  "h-8 rounded-lg border border-input bg-transparent px-2.5 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 dark:bg-input/30";

// Reports → Client weekly reports (docs/client-weekly-report-plan.md,
// Phase 3): every client with an active application or a linked client
// workspace, the chosen week's numbers, each one's PDF, and "Download all".
export default async function WeeklyReportsPage({ searchParams }: { searchParams: Promise<{ week?: string }> }) {
  const session = await auth();
  if (!session?.user || !canSeeWeeklyReports(session.user.role)) notFound();
  const { week } = await searchParams;
  const { monday, weeks, rows, unlinked } = await listWeeklyReports(week ?? null);
  const label = (w: string) => weekLabel(w, addDays(w, 6));
  const active = rows.filter((r) => !r.quiet);
  const pdf = (clientId: string) => `/api/clients/${clientId}/weekly-report?week=${monday}`;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5">
          <h1 className="text-2xl font-semibold">Reports</h1>
          <PageInfoButton title="Client weekly reports">
            <p>
              One PDF per client for a week, Monday to Sunday: their applications, the work done (from end-of-day reports and their
              workspace), checklist progress, correspondence, and what&apos;s coming up.
            </p>
            <p>Only items marked visible to the client go in, so a report can be sent as it is.</p>
            <p>Download all gives a zip with one PDF for each client who had activity that week.</p>
          </PageInfoButton>
        </div>
        {active.length > 0 ? (
          <Button size="sm" nativeButton={false} render={<a href={`/api/reports/weekly?week=${monday}`} />}>
            <Download className="size-3.5" /> Download all ({active.length})
          </Button>
        ) : (
          <Button size="sm" disabled>
            <Download className="size-3.5" /> Download all
          </Button>
        )}
      </div>
      <ReportsTabs current="weekly" />

      <form method="GET" className="flex flex-wrap items-center gap-2">
        <label className="flex items-center gap-2 text-sm">
          Week
          <select name="week" defaultValue={monday} className={SELECT_CLASS} aria-label="Week">
            {weeks.map((w, i) => (
              <option key={w} value={w}>
                {label(w)}
                {i === 0 ? " (last week)" : i === weeks.length - 1 ? " (this week so far)" : ""}
              </option>
            ))}
          </select>
        </label>
        <Button type="submit" size="sm" variant="outline">
          Show
        </Button>
        <span className="text-sm text-muted-foreground">
          {active.length} of {rows.length} clients had activity
        </span>
      </form>

      <Card>
        <CardContent className="px-0">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="pl-4">Client</TableHead>
                <TableHead>Workspace</TableHead>
                <TableHead className="text-right">Completed</TableHead>
                <TableHead className="text-right">Updates</TableHead>
                <TableHead className="text-right">Emails &amp; letters</TableHead>
                <TableHead className="text-right">Files</TableHead>
                <TableHead className="pr-4 text-right">Report</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.length === 0 && (
                <TableRow>
                  <TableCell colSpan={7} className="py-8 text-center text-muted-foreground">
                    No clients with an active application or a linked workspace.
                  </TableCell>
                </TableRow>
              )}
              {rows.map((r) => (
                <TableRow key={r.clientId} className={r.quiet ? "text-muted-foreground" : undefined}>
                  <TableCell className="pl-4">
                    <Link href={`/clients/${r.clientId}`} className="font-medium hover:underline">
                      {r.name}
                    </Link>
                    {r.quiet && (
                      <Badge variant="outline" className="ml-2">
                        No activity
                      </Badge>
                    )}
                  </TableCell>
                  <TableCell>{r.workspaces.length ? r.workspaces.join(", ") : <span className="text-muted-foreground">—</span>}</TableCell>
                  <TableCell className="text-right tabular-nums">{r.totals.completed}</TableCell>
                  <TableCell className="text-right tabular-nums">{r.totals.updates}</TableCell>
                  <TableCell className="text-right tabular-nums">{r.totals.correspondenceIn + r.totals.correspondenceOut}</TableCell>
                  <TableCell className="text-right tabular-nums">{r.totals.files}</TableCell>
                  <TableCell className="pr-4 text-right">
                    <div className="flex justify-end gap-1">
                      <Button size="xs" variant="ghost" nativeButton={false} render={<a href={`${pdf(r.clientId)}&inline=1`} target="_blank" rel="noopener noreferrer" />}>
                        <ExternalLink className="size-3" /> Open
                      </Button>
                      <Button size="xs" variant="ghost" nativeButton={false} render={<a href={pdf(r.clientId)} />}>
                        <Download className="size-3" /> PDF
                      </Button>
                    </div>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      {unlinked.length > 0 && (
        <Card>
          <CardContent className="space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="font-medium">Workspaces not linked to a client ({unlinked.length})</h2>
                <p className="text-sm text-muted-foreground">
                  Their tasks and checklists can&apos;t go into a weekly report until the workspace is linked to its client record.
                </p>
              </div>
              <Button size="sm" variant="outline" nativeButton={false} render={<Link href="/client-workspaces" />}>
                <Link2 className="size-3.5" /> Link in Client workspaces
              </Button>
            </div>
            <p className="text-sm">{unlinked.map((w) => w.name).join(" · ")}</p>
          </CardContent>
        </Card>
      )}
    </div>
  );
}
