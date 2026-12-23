# Client weekly report (PDF) — plan

Drafted 2026-12-18. Phases 1–4 built (2026-12-18 to 2026-12-24); developers only until it's switched on for everyone.

Ask: a weekly report for a client, as a PDF.

---

## What exists already

| | Where | Gap |
|---|---|---|
| **Client workspace weekly summary**: day-by-day completed/progressed/added tasks, comments, files, team updates, AI day and week notes, hours if allowed | `src/lib/work-summary.ts` (`getWeekSummary`), page `/work/summary`, Monday email in `src/lib/work-summary-notes.ts` | Only inside the client's own workspace. The "PDF" is the browser's print dialog (`window.print()`). It shows nothing from CTK's side. |
| **Checklist progress per workspace** | `checklistOverview` in `src/lib/service-checklists.ts`, `/client-workspaces/progress` | Shows where things stand now, not what changed this week |
| **Client statement export** (`?format=pdf`) | `/api/export/clients/[id]`, `buildClientStatementDoc`, `toPdf` in `src/lib/report-export.ts` | A plain table dump of services and invoices, not a week |
| **CTK-side work for a CRM client**: EOD lines (`EodReportItem.clientId`, `clientVisible`), correspondence (`clientVisible`), application stage moves (`StageHistory`), tasks, task time | various | Never rolled up per client per week |
| **PDF drawing helpers**: logo, wrapped text, page cursor | `src/lib/invoice-pdf.ts` (`PageCursor`, `drawWrappedTextPaged`, `drawLogoOrName`, `embedPdfFont`) | Reusable as they are |

So the new work is (1) gathering one client's week from **both** sides, CTK's CRM and the linked client workspace (`Organization.linkedClientId`), and (2) drawing it as a real, branded PDF file.

---

## Recommendation

**One report per CRM client per week (Mon–Sun, CTK's timezone), built server-side with pdf-lib.** Staff download it from the client's page. Later it is attached to the Monday email.

Reasons:
- The client's page in CTK's CRM is where account managers already work, and it is the only place both data sources meet.
- pdf-lib is already used for every PDF in the app. Headless Chrome would add a large dependency to the droplet just for this one report.
- Only client-visible items go in, by the same `clientVisible` rules the portal and summary use, so a PDF can be sent to the client without a second review step.

---

## What the report contains

The PDF is one or two pages, ordered so the client can stop reading at any point.

1. **Header**: logo (invoice profile / workspace branding), "Weekly report", client business name, "Week of Dec 14 – Dec 20, 2026", prepared by (account manager).
2. **This week in brief**: the week paragraph. Use the workspace's AI week note (`WorkSummaryNote` WEEK) if there is one; otherwise a new AI paragraph from the CRM items below; staff can edit it before export (see R3).
3. **At a glance**: 4–5 numbers: tasks completed, items in progress, correspondence sent/received, documents added, and hours only if `workShowHoursToClient` is on.
4. **Applications / licensing status** (CRM): each active application with its stage now, any stage moves this week with dates (`StageHistory`), "ball is with", and deficiency due dates if any.
5. **Work completed**: grouped by day or by application/project (R4). Combines:
   - client-visible EOD lines for this client (`workDone` text, task title),
   - CRM tasks moved to done this week,
   - workspace tasks completed (`DaySummary.completed`) and team updates.
6. **Checklist progress**: per service checklist, "18 of 42 done (+6 this week)", with a thin progress bar, from `checklistOverview` and the week's completions.
7. **Correspondence**: client-visible entries only. Date, direction, with whom, and subject. Bodies are left out.
8. **Coming up / waiting on you**: CRM and workspace tasks due in the next 7 days; anything blocked, or with "ball is with: client"; open client requests.
9. **Billing (optional, R5)**: invoices issued or paid this week and the open balance.
10. **Footer**: workspace name, "Generated Dec 21, 2026", page X of Y.

Empty sections are dropped. A completely quiet week still produces a one-page "No activity recorded this week" report, so the client never gets a blank page.

---

## Build phases

### Phase 1 — data (`src/lib/client-weekly-report.ts`)

**Done 2026-12-18.** Tests: `tests/client-weekly-report.test.ts` (9 tests, they also pass with `TEST_RLS=1`). As built:
- `getClientWeek(actor, clientId, monday, { now? })` returns a `ClientWeekReport`, which is plain data. It runs in the managing company's tenant and refuses any other. The week is Monday to Sunday in that workspace's timezone, and `monday` must be a Monday.
- **Applications**: stage now, agency and ball-is-with (picklist labels), `waitingOnClient` when the ball is with `CLIENT`, deficiency due date, and this week's `moves` (from `StageHistory` plus application status changes in the audit log).
- **Licensing tasks completed** come from the **audit log** (`entityType Task, field status`). Each task's *last* change in the week counts, so a task finished and then reopened isn't news. This removes the "no task history" limit from the earlier draft. A last change to IN_PROGRESS adds to `progressed`.
- **EOD lines**: from submitted reports dated in the week, `clientVisible`, on the client. Lines on workspace tasks (`workOrgId`) are skipped here because they already reach the client as that workspace's team updates, so nothing appears twice.
- **Correspondence**: `clientVisible`, INBOUND/OUTBOUND only (never INTERNAL), with `party` = from or to.
- **Linked workspaces** (`workspacesForClient`): `getWeekSummary` in that tenant, in the *home* timezone so every part shares one week. Hours only where `workShowHoursToClient` is on. Completed tasks and team updates go into `work`. The workspace week note goes into `weekNotes`.
- **Checklists**: client-visible checklist projects. `done` counts tasks finished by the week's end (later finishes don't count for a past week), and `doneThisWeek` those finished inside it.
- **Upcoming**: open licensing and workspace tasks due by the end of the *next* week, plus blocked ones, the application's "waiting on you", and deficiency responses due. The client's own moves come first, then by due date. These reflect the tasks as they stand now, not as they stood that week.
- `work` items carry both a `day` and a `place` (application / client / workspace project), so the PDF can group either way (R4).
- `quiet` is true when nothing at all happened.

### Phase 2 — PDF (`src/lib/client-weekly-report-pdf.ts`)

**Done 2026-12-22.** Tests: `tests/client-weekly-report-pdf.test.ts` (6) plus an end-to-end test in `tests/client-weekly-report.test.ts`. Sample: `screenshots/weekly-report/sample.pdf` (and `sample.png`, `sample-p2.png`). As built:
- `generateClientWeeklyReportPdf(report, { orgName, logo?, preparedBy?, generatedOn })` is pure drawing with no database. Phase 3 loads the branding (default invoice profile's logo) and passes it in.
- US Letter. Header: logo or company name, "Weekly report", the week ("Dec 14 – Dec 20, 2026"), client business name, "Prepared by".
- Sections in order, each left out when empty: This week in brief (workspace week notes), At a glance (5 stat boxes; a 6th, Hours, only when the report has hours), Applications (stage on the right; agency, ball is with and deficiency due below; this week's moves), Work completed (**grouped by application / project, decided R4**; "General" last; completed items and team updates), Checklist progress (bar + "18 of 39 done (+6 this week)"), Correspondence (date, received/sent, with, subject), Coming up and waiting on you ("Waiting on you" and overdue in red).
- A quiet week says "No activity recorded this week." Applications and Coming up still show.
- **No billing section (R5)** for now.
- Page breaks never leave a heading alone at the bottom of a page, and a table carried onto a new page repeats its column headings. Footer on every page: company, generated date, "Page X of Y".
- Emoji and tabs in end-of-day text don't break it (shared `embedPdfFont`).

### Phase 3 — UI

**Done 2026-12-22.** Tests: `tests/client-weekly-report-export.test.ts` (6). Screenshots (local demo data): `screenshots/weekly-report/client-page.png`, `reports-weekly.png`, `local-oakview.png`. As built:
- **Client page**: a "Weekly report" button in the header opens a dialog with a week picker (last week first, 7 weeks before it, and this week so far), the PDF preview, "Open in new tab" and "Download PDF" (`src/components/clients/weekly-report-dialog.tsx`).
- **Route** `GET /api/clients/[id]/weekly-report?week=YYYY-MM-DD[&inline=1]` (default last week; a non-Monday falls back to last week). ADMIN/MANAGER/STAFF and up, as for the client page; 404 for an unknown client.
- **Reports → Client weekly reports** (`/reports/weekly`, decided M1): Reports gets tabs ("Services & clients", "Client weekly reports"). The list shows every active client with an active application or a linked workspace, with the week's completed, updates, emails & letters and files. Quiet clients are greyed out with "No activity". Each row has Open and PDF. **Download all** (`GET /api/reports/weekly?week=…[&quiet=1]`) gives a zip with one PDF per client who had activity (`src/lib/zip.ts`, Node's zlib, no new dependency).
- **Unlinked workspaces** are listed under the table with a link to Client workspaces, where they're linked. On production only 1 of 51 workspaces is linked (2026-12-21), so most reports have no workspace part until they are.
- Branding: the default invoice profile's logo and name (else the workspace name); "Prepared by" is whoever makes the report.
- "Coming up" is capped at 15 lines in the PDF, with "…and N more open items".
- **Developers only for now** (decided 2026-12-22): the button, the Reports tab and both download routes check `canSeeWeeklyReports` in `src/lib/client-weekly-report-access.ts`. Set `WEEKLY_REPORTS_FOR_EVERYONE = true` when the feature is finished.
- **Not done**: editing the summary paragraph before downloading (R3 is still open, and saving it needs a new table).

### Phase 4 — send it

**Done 2026-12-24.** Tests: `tests/client-weekly-report-send.test.ts` (7, they also pass with `TEST_RLS=1`). Migration `20261223154931_client_weekly_report_send`. As built:
- **Email** button in the report dialog opens a panel to the right of the preview (`src/components/clients/weekly-report-send-panel.tsx`). **To**: checkboxes for the saved recipients, then the client's business email, owners, contacts and the linked workspaces' active OWNER/CLIENT accounts (`recipientSuggestions`), plus "Another email". An optional note goes at the top of the email. "Remember these people for next time" saves the list on the client (`Client.weeklyReportRecipients`). A week that already went out shows a warning with who and when, but can be sent again.
- **The email** (`sendClientWeeklyReport` in `src/lib/client-weekly-report-send.ts`): subject "Weekly report: {client}, {week}", the note, one line of the week's numbers, signed by the sender, PDF attached, via `sendEmail`. At most 10 recipients.
- **The record**: every send goes in `client_weekly_report_sends` (week, recipients, by whom or automatic). When the client has an active application, the send is also logged as an OUTBOUND email correspondence entry on the most recently updated one, with the PDF attached. It is **not client-visible**, so next week's report doesn't list it. A client with no application gets only the send record. The dialog lists the last 20 sends under "Sent before".
- **Send every Monday** (checkbox in the panel; `Client.weeklyReportAutoSend`): needs at least one saved recipient, and is made in the name of whoever turned it on (`weeklyReportAutoById`, shown as "Signed by"). The hourly job (`tickWeeklyReports` in `src/instrumentation.ts` → `runWeeklyReportAutoSend`) sends last week's report on Mondays from 8 am in the company's timezone. It skips quiet weeks, weeks already sent (by hand or automatically), and clients whose signer is deactivated.
- It is a separate email from the client workspace's own Monday summary (that one goes to the workspace's people from inside the workspace). The plan's idea of attaching the PDF to it wasn't used, because most clients have no linked workspace.
- Still **developers only** (`canSeeWeeklyReports`): the Send panel actions go through the same `viewer()` check as the downloads.

Rough size: Phase 1 one day, Phase 2 one day, Phase 3 half a day, Phase 4 half a day.

---

## Decisions needed

- **R1. Which "client"? — Decided 2026-12-18:** reports are generated in the parent (managing) workspace, CTK. Each report covers one CRM client and pulls in its linked client workspaces. Client workspaces don't generate them themselves; the `/work/summary` "Download PDF" in Phase 3 is dropped unless asked for.
- **R2. Who is it for?** Recommended: the client, so only client-visible items. If it is also meant for the boss internally, add an "Internal version" checkbox that adds internal notes, hours, and the people who did the work.
- **R3. Intro paragraph**: AI-written and editable (recommended, consistent with W8), human-only, or none.
- **R4. Work completed by day or by application/project? — Decided 2026-12-21:** by application/project.
- **R5. Billing section — Decided 2026-12-21:** left out for now; a checkbox to add it can come later.
- **R6. Sending — Decided 2026-12-24:** both: "Email" from the dialog and an optional Monday send per client (Phase 4).
