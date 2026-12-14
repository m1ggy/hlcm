"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import type { LucideIcon } from "lucide-react";
import { CalendarRange, LayoutList, KanbanSquare, CalendarDays, Building2, FolderKanban, Users, ClipboardList, UserCog, CheckSquare, Clock, Timer, Receipt, Settings, Inbox, MapPin, CalendarCheck, BarChart3, Sun, Wallet, NotebookPen, BookMarked, HeartHandshake, FolderOpen, MonitorSmartphone, Activity, Download } from "lucide-react";
import {
  SidebarGroup,
  SidebarGroupLabel,
  SidebarMenu,
  SidebarMenuBadge,
  SidebarMenuButton,
  SidebarMenuItem,
} from "@/components/ui/sidebar";

type NavLink = { href: string; label: string; icon: LucideIcon; tour: string; /** Other pages it stays highlighted on. */ also?: string[] };
type NavGroup = { label?: string; links: NavLink[] };

// The main workspace's menu, in sections so licensing work, the general
// projects-and-tasks tool and workspace settings don't run together.
const LICENSING: NavLink[] = [
  { href: "/projects", label: "Projects", icon: FolderKanban, tour: "nav-projects" },
  { href: "/applications", label: "Applications", icon: ClipboardList, tour: "nav-applications" },
  { href: "/clients", label: "Clients", icon: Users, tour: "nav-clients" },
  { href: "/tasks", label: "My Tasks", icon: CheckSquare, tour: "nav-tasks" },
  { href: "/leads", label: "Leads", icon: CalendarCheck, tour: "nav-leads" },
];

// Everything with a date, across licensing and projects (docs/calendar-plan.md).
const CALENDAR_LINK: NavLink = { href: "/calendar", label: "Calendar", icon: CalendarRange, tour: "nav-calendar" };

// Not tied to licensing: forms serve intake, reports, applications and more
// (docs/forms-plan.md).
const GENERAL: NavLink[] = [{ href: "/intake", label: "Forms", icon: Inbox, tour: "nav-form-submissions" }];

// Caregiver-restricted set — no Projects/Applications/Time/Invoices/Admin,
// same scope the role is limited to everywhere else (see src/lib/rbac.ts,
// src/lib/actions/clients.ts, src/lib/actions/care-recipients.ts). Today
// first: it's their home screen. Clients only when they actually have any
// (it's derived from licensing tasks most hands-on caregivers never get).
const CAREGIVER_LINKS: NavLink[] = [
  { href: "/today", label: "Today", icon: Sun, tour: "nav-today" },
  { href: "/care-recipients", label: "My Recipients", icon: MapPin, tour: "nav-recipients" },
  { href: "/hours", label: "My Hours", icon: Clock, tour: "nav-hours" },
  { href: "/tasks", label: "My Tasks", icon: CheckSquare, tour: "nav-tasks" },
  { href: "/clients", label: "Clients", icon: Users, tour: "nav-clients" },
  { href: "/account", label: "Settings", icon: Settings, tour: "nav-settings" },
];

// A caregiver in a care agency's tasks-only workspace (docs/client-care-plan.md):
// the people they visit are "clients" there, and there are no licensing tasks.
const TASKS_CAREGIVER_LINKS: NavLink[] = [
  { href: "/today", label: "Today", icon: Sun, tour: "nav-today" },
  { href: "/care-recipients", label: "My Clients", icon: MapPin, tour: "nav-recipients" },
  { href: "/hours", label: "My Hours", icon: Clock, tour: "nav-hours" },
  { href: "/account", label: "Settings", icon: Settings, tour: "nav-settings" },
];

export function AppSidebarNav({
  isAdmin,
  canManageInvoices,
  canViewPayroll = false,
  isCaregiver,
  showCaregiverClients = true,
  showClientWorkspaces = false,
  isTasksWorkspace = false,
  showCare = false,
  isWorkTeam = false,
  showClientWork = false,
  newSubmissions = 0,
  showForms = false,
  showFiles = false,
  showTeamActivity = false,
  showMyActivity = false,
}: {
  isAdmin: boolean;
  canManageInvoices: boolean;
  canViewPayroll?: boolean;
  isCaregiver: boolean;
  showCaregiverClients?: boolean;
  /** A managing company's admins and account managers (src/lib/workspace-assignments.ts). */
  showClientWorkspaces?: boolean;
  /** A client company's tasks-only workspace: no licensing pages. */
  isTasksWorkspace?: boolean;
  /** Clients and caregivers in a tasks-only workspace, for the office side (docs/client-care-plan.md). */
  showCare?: boolean;
  /** On the team side of a tasks-only workspace (a managing company's assigned staff). */
  isWorkTeam?: boolean;
  /** Assigned to client workspaces: "Client work", my tasks in all of them (workspace tasks Phase 5). */
  showClientWork?: boolean;
  /** New form submissions waiting, shown on the Forms link. */
  newSubmissions?: number;
  /** Forms in a tasks-only workspace: its own forms and submissions. */
  showForms?: boolean;
  /** A tasks-only workspace's file library (src/lib/workspace-library.ts). */
  showFiles?: boolean;
  /** Activity monitoring is on and this is the OWNER or a DEVELOPER: everyone's activity. */
  showTeamActivity?: boolean;
  /** Activity monitoring is on and this person is tracked here: their own activity. */
  showMyActivity?: boolean;
}) {
  const activity: NavLink[] = [];
  if (showTeamActivity) activity.push({ href: "/admin/activity", label: "Team activity", icon: Activity, tour: "nav-team-activity" });
  if (showMyActivity) {
    activity.push({ href: "/time/activity", label: "My activity", icon: MonitorSmartphone, tour: "nav-my-activity" });
    activity.push({ href: "/time/app", label: "Desktop app", icon: Download, tour: "nav-desktop-app" });
  }
  const pathname = usePathname();

  let groups: NavGroup[];
  if (isTasksWorkspace && isCaregiver) {
    groups = [{ links: TASKS_CAREGIVER_LINKS }];
  } else if (isTasksWorkspace) {
    const links: NavLink[] = [
      { href: "/work/summary", label: "This week", icon: CalendarDays, tour: "nav-work-summary" },
      { href: "/work", label: "Projects", icon: LayoutList, tour: "nav-work" },
      ...(isWorkTeam ? [{ href: "/work/my", label: "My tasks", icon: CheckSquare, tour: "nav-work-my" }] : []),
      // docs/calendar-plan.md — the team's project tasks by date.
      ...(isWorkTeam ? [CALENDAR_LINK] : []),
      // Our staff guide (docs/staff-guide.md) — for our team here, never the client's people.
      ...(isWorkTeam ? [{ href: "/staff-guide", label: "Staff guide", icon: BookMarked, tour: "nav-staff-guide" }] : []),
    ];
    const general: NavLink[] = [];
    if (showForms) general.push(...GENERAL);
    // The company's own documents, separate from task attachments (docs/file-management-plan.md).
    if (showFiles) general.push({ href: "/files", label: "Files", icon: FolderOpen, tour: "nav-files" });
    // The client company's own staff clock in here (docs/activity-monitoring-plan.md);
    // the managing company's team clocks in at home.
    if (!isWorkTeam) general.push({ href: "/time", label: "Time", icon: Clock, tour: "nav-time" });
    general.push(...activity);
    general.push({ href: "/account", label: "Settings", icon: Settings, tour: "nav-settings" });
    if (isAdmin) general.push({ href: "/admin/users", label: "Users", icon: UserCog, tour: "nav-admin" });
    const care: NavLink[] = [
      { href: "/care-recipients", label: "Clients", icon: Users, tour: "nav-care-clients" },
      { href: "/caregivers", label: "Caregivers", icon: HeartHandshake, tour: "nav-caregivers" },
    ];
    groups = [{ links }, ...(showCare ? [{ label: "Care", links: care }] : []), { label: "Workspace", links: general }];
  } else if (isCaregiver) {
    groups = [{ links: showCaregiverClients ? CAREGIVER_LINKS : CAREGIVER_LINKS.filter((l) => l.href !== "/clients") }];
  } else {
    // Projects and tasks (docs/workspace-tasks-plan.md): general work, not licensing.
    const tasks: NavLink[] = [{ href: "/work", label: "Projects & tasks", icon: KanbanSquare, tour: "nav-work" }];
    // One way into client workspaces (docs/service-checklists-plan.md): its
    // page has tabs for the workspaces themselves, progress and my tasks there.
    if (showClientWorkspaces || showClientWork) {
      tasks.push({
        href: showClientWorkspaces ? "/client-workspaces" : "/client-work",
        label: "Client workspaces",
        icon: Building2,
        tour: "nav-client-workspaces",
        also: ["/client-workspaces", "/client-work"],
      });
    }
    // End-of-day reports (docs/client-portal-eod-plan.md, Phase C).
    tasks.push({ href: "/eod", label: "End of day", icon: NotebookPen, tour: "nav-eod" });
    // The staff guide to client workspaces, tasks and EOD (docs/staff-guide.md).
    tasks.push({ href: "/staff-guide", label: "Staff guide", icon: BookMarked, tour: "nav-staff-guide" });

    const money: NavLink[] = [
      { href: "/time", label: "Time", icon: Clock, tour: "nav-time" },
      { href: "/time-tracking", label: "Time Tracking", icon: Timer, tour: "nav-time-tracking" },
    ];
    if (canManageInvoices) money.push({ href: "/invoices", label: "Invoices", icon: Receipt, tour: "nav-invoices" });
    if (canViewPayroll) money.push({ href: "/payroll", label: "Payroll", icon: Wallet, tour: "nav-payroll" });
    money.push({ href: "/reports", label: "Reports", icon: BarChart3, tour: "nav-reports" });
    money.splice(1, 0, ...activity);

    const general: NavLink[] = [];
    general.push({ href: "/account", label: "Settings", icon: Settings, tour: "nav-settings" });
    if (isAdmin) general.push({ href: "/admin", label: "Admin", icon: UserCog, tour: "nav-admin" });

    groups = [
      { links: [CALENDAR_LINK] },
      { label: "Licensing", links: LICENSING },
      { label: "Tasks", links: tasks },
      { label: "General", links: GENERAL },
      { label: "Time & billing", links: money },
      { label: "Workspace", links: general },
    ];
  }

  // The longest matching link is the active one, across every section.
  const all = groups.flatMap((g) => g.links);
  const matches = (href: string) => pathname === href || pathname.startsWith(`${href}/`);
  const activeHref = all
    .flatMap((l) => [l.href, ...(l.also ?? [])].filter(matches).map((m) => ({ href: l.href, length: m.length })))
    .sort((a, b) => b.length - a.length)[0]?.href;

  return (
    <>
      {groups.map((group, i) => (
        <SidebarGroup key={group.label ?? i} className="px-0 py-1">
          {group.label && <SidebarGroupLabel>{group.label}</SidebarGroupLabel>}
          <SidebarMenu>
            {group.links.map((link) => (
              <SidebarMenuItem key={link.href}>
                <SidebarMenuButton
                  isActive={activeHref === link.href}
                  // The current page: a marigold bar and icon, the logo's accent.
                  className="data-active:shadow-[inset_3px_0_0_var(--marigold)] data-active:[&_svg]:text-marigold"
                  render={<Link href={link.href} data-tour={link.tour} />}
                >
                  <link.icon />
                  <span>{link.label}</span>
                </SidebarMenuButton>
                {link.href === "/intake" && newSubmissions > 0 && <SidebarMenuBadge aria-label={`${newSubmissions} new`} className="rounded-full bg-marigold font-semibold text-on-marigold peer-hover/menu-button:text-on-marigold peer-data-active/menu-button:text-on-marigold">{newSubmissions}</SidebarMenuBadge>}
              </SidebarMenuItem>
            ))}
          </SidebarMenu>
        </SidebarGroup>
      ))}
    </>
  );
}
