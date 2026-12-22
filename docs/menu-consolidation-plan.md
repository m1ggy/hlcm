# Parent workspace menu consolidation — plan

Drafted 2026-12-18, to follow the client weekly report (docs/client-weekly-report-plan.md). Nothing built yet.

Scope: only the **parent (main) workspace's** sidebar, the `else` branch in `src/components/app-sidebar-nav.tsx`. Menus for tasks-only client workspaces, caregivers and clients are left as they are.

---

## Today (manager/admin with every feature on): 21 items in 6 sections

| Section | Items |
|---|---|
| — | Calendar |
| Licensing | Projects, Applications, Clients, My Tasks, Leads |
| Tasks | Projects & tasks, Client workspaces, End of day, Staff guide |
| General | Forms *(a section with one item)* |
| Time & billing | Time, Team activity, My activity, Desktop app, Time Tracking, Invoices, Payroll, Reports |
| Workspace | Settings, Admin |

Problems:
- **Two "Projects"** (`/projects` for licensing, `/work` for projects & tasks) and **three "my tasks"** (`/tasks` for licensing, `/work/my` for projects, `/client-work` for client workspaces). Staff have to know which system a task lives in before they can find it.
- **Four time items**: Time (attendance clock), Time Tracking (task timers), My activity, Desktop app. All are one subject: "my time".
- **Team activity** sits under billing but is a manager report.
- **Forms** fills a whole section by itself.
- **Staff guide** is reference material, yet it takes a main slot.
- The new client weekly reports need a home. Without this cleanup, that would make item 22.

---

## Proposed: 12 items in 4 sections

| Section | Items | What's merged in |
|---|---|---|
| — | **Calendar**, **My tasks**, **End of day** | My tasks = `/tasks` + `/work/my` + `/client-work` as tabs |
| Clients | **Clients**, **Applications**, **Leads**, **Forms**, **Client workspaces** | Licensing Projects becomes a filter/tab inside Applications (M2); Forms moves here |
| Work | **Projects** | `/work` (projects & tasks) |
| Time & money | **Time**, **Invoices**, **Payroll**, **Reports** | Time = Clock / Task timers / My activity / Desktop app tabs; Reports gains Client weekly reports and Team activity |
| Footer | **Settings**, **Admin**, **Help** | Staff guide and handbook move into Help |

A plain staff member (no invoices or payroll, monitoring off) goes from about 15 items to 10.

### Each merge

**1. My tasks: one page, tabs by source**
- `/tasks` becomes the page, with tabs **All · Licensing · Projects · Client workspaces**. Each tab shows only if the person has tasks of that kind or the feature is on (`showClientWork`).
- **All** is a combined due-date list: overdue, today, this week, later. Each row has a source chip ("Licensing · Smith Home Care", "Acme workspace"). This reuses the existing loaders; the three tables stay as they are under their own tabs.
- `/work/my` and `/client-work` stay working: they redirect to `/tasks?tab=projects` and `/tasks?tab=client`, and `also:` keeps the menu item highlighted.
- Client workspaces' "My tasks" tab then links to My tasks, or is removed (M3).

**2. Licensing Projects: inside Applications (M2)**
- `/projects` groups clients and applications by project. Recommended: a **Project** filter/grouping on Applications plus a "Projects" tab there. `/projects` redirects to it.
- Alternative: keep it as its own item under Clients.

**3. Time: one item, tabs**
- `/time` tabs: **Clock** (today's page) · **Task timers** (`/time-tracking`) · **My activity** (`/time/activity`, only when monitoring tracks you) · **Desktop app** (`/time/app`, same condition).
- `/time-tracking` keeps working as a redirect or as the tab's own route. The second option is simpler: each tab stays its own route, with a shared tab header like `ClientWorkspacesHeader`.

**4. Reports: the reporting hub**
- `/reports` tabs: **Services & clients** (today's page) · **Client weekly reports** (new; the batch list from the weekly report plan) · **Team activity** (`/admin/activity`, OWNER/DEVELOPER with monitoring on) · later EOD/team week exports if wanted.
- This changes where the client weekly report plan put the batch list: Reports instead of a Client workspaces tab (M1). The Client workspaces Progress tab gets a "Weekly reports →" link. The client page button stays.

**5. Forms: under Clients.** Intake is the main use. This removes the one-item General section.

**6. Help: in the footer.** Staff guide (`/staff-guide`) and the handbook go in a small "Help" item or user-menu entry next to Settings. The product tour's "Restart tour" can live there too.

### Shared pieces
- **`PageTabs` component**: generalise `src/components/workspaces/client-workspaces-tabs.tsx` (heading + underline tabs + info button, per-tab role checks). Use it for My tasks, Time, Reports, Client workspaces and Applications.
- **Every old URL keeps working**: tabs are real routes or `?tab=`, and removed pages redirect. Bookmarks, emails and notifications that link to `/time-tracking`, `/work/my`, `/client-work` or `/projects` must still land somewhere sensible. Grep the email and notification templates.
- **Menu highlighting**: the `also:` lists cover the merged routes, and the existing longest-match logic handles the rest.
- **Product tour** (`src/components/tour/product-tour.tsx`, 20 `nav-*` steps): remove the steps for merged items, and add one step per tab bar ("Your tasks from everywhere are here").
- **Docs**: update the handbook and `docs/staff-guide.md` wording ("open Time Tracking" → "Time → Task timers").
- **Role gating stays the same**: no page becomes visible to anyone who couldn't see it before. A tab is hidden exactly when the item was hidden.

---

## Phases
1. `PageTabs` + **Time** merge + **Reports** hub tabs (Team activity moves). Low risk: the pages don't change, only the way in. *½ day.*
2. **Client weekly reports** built straight into the Reports tab (weekly report plan, phases 1–3).
3. **My tasks** merge with the combined "All" tab. *1 day*; this is the only part with new data work.
4. **Projects into Applications**, Forms moves, **Help** footer, tour + handbook updates. *½ day.*

Screenshots before and after go in `screenshots/menu-consolidation/`.

---

## Decisions needed
- **M1. — Done 2026-12-22:** client weekly reports live under Reports, as a tab (built with the report's phase 3).
- **M2.** Licensing Projects: fold into Applications (recommended) or keep as its own item?
- **M3.** My tasks: one combined page with an "All" tab (recommended), or tabs only?
- **M4.** End of day at the top, as a daily action (recommended), or under Work?
- **M5.** Staff guide in the footer "Help" (recommended), or keep it in the main menu?
