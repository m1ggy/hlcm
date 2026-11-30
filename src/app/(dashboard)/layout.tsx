import Link from "next/link";
import { redirect } from "next/navigation";
import { orgAppUrl, PLATFORM_SLUG } from "@/lib/tenant-host";
import { currentOrganization } from "@/lib/db";
import { needsTermsAcceptance } from "@/lib/terms";
import { auth } from "@/auth";
import { isAdmin } from "@/lib/rbac";
import { AppSidebar } from "@/components/app-sidebar";
import { NotificationBell } from "@/components/notifications/notification-bell";
import { SearchBox } from "@/components/search-box";
import { CommandPalette } from "@/components/command-palette";
import { GlobalShortcuts } from "@/components/global-shortcuts";
import { SessionExpiredDialog } from "@/components/auth/session-expired-dialog";
import { ProductTour } from "@/components/tour/product-tour";
import { TimeClockWidget } from "@/components/time-clock/time-clock-widget";
import { TaskTimerWidget } from "@/components/time-clock/task-timer-widget";
import { CaregiverBottomNav } from "@/components/caregiver-bottom-nav";
import { SidebarInset, SidebarProvider, SidebarTrigger } from "@/components/ui/sidebar";
import { Button } from "@/components/ui/button";
import { BookOpen, Download } from "lucide-react";
import { getMyActiveEntry, getMyActiveBreak, getMyDesktopApp } from "@/lib/actions/time-entries";
import { getMyOpenTaskTimer, listMyRecentTimerTasks } from "@/lib/actions/task-time-entries";
import { listMyTaskOptions } from "@/lib/actions/tasks";
import { listMyStartableRecipients, getMyCurrentVisitRecipientId } from "@/lib/actions/visits";
import { hasCare } from "@/lib/workspace-kind";

export default async function DashboardLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const session = await auth();
  // The platform org has no CRM of its own — its admins use the console.
  if (session?.user?.orgSlug === PLATFORM_SLUG) redirect("/platform");
  const org = await currentOrganization();
  // The client portal is retired (licensing clients get a share link per
  // application instead); a leftover CLIENT account in a full workspace sees
  // a note. A tasks-only workspace's client users stay here.
  if (session?.user?.role === "CLIENT" && org.kind !== "TASKS") redirect("/no-access");
  // Until the owner accepts the platform's terms (src/lib/terms.ts), the
  // workspace can't be used — except by support, who may be there to help.
  if (!session?.user?.isSupport && needsTermsAcceptance(org)) redirect("/accept-terms");
  const isCaregiver = session?.user?.role === "CAREGIVER";
  // In a client's tasks-only workspace the managing company's assigned team
  // has no shift clock (shifts and payroll belong to their home workspace)
  // but times its work; the client's own staff get the shift clock and no
  // task timer. A care agency's own caregivers (docs/client-care-plan.md)
  // run visits with the clock.
  const tasksWorkspace = org.kind === "TASKS";
  const careVisits = isCaregiver && hasCare(org);
  const onWorkTeam = Boolean(session?.user?.isAssigned) || session?.user?.role === "DEVELOPER";
  // A client workspace's own staff (not the managing company's assigned
  // team, who clock in at home) have the shift clock here too, so activity
  // monitoring can cover them (docs/activity-monitoring-plan.md).
  const ownStaff =
    !isCaregiver && !session?.user?.isAssigned && !session?.user?.isSupport && session?.user?.role !== "CLIENT" && session?.user?.role !== "DEVELOPER";
  const showShiftClock = !tasksWorkspace || careVisits || ownStaff;
  const showTaskTimer = (!tasksWorkspace || onWorkTeam) && !(tasksWorkspace && isCaregiver);
  const [activeEntry, activeBreak, careRecipients, visitRecipientId, openTimer, myTasks, recentTimerTasks, desktopApp] = await Promise.all([
    getMyActiveEntry(),
    getMyActiveBreak(),
    careVisits ? listMyStartableRecipients() : Promise.resolve([]),
    careVisits ? getMyCurrentVisitRecipientId() : Promise.resolve(null),
    getMyOpenTaskTimer(),
    listMyTaskOptions(),
    listMyRecentTimerTasks(5),
    getMyDesktopApp(),
  ]);

  return (
    <SidebarProvider>
      <AppSidebar />
      <SidebarInset>
        {session?.user?.isSupport && (
          <div role="status" data-print-hide className="border-b border-amber-300 bg-amber-50 px-4 py-2 text-sm text-amber-900 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-100">
            You&apos;re in {org.name} as a platform admin. Everything you do is recorded in its audit log, which its owners can see.{" "}
            <a href={`${orgAppUrl(PLATFORM_SLUG)}/platform`} className="font-medium underline">
              Back to the console
            </a>
          </div>
        )}
        <header data-print-hide className="flex flex-wrap items-center justify-between gap-x-2 gap-y-2 border-b px-4 py-3">
          <div className="flex min-w-0 flex-1 items-center gap-3">
            <SidebarTrigger />
            {/* Nothing for a caregiver to search in a care agency's tasks-only workspace. */}
            {!(tasksWorkspace && isCaregiver) && <SearchBox />}
          </div>
          <div className="flex flex-wrap items-center justify-end gap-1">
            {showShiftClock && (
              <TimeClockWidget
                // Remount whenever the server-side clock state changes — the
                // widget seeds its state from these props once, so without
                // this a clock-in from the Today page would leave the header
                // showing "Clock in".
                key={`${activeEntry?.id ?? "-"}:${activeBreak?.id ?? "-"}`}
                initialClockIn={activeEntry ? activeEntry.clockIn.toISOString() : null}
                initialBreakStart={activeBreak ? activeBreak.breakStart.toISOString() : null}
                initialCareRecipientId={visitRecipientId}
                isCaregiver={isCaregiver}
                careRecipients={careRecipients}
                desktopClockRequired={desktopApp.clockRequired}
                desktopOpensBreakLink={desktopApp.opensBreakLink}
              />
            )}
            {showTaskTimer && (
              <TaskTimerWidget
                // Remounts when the server's open timer changes (e.g. started
                // from the Time tracking page's bar), so both stay in sync.
                key={`${openTimer?.id ?? "idle"}:${openTimer?.description ?? ""}`}
                initialTaskId={openTimer?.taskId ?? null}
                initialTaskLabel={
                  openTimer?.task?.label ??
                  (openTimer?.workTask ? `${openTimer.workTask.title}${openTimer.workspaceName ? ` · ${openTimer.workspaceName}` : ""}` : null)
                }
                initialStartedAt={openTimer ? openTimer.startedAt.toISOString() : null}
                initialDescription={openTimer?.description ?? null}
                tasks={myTasks}
                recentTaskIds={recentTimerTasks.map((t) => t.id)}
              />
            )}
            {/* Tracked here but no connected desktop app yet: a way to the
                download page. Hidden on phones, where it can't be installed. */}
            {desktopApp.needsApp && (
              <Button variant="outline" size="sm" className="hidden md:inline-flex" nativeButton={false} render={<Link href="/time/app" />}>
                <Download className="size-3.5" /> Get the desktop app
              </Button>
            )}
            <Button
              variant="ghost"
              size="sm"
              nativeButton={false}
              data-tour="handbook-link"
              render={<a href="/handbook" target="_blank" rel="noopener noreferrer" />}
            >
              <BookOpen className="size-3.5" /> <span className="hidden sm:inline">Handbook</span>
            </Button>
            <div className="hidden sm:block">
              <ProductTour
                role={session?.user?.role}
                tasksSide={tasksWorkspace && !isCaregiver ? (onWorkTeam ? "team" : "client") : undefined}
                tasksWorkspace={tasksWorkspace}
              />
            </div>
            <NotificationBell />
          </div>
        </header>
        {/* Extra bottom padding on phones keeps content clear of the caregiver tab bar. */}
        <main className={`w-full min-w-0 flex-1 px-4 py-6 md:px-6 print:p-0 ${isCaregiver ? "pb-24 md:pb-6" : ""}`}>{children}</main>
        {isCaregiver && <CaregiverBottomNav tasksWorkspace={tasksWorkspace} />}
      </SidebarInset>
      <CommandPalette isAdmin={isAdmin(session?.user?.role)} />
      <GlobalShortcuts />
      <SessionExpiredDialog />
    </SidebarProvider>
  );
}
