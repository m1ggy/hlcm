# End-of-day report: one box (plan, 2026-12-02)

**Built 2026-12-02** (phases 1–3). Decided with the product owner the same day: one
main text box plus a read-only list of what the app already captured (option "One box
+ auto list"); **no Teams posting or copy button** (Teams left as it is). No migration.
`captureDay` / `materializeCaptures`, partial `saveDraft` and the empty `startDay` in
src/lib/eod.ts; `reportsForExport` + the export's "Reports" section; the Team view's
"What they did" column; src/components/eod/eod-editor.tsx rewritten; tests in
tests/eod.test.ts. Differences from the plan: the editor never sends statuses (they
change on the task), and the clock-in "Start your EOD" prompt was dropped (nothing to
start); the clock-out reminder stays.

Staff say the end-of-day report is "so many forms". The page today is a card per
open task (what you did, minutes, status, share with client, internal note, linked
correspondence), grouped by company, behind a "Start your day" step, then three
more boxes (summary, blockers, tomorrow). This plan makes it one box to write in,
with everything the app already knows shown underneath instead of asked for again.

## What people actually do (CTK, production, 2026-11-18 → 12-01, read-only)

| | |
|---|---|
| Reports | 90 (80 submitted) |
| Reports with **no written task line** (whole day typed into Summary) | **43 (48%)** |
| Summaries over 200 characters | 59 |
| Summaries pasted from Teams ("Logging off…", "EOD:…") | 24 |
| Task lines | 785, of which **314 left empty** (prefilled by Start your day) |
| Lines with minutes | 14 (2%) |
| Lines with an internal note | 2 |
| Lines whose status was changed in the report | 4 |
| Lines that came from task updates (written on the task during the day) | 365 |
| Blockers filled / Plan for tomorrow filled | 12 / 17 |

So: half the team already treats the report as one box (Summary) and skips the
cards; the per-line fields are almost never used; the cards are mostly prefilled
noise; and the useful per-task detail already arrives automatically from task
updates (docs/task-updates-plan.md).

Two bugs fall out of this:

- **The team export drops summary-only reports.** `linesForExport`
  (src/lib/eod.ts, used by src/app/api/export/eod/route.ts) exports lines only, so
  48% of reports export as nothing.
- **The Team view under-reports them.** `teamDay` shows a line count and minutes;
  a full written day with no lines reads as "0 lines".

## The new page

```
End-of-day report · Tuesday, December 2                 Saved ✓
┌──────────────────────────────────────────────────────────────┐
│ What did you do today?                                       │
│                                                              │
│ (one big box: type or paste)                                 │
└──────────────────────────────────────────────────────────────┘
▸ Blockers & plan for tomorrow (optional)

Already captured today (no need to repeat these)
  ✓ Renew state license · Optimum Senior Care          1h 20m
      "Called IDOA, access restored"            shared with client
  ✓ EVV Implementation               Not started → In progress
  ✓ Molina enrollment (timer)                              45m
  + Add a note to a task…

                                              [ Submit report ]
```

1. **No "Start your day" step.** Opening /eod shows the editor straight away. The
   draft row is created on the first save (first keystroke, autosave as today), or
   already exists because a task update created it (`addTaskUpdateLine`).
2. **One main box**, stored in `EodReport.summary` (no new column). Label "What did
   you do today?", tall (about 12 rows), autosaves as now. Pasting a Teams-style EOD
   just works.
3. **Blockers and Plan for tomorrow** move behind one collapsed "Blockers & plan for
   tomorrow (optional)" toggle. They open automatically if either has text.
4. **"Already captured today"** is read-only and built when the page loads, not
   prefilled as lines:
   - lines from task updates (`fromTaskUpdate`), with their text, minutes and
     client-shared flag, as they are now;
   - tasks with timer time today (TaskTimeEntry), total minutes;
   - status changes made today on the person's tasks (audit log `Task.status`);
   - client-workspace tasks updated today (`workTasksForDay`).
   Each row links to its task. Editing a captured line's text stays possible (an
   edit pencil opens the existing line card), since the task-updates plan allows
   editing the report copy.
5. **"+ Add a note to a task…"** opens the task picker (today's "Add a task") and
   adds one line with just "What you did". This is the only way to add a line from
   the report, for the rare per-task note.
6. **Removed from the page:** per-line minutes input, per-line status dropdown,
   internal note, the company rail, and the empty prefilled cards. Status is changed
   on the task (or with the task-list checkbox), and minutes come from timers.
   "Link correspondence" stays on the line card for the few who use it.
7. **Submit** needs either text in the main box or at least one captured line
   (as now: "Add at least one line or a summary").

### What stays the same

- Reports already submitted display as they do (`EodReportView`). It shows the
  summary first, now labelled "What I did", then the lines.
- Reopen, comments, the 6 pm reminder, the manager reminder, required/not required.
- Client sharing: only lines are ever shown to a client (share links, client-workspace
  day cards). **The main box is never client-visible**, same as Summary today.
  Lines from task updates keep the client-shared flag they were written with.
- Client-workspace lines are still applied to their workspace on submit
  (`applyEodLine`).

## Server changes

| Where | Change |
|---|---|
| `startDay` (src/lib/eod.ts) | Stop prefilling every open assigned task. Create an empty report (no items). Keep the function for "first save creates the draft" and for `addTaskUpdateLine`. |
| new `capturedToday(actor, day)` | Read-only: timer minutes per task, today's status changes on own tasks, client-workspace activity. Returned to the page next to the report. |
| `saveDraft` | Unchanged shape, but allow a call with no report yet (create then save), so the page needs no start step. |
| `submitReport` | Unchanged rules. Still drops empty untouched lines, which keeps existing drafts with prefilled cards working. |
| `teamDay` | Add `hasSummary`/word count. Show "Written" instead of "0 lines" when there's text. |
| `linesForExport` + export route | Add one row per submitted report for the main box (Task column "Summary"), plus blockers/tomorrow when filled. **Fixes the missing-reports bug even before the redesign ships.** |
| `runEodReminders` "worked" check | Unchanged (report exists, clock-in, or task timer). |

No migration needed: everything uses existing columns.

## Existing drafts

Drafts started before the change have prefilled empty cards. On load, the new page
hides lines with no text and no status change (they're dropped on submit anyway).
Lines with text show in "Already captured" as editable lines. Nothing is migrated in
the database.

## Phases

1. **Export and Team view fix** (small, ship first): include the summary in the
   export and Team view. Tests: summary-only report exports a row; team row shows
   it as written.
2. **New editor**: one box, collapsed blockers/tomorrow, captured list, add-a-note,
   no Start step, no prefilled cards. Old editor removed.
   Tests: `startDay` no longer prefills; first save creates the report; captured
   list includes timer minutes, status changes, task-update lines; submit with
   only text; submit with only captured lines; old draft with empty cards submits
   cleanly.
3. **Staff guide**: update docs/staff-guide.md (and the in-app tour step for EOD)
   to match: "write it in one box; anything you logged on tasks is already in".

## Open questions

- Should the main box be **required** when there are captured lines? Proposed: no.
  Captured lines alone are a valid report, matching today's rule.
- Keep "Link correspondence" on report lines at all? Hardly used. Proposed: keep it
  on the line card (no cost), revisit later.
- Managers' Team view: show the first ~2 lines of the main box inline so they can
  scan the team without opening each report? Proposed: yes, in phase 2.

---

## Other UX improvements seen along the way

Found while reviewing notifications, activity and EODs (2026-12-01/02). Each is
independent; none started.

1. **Web clock-ins leave no activity record.** On Nov 30, 3 people clocked in on the
   web for their whole day (no desktop app data). Turn on "require desktop clock"
   (Admin > Activity) for everyone who should be tracked, or show a banner on web
   clock-in: "Clock in from the Carenela app so your time is recorded".
2. **Timers left running.** A task timer ran 5.3 h with no task attached on Nov 30.
   At clock-out, if a timer is still running, ask "Stop the timer on X?" (web and
   app), and require a task when starting a timer.
3. ~~**Clock-out → EOD.**~~ Already there: clocking out with no submitted report
   offers "Write it" (src/components/time-clock/time-clock-widget.tsx).
4. **Productivity rules UI.** The Chrome-overrides-Facebook problem came from
   priorities nobody can see. On Admin > Activity > Rules, show for each rule what
   beats it ("Overridden by 'Chrome' for most people"), and a "Test a window" box
   (paste a title, see which rule wins and the category).
5. **Activity: show unclassified time.** Show "Not classified" as its own share on
   Admin > Activity with the top unclassified windows and a one-click
   "Mark productive / unproductive", so rules get filled in from real data.
6. **A 3.7 h tab titled "HCLM".** One person spent most of Nov 30 in a Chrome tab
   titled just "HCLM". No page of this app is titled that (the handbook route
   rebrands "HCLM" to the product name), so it's probably another site. Check their
   screenshots in Admin > Activity before treating it as work or not.
