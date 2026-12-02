# Calendar (plan, 2026-12-02)

A `/calendar` page in the spirit of Notion Calendar: one place to see every dated
thing the CRM already knows about, plus your own events, with layers you can switch
on and off. Scoped 2026-11-30, planned 2026-12-02.

**Phase 1 built 2026-12-02** on branch `calendar`, not committed yet. The code:
- data layer: src/lib/calendar.ts
- date math: src/lib/calendar-dates.ts
- shared types: src/lib/calendar-shared.ts
- page: src/app/(dashboard)/calendar/page.tsx
- grid: src/components/calendar/calendar-app.tsx
- tests: tests/calendar.test.ts

How it differs from this plan:
- No `/api/calendar` route. The view, date and person live in the address, and the server renders each page.
- Weeks start on Sunday.
- Completed licensing and project tasks still show, struck through.
- Invoices never appear on a teammate's calendar.
- Waiting client requests are left out.
- The person filter's "mine" for deadlines means assigned VA or assigned manager.

**Phase 2 built 2026-12-02** on branch `calendar`. The code:
- event rules: src/lib/calendar-events.ts
- actions: src/lib/actions/calendar.ts
- editor: src/components/calendar/event-dialog.tsx
- migration: `20261202084049_calendar_events`

How it differs from this plan:
- `CalendarEvent` has no client or care-recipient link yet.
- Own events show only on their owner's own "Me" view, never on a manager's view of you or on Everyone.
- Drag uses pointer events, not @dnd-kit, and works with mouse or pen only. On touch, tapping still opens the item.
- Dragging a project task shifts its start and due dates together.
- Esc cancels a drag.
- "Mark done" in the details panel and creating a task from the new-event popover were not built.

**Phase 3 built 2026-12-02** on branch `calendar`. The code:
- `visitShifts` and `selectUpNext`/`upNext` in src/lib/calendar.ts
- src/components/calendar/up-next-card.tsx, shown on the dashboard (`/`)

How it differs from this plan:
- The visits layer is management-only, the same people who can view others' calendars. Visits are about other people, so a staff member's "Me" view would always be empty.
- Managers can pick a caregiver in the person filter.
- Shifts are read in the caregiver's own timezone, and overnight shifts run past midnight.
- In a tasks-only workspace with care turned on, the Calendar sidebar link still shows only for the managing company's team.
- "Up next" is on the full workspace's dashboard only, not on `/work/summary`.

**Decided (2026-11-30):** show both CRM items and the user's own events; layers are
one click to toggle; Google/Outlook sync is a later phase, not v1.

## What already has a date

| Layer | Source | Kind | Who sees it |
|---|---|---|---|
| Licensing tasks | `Task.dueDate` (not archived, not done) | all-day / timed if it has a time | assignee, creator, ADMIN/MANAGER (same as `assertCanAccessTask`) |
| Project tasks | `WorkTask.startDate`–`dueDate` (`@db.Date`) | all-day span | project members / assignees |
| Meetings | `Lead.meetingStartAt`–`meetingEndAt`, `meetingJoinUrl` | timed | whoever can see Leads; "mine" = lead's assignee |
| Deadlines | `Application.deficiencyResponseDueDate`, `McoCredential.recredentialingDueDate` / `deficiencyResponseDueDate` | all-day | licensing staff |
| Visits | `VisitShift` (weekday + start/end minute, caregiver's timezone) | timed, recurring weekly | care office; caregiver sees own |
| Invoices due | `Invoice.dueDate` (unpaid) | all-day | `canManageInvoices` |
| My events | **new** `CalendarEvent` | timed or all-day | owner (+ invitees, phase 3) |

Layers that don't apply to a workspace are hidden, not just switched off: a tasks-only
workspace (`isTasksWorkspace`) has no licensing/MCO/Leads layers; only care workspaces
get Visits.

Timezones: render in the viewer's effective timezone (`User.timezone` →
`Organization.timezone` → server), the same rule the EOD and time entries use.
`@db.Date` fields are all-day and never shifted. VisitShift minutes are wall-clock
in the **caregiver's** timezone, so they are converted to the viewer's before they're drawn.

## The page

```
┌─────────────┬──────────────────────────────────────────────┬──────────────┐
│ ◀ Dec 2026 ▶│ Today  ‹ ›   Week of Nov 30      Day Week Month│              │
│ S M T W T F S│ ──────────────────────────────────────────── │  (details    │
│ mini month   │ all-day: [Renew IDPH ▪] [Invoice #1042 due]   │   panel,     │
│             │ 9 ─ ┌───────────┐                              │   opens on   │
│ People ▾    │     │Intro call │        ┌──────────┐          │   click)     │
│  ● Me        │ 10 ─ │ Join ↗   │        │ Visit: R.│          │              │
│  ○ Everyone │     └───────────┘        └──────────┘          │              │
│ Layers      │ 11 ─                                           │              │
│ ☑ My events │                                                │              │
│ ☑ Tasks     │                                                │              │
│ ☑ Meetings  │                                                │              │
│ ☐ Invoices  │                                                │              │
└─────────────┴──────────────────────────────────────────────┴──────────────┘
```

- **Views:** Day, Week (default), Month. All-day strip above the time grid in Day/Week.
- **Left rail:** a mini month (click to jump), a person picker (Me by default;
  managers can pick a teammate or "Everyone"), and the layer checkboxes, each with its
  colour. Layer and view choices are remembered per user (localStorage is fine, since
  this is only a convenience).
- **Details panel:** opens on click without leaving the page. It shows the title, time,
  linked client/application/project, and the assignees. Actions: **Join** for meetings
  with a join URL, **Open** to go to the real record, and **Mark done** for tasks.
- **Drag to reschedule:** tasks (both kinds) and own events. Dragging a task changes
  its `dueDate` through the existing task actions, so history/notifications behave
  as today. Meetings, deadlines, visits and invoices are read-only on the calendar.
- **Create:** click or drag on empty grid → quick "New event" popover (title, time,
  all-day, notes). An option inside it also lets you create a task instead.
- **Shortcuts:** `T` today, `D`/`W`/`M` view, `J`/`K` or ←/→ prev/next, `C` new event,
  `Esc` close the panel. Register them in `global-shortcuts.tsx` style and add them to
  the command palette ("Go to calendar").
- **Nav:** a "Calendar" link (CalendarDays icon) for staff in full and tasks-only
  workspaces. Caregivers keep **Today**, which already shows their visits.

## Data model

```prisma
model CalendarEvent {
  id             String       @id @default(cuid())
  organizationId String       @default(dbgenerated("current_org_id()"))
  organization   Organization @relation(fields: [organizationId], references: [id])
  owner          User         @relation(fields: [ownerId], references: [id], onDelete: Cascade)
  ownerId        String
  title          String
  notes          String?
  location       String?      // or a URL; shown as Join when it looks like one
  startAt        DateTime
  endAt          DateTime
  allDay         Boolean      @default(false)
  // Optional link to what it's about, so it can show up on that record too.
  clientId       String?
  careRecipientId String?
  createdAt      DateTime     @default(now())
  updatedAt      DateTime     @updatedAt

  @@index([organizationId, ownerId, startAt])
  @@map("calendar_events")
}
```

RLS the same way as every other org table (`current_org_id()`). No recurrence in v1.

## Server shape

- `src/lib/calendar.ts`: `eventsInRange({ from, to, people, layers })`. One small
  query per layer, run in parallel. Each result is mapped to one shape
  `{ id, layer, title, start, end, allDay, href, joinUrl?, people[], editable }`.
  VisitShifts are expanded per week inside the range. Permission filtering lives here,
  reusing the existing access helpers rather than re-deriving them.
- `GET /api/calendar?from&to&people&layers` for the client to page through weeks.
  The first week is rendered on the server.
- Actions: `createEvent`, `updateEvent`, `deleteEvent`, `moveTaskDue(kind, id, date)`.
  The last one calls the existing task/work-task update action.

## Phases

1. **Read-only calendar.** Route, week/day/month grid, layers, person filter,
   details panel with Join/Open. Layers: licensing tasks, project tasks, meetings,
   deadlines, invoices. Tests for `eventsInRange` (permissions, timezone, all-day).
2. **Own events + drag.** `CalendarEvent` migration, create/edit/delete, drag to
   move events and task due dates, keyboard shortcuts.
3. **Visits layer + "Up next".** VisitShift expansion for care workspaces. A
   compact "Up next" card on the home page/dashboard (next 3 items today, with Join).
4. **Later:** Google/Outlook sync (read their calendar in; maybe push own events out),
   invitees on own events, recurring events, an ICS feed.

## Decided (2026-12-02)

- The person picker's teammate and "Everyone" options are **ADMIN/MANAGER only**.
  Everyone else sees only their own items.
- A meeting is "mine" **only when I'm the lead's assignee**.
- "Up next" **sits alongside** what's on the home page. It replaces nothing.
