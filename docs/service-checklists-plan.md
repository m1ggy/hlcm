# Service checklists in client workspaces, named completion notices

Planned 2026-12-09. Source: the boss's messages (below) and the sample
checklist `docs/CILA Step II application Requirements rev July 2025_2638.pdf`.
Target: Phase 1 live by Friday 2026-12-11.

## Status (2026-12-10)

Phase 1 is built and on main: Admin → Service checklists (templates
edited in a form of sections and task rows since 2026-12-11; the starters stay
a text outline in code), "Add starter checklists" = CILA Step II from the PDF
and CILA Step I from the team's spreadsheet), "Add checklist" on Client
workspaces, the Checklist tab on such projects (in the client workspace, the
team edits; the client sees it read-only), a read-only copy for CTK at
/client-workspaces/<slug>/checklists/<id>, and named completion notices
(`WORK_TASK_COMPLETED`). Tests: `tests/service-checklists.test.ts`. Local
demo: `npx tsx scripts/seed-checklist-demo.ts`, then run the dev server with
`ROOT_DOMAIN=localhost`.

Choices made while building:
- Completion notices only for tasks in checklist projects (not every client
  task), FYI tier: bell + evening digest, no email per item.
- Whoever adds a checklist must be assigned to that workspace (it's created
  as their linked account there).
- "Add checklist" from inside the client workspace isn't built; it's on
  Client workspaces in CTK only.

Phase 2a is built (not yet committed): End of day → Team now opens on a
**Progress** view (per person for the day: report status, completed / moved
/ updates / files counted from task activity in CTK and every client
workspace, clients worked on, repeated EOD lines, workload now, last
activity; filter by client workspace and "only people who need a look"),
with the old table as **Reports** and a **Week** view (people × Mon–Sun,
on time vs late, reports submitted, CSV/XLSX at
`/api/export/team-week?date=&format=`). Click a person for their day:
`/eod/team/person/<id>?date=` (timeline, report, repeated lines, open work).
Code: `src/lib/team-updates.ts`; tests: `tests/team-updates.test.ts`.

Choices made for 2a:
- Activity is read live from WorkTaskActivity in each workspace (linked
  accounts mapped back to the home person, ended assignments included so
  past work still counts) plus licensing Task status changes from the audit
  log. No new tables.
- "No progress" = expected to report but nothing completed, moved or
  updated that day. "Repeated" = a line also on their previous report
  (same task, or same words) whose task status didn't change. Either one
  shades the row and lists it first.
- Workload = open tasks assigned to them now (current assignments only):
  open, overdue (due before today), due in the next 7 days.
- Managers and up only (OWNER/ADMIN/MANAGER/DEVELOPER, same as the EOD
  team page); account managers who are STAFF don't see it.

Phases 2b and 3 are built too (not yet committed):
- **Client progress** at Client workspaces → Client progress
  (`/client-workspaces/progress`): every checklist with % done, completed
  this week, overdue, "no movement" (started items with no update, file or
  status change in 3+ working days) and last update; "Needs attention"
  filter. Managers and up see every workspace, account managers theirs.
- **Workspace ↔ Client link**: `Organization.linkedClientId`, set by admins
  on Client workspaces ("Our client"). The client's page in CTK then shows
  the workspace's checklists, with "Open workspace" for people assigned there.
- **Weekly email**: the existing Monday email to the client's people
  (when the workspace has it on) gains "Your checklists": % done and the
  items finished that week, with who finished them. No new email.
- **Stuck items**: an EOD line on 3+ reports in a row with no status change
  is "stuck": flagged on the report page, the team Progress table and the
  person page, and listed in managers' 8 am digest (from the previous
  report day). 2 in a row is "repeated", as in 2a.
- **Morning digest**: each person's checklist items in client workspaces
  that are overdue or due within 3 days.
Code: `src/lib/checklist-digest.ts`, `summarizeWorkspaceChecklists` in
`src/lib/service-checklists.ts`; tests: `tests/client-progress.test.ts`.
Open question 7 (a separate 6:30 pm manager digest) was answered for now by
using the existing 8 am digest instead.

## What was asked

1. Every company gets a **checklist of tasks for each service** CTK provides
   to it, kept in a table with **Assigned to, Due date, Completion date,
   Status**. The assigned team member updates it daily.
2. **Notifications of updates and completed tasks name the team member**, so
   management can check daily accountability and use it in weekly
   performance reviews.
3. **The client can see the updated checklist**, with the completed tasks
   and the completed documents uploaded. Clients complain they don't see
   progress against the scope of work in their agreement.
4. Problem behind it: team members post the same agenda every day with no
   progress.
5. **A dashboard of every employee's updates per day** (added 2026-12-09),
   to monitor daily performance and feed the weekly performance review.

## Decisions

1. **The checklist is a project in the client's own workspace** (decided
   2026-12-09). It uses the existing Projects & tasks (`WorkProject` /
   `WorkTask`), not the licensing `Task` / `ClientService` tasks. Each client
   who should see progress gets a workspace with an owner login (platform
   console, as done for Precious Home).
2. **CTK keeps the checklist templates** in its own workspace and adds them
   to a client's workspace as a project. The CILA Step II PDF is the first
   (29 items, two sections).
3. **CTK management gets every completion, by name, in CTK**, without
   switching workspaces. Other status changes go into the evening digest.
4. Licensing applications (pipeline stage, application checklists) stay in
   CTK as they are.

## What already exists (Projects & tasks)

| Need | Today |
|---|---|
| Assigned to, due date, status | `WorkTask` assignees, `dueDate`, `WorkTaskStatus` |
| Completion date + who | `WorkTask.completedAt` / `completedById`, set when marked Done |
| Client sees it | Client side of a TASKS workspace sees client-visible projects, tasks, activity and files (never hours) |
| Documents | `FileAsset.workTaskId`: files on a task, visible to the client |
| Daily updates feed EOD | Tick a task → "What did you do?" → task update + EOD line (`task-updates-plan.md`); CTK staff do it from **Client work** without switching |
| Weekly review | `/work/summary`, by person (`summary-by-person-plan.md`) |

Gaps:
- Templates are per project (`WorkTaskTemplate.projectId`), single tasks for
  quick-add. No reusable checklist that creates a whole project.
- The project's List view isn't the boss's table (no completion-date column,
  no sections, no "12 of 29").
- **No notification on completion at all**, and work notifications go to the
  linked account *inside* the client workspace, so CTK managers only see them
  after switching in.
- CTK has no view across client workspaces except each person's own open
  tasks (Client work).
- A client workspace isn't linked to the CTK `Client` record.

## Phase 1: checklist + table + named notices (by Friday)

**Checklist templates (CTK workspace, Admin → Checklists)**
- New tables in the managing workspace: `WorkChecklistTemplate` (name,
  description, active) and `WorkChecklistItemTemplate` (template, section,
  title, description, sortOrder, defaultDueOffsetDays?).
- Admin page to add / edit / reorder items. Seed "CILA Step II application"
  from the PDF:
  - *Program descriptions* (5): individuals served; implementation strategies
    + IDHS forms IL462-4457/4455/4470; sample individual record (115.320 h);
    services and supports / PST staffing; first CILA home + BALC readiness.
  - *Policies & procedures (Rule 115)* (24): Admission (115.320) … Attachment
    A / HCBS Settings Rule policies.

**Add a checklist to a client workspace**
- From CTK's Client workspaces page (managers / account managers), or inside
  the workspace (managers): "Add checklist" → pick template → untick items not
  in this client's agreement → assign (default: the workspace's assigned
  team) → optional start date for due offsets.
- Creates a client-visible `WorkProject` named after the template, with one
  `WorkTask` per item. Sections: new `WorkTask.section` (nullable string).
  Written with the client workspace's tenant client, same pattern as
  `work-everywhere.ts`. Audited in both workspaces.

**Checklist view on a project** (new "Checklist" tab next to List / Board;
the default for projects made from a checklist)
- Table grouped by section: **Task | Assigned to | Due date | Completion date
  | Status | Files**. Header shows "12 of 29 complete" + bar.
- Team edits status / assignee / due inline; overdue in red; ticking uses
  the existing "What did you do?" dialog, so it lands on the EOD.
- Files cell: count, upload on the row, open/download.
- The client sees the same table, read-only (no internal notes, no hours).

**Named completion notices to CTK**
- On Done (and reopen) in `work-service.ts` `updateTask` / check-off: message
  `Maria Alvarez completed "Admission policy" — Precious Home · CILA Step II`.
- Delivered to **home accounts in CTK** (via the assignment's `homeUserId`,
  system client) for: CTK OWNER / ADMIN / MANAGER, and the workspace's account
  managers. Link opens the task through the workspace switch.
  New `NotificationType` `WORK_TASK_COMPLETED`.
- The client's owner gets the same notice in their workspace (on by default,
  so "clients don't see progress" is answered directly).
- Other status changes: FYI tier → evening digest.

## Phase 2a: Team updates dashboard (right after Phase 1)

The boss's daily view of every employee. Built into **End of day → Team**
(`/eod/team`), which managers already use for the day's reports, so there's
one place to check people, not two. Management + account managers only.

What it adds to that page, per person, for the chosen day:
- **What they actually did**, not just what they wrote: tasks completed,
  status changes, updates posted ("What did you do?"), files uploaded,
  comments to clients. Counted from task activity across **every client
  workspace they're assigned to plus CTK** (`WorkTaskActivity` in each
  workspace, mapped back to the home person via `User.assignedFromUserId`;
  licensing `Task` status changes from the audit log).
- Columns: **Person | EOD (Submitted / Drafting / Missing) | Completed |
  Updates | Clients worked on | Repeated items | Last activity**.
- **Repeated items**: lines on today's EOD that were also on the previous
  working day's EOD with no status change on the task. Shown as a number in
  amber, with the items listed when opened. This is the "same agenda every
  day" check.
- Click a person → their day as a timeline: time, client · project, task,
  what changed ("In progress → Done"), the update text, files. Links open the
  task (through the workspace switch for client workspaces).
- **Week view** (toggle): people × Mon–Sun grid of completed counts, with
  week totals, on-time vs late completions against due dates, and overdue
  open items. This is the weekly performance review sheet. Export to CSV.
- Filters: client / workspace, person, "only people with no progress".

Data: read-only, no new tables. Per-workspace queries with each workspace's
tenant client (same pattern as `work-everywhere.ts`); cached per day once the
day is over.

Optional: a **6:30 pm digest** to management: "Today: 9 of 11 submitted EODs;
14 tasks completed; 3 people with repeated items (Maria 2, …)".

## Phase 2b: CTK overview across workspaces (next week)

- **Client progress** page in CTK (management + account managers): one row
  per client workspace / checklist: % complete, completed this week, overdue,
  last update and by whom, items with no movement in 3+ working days.
- Link a workspace to its CTK client (`Organization.clientId` on the managed
  workspace, set in Client workspaces); the CTK client page shows its
  checklist progress and a "Open workspace" button.
- Optional weekly email to the client owner: items completed this week.

## Phase 3: accountability

Targets the "same agenda every day" problem:
- **Stuck items**: a checklist task on someone's EOD 3+ working days with no
  status change is flagged on the EOD review and in a daily manager digest.
- (The weekly per-person report moved into Phase 2a's week view.)
- Overdue checklist items in the assignee's morning digest.

## Open questions for the boss

1. Which clients get a workspace now (everyone with a service, or only those
   with an active checklist)?
2. Should the client see who is assigned to each item?
3. Every file on a task, or only files marked final, for the client?
   (Today every file on a client-visible task is visible.)
4. Who must get every completion: all CTK managers/admins, or only the boss
   and the account manager?
5. Other checklists needed now (Step I, post-license…)? Send them like the PDF.
6. Due dates from the agreement (offsets from start), or set per client?
7. Dashboard: should the 6:30 pm management digest be sent, and to whom?
8. What counts as "no progress" for flagging: an item repeated on 2 days in a
   row, or 3?
