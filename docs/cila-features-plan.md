# CILA features (plan, 2026-12-04)

More CILA support, on top of two existing plans:

- **`docs/group-homes-plan.md`** covers running a home: houses, compliance calendar,
  incident deadlines, shift notes, resident money and eMAR.
- **`docs/licensing-workflow-plan.md`** covers service templates and guided setup.

This plan adds what neither covers. It has two parts:

- **Part A** is CTK's own licensing work. It builds on the CILA pipeline stages that
  already exist (`src/lib/pipeline-stage-catalog.ts`).
- **Part B** is for licensed clients running their homes in a client workspace. It
  extends the group-homes plan.

**Not started.** Illinois rule details marked *(verify)* haven't been checked yet.
Check them before building the feature that depends on them.

## What we have today

| Piece | Today |
|---|---|
| Licensing record | `Application` in the `CILA_GROUP_HOME` pipeline: Step I → mock → oral exam → Step II → License Released → Post-License Compliance (`PLA`) |
| Corrections | `Application.correctionRound`, `deficiencyReceivedDate`, `deficiencyResponseDueDate`, `deficiencyResponseSubmittedDate`. One set per application, with no list of the individual deficiencies |
| Documents | `DocumentTemplate` / `DocumentTemplateField` / `GeneratedDocument`, plus DocuSign |
| Files | `FileAsset` / `FileFolder` |
| Tasks | `Task` / `Phase` per application, `WorkTask` for internal work |
| License on file | `ClientLicense` (type, number, issued, expiry) |
| Pipelines for people | `Lead` / `LeadStage` (CTK's sales leads) |
| Sharing | `ApplicationShareLink` |

## Part A: CTK's licensing work

### A1. Mock survey scorecard (stages `CMK` / `MKF`, reused in `PLA`)

CTK runs an internal mock survey before the IDHS mock. Today that lives on paper or in
a document.

- `SurveyTool`: a reusable checklist kept in Admin. It has sections (rule areas) and
  items. Each item has:
  - text
  - a rule citation
  - a "critical" flag
  - optional guidance for the reviewer

  It ships with a CILA tool. Content comes from CTK's current mock checklist.
- `MockSurvey`: one run of a tool against one `Application`. It records the date, the
  reviewer and the overall result.
- `MockSurveyFinding`: one row per item, marked pass, fail or n/a, with a note and
  optional photos or files.
- Every failed item can become a remediation `Task` on the application, linked back
  to the finding. A new run can be started from the previous one, showing last time's
  results next to this time's.
- A printable report for the client (PDF) lists the score by section, the failed
  items and what to fix.
- The same tool is reused after licensing for yearly survey readiness (see A7).

### A2. Oral exam prep (stages `COM` / `OEF`)

- `ExamQuestion`: a question bank kept in Admin. Each question has a topic, a
  model answer and a rule citation.
- `ExamPractice`: a practice session for an application. It records who was tested
  (usually the Agency Director or QIDP), the date and the tester.
- `ExamPracticeAnswer`: one row per question, scored strong, partial or missed, with
  a note.
- The application shows weak topics across all sessions, so the next session can
  focus on those.

### A3. Deficiencies one item at a time (stages `S1 COR` / `S2 COR`)

- `Deficiency` belongs to an `Application` and a correction round. Each one has:
  - the citation
  - IDHS's comment
  - CTK's response
  - an owner (staff member)
  - a status: open, drafted, client action needed, done
  - linked files
- The current per-application dates stay as they are; deficiencies sit under them.
- The response letter is built from the deficiencies with a `DocumentTemplate`
  (a repeating section for the items).
- The `COR` stage shows a progress count, e.g. "7 of 12 deficiencies answered".
  Its due date drives the existing aging and notification alerts.

### A4. Key personnel roster

A CILA application names key staff, who need qualification documents.

- `KeyPersonnel` belongs to a `Client`. Each record has:
  - a role: Agency Director, QIDP, RN, or a custom role
  - name and contact details
  - start date
  - linked files: résumé, license, degree, background check
- Each role has a list of required documents *(verify per role against
  59 Ill. Adm. Code 115)*. The roster shows what's missing per person.
- It warns before an application moves to `S1 RTS` if a required role is empty or
  is missing documents. It's a warning, not a block.

### A5. Policy and procedure manual builder

- A library of policy templates (`DocumentTemplate` with a "policy" category). Each
  template has a section number and title.
- For each client, the "manual" is the list of `GeneratedDocument`s made from those
  templates, filled with client fields. Each policy is tracked as drafted, CTK
  reviewed, sent to client, client approved.
- Export the whole manual as one PDF with a table of contents.
- When a template is updated, show which clients have an older version.

### A6. Adding sites after licensing

An agency that is already licensed adds homes over time. Each new home is a small
project.

- A "New site" application uses a short pipeline of its own (new `Pipeline` value,
  or a site-scoped stage set *(decide)*): documents → fire and life-safety
  inspection → submitted → approved. It's linked to the client's existing license.
- Once group homes Phase 1 lands, an approved site creates or links a `CareHome`.

### A7. Yearly post-license package (`PLA`)

- A template set of yearly tasks: license renewal, survey readiness (a mock survey
  run with A1), required trainings and the policy review (A5).
- It creates the tasks each year from the license anniversary (`ClientLicense.issuedDate`
  / `expiryDate`).
- This gives CTK a clear, billable yearly service. It ties into the service templates
  in the licensing workflow plan (Phase 1).

## Part B: Running a licensed CILA (client workspaces)

These depend on group homes Phase 1 (`CareHome`, `HomeResidency`).

### B1. Vacancy and referral pipeline

- Open beds per home, worked out as `capacity` minus current residents.
- `Referral`: a prospective resident. It has:
  - a source (ISC agency, family, other provider)
  - the referring contact
  - the home they'd move into
  - a stage: referral → info received → visit → pre-admission review → accepted →
    moved in / declined
- It reuses how the `Lead` board works (stages, follow-up dates, notes) without
  mixing with CTK's sales leads.
- "Moved in" creates the `CareRecipient` and the `HomeResidency`, which starts the
  move-in clocks (30-day drill training, Rights form).

### B2. DSP training clocks

- Adds to `StaffCredential` (group homes Phase 2): a training is due a set number
  of days after the hire date, not only by an expiry date.
- Default Illinois DSP requirements are loaded as templates *(verify: classroom and
  on-the-job hours, and the deadline after hire)*. Yearly refreshers repeat.
- It shows on the home's status board and in the due-date digest.

### B3. Second deadline for abuse and neglect allegations

- Adds to group homes Phase 3. An incident can be marked as an allegation of abuse
  or neglect, which starts a separate, shorter deadline to report it to OIG *(verify:
  59 Ill. Adm. Code 50 — I believe it's 4 hours from discovery)*. The CIRAS deadline
  still applies alongside it.
- The countdown shows in hours, and the alert goes to supervisors at once.

### B4. Rights restrictions and Human Rights Committee review

- `RightsRestriction`: one resident, what is restricted, the reason, the linked
  behavior plan (a file), when the committee approved it, and when it's next due for
  review.
- It's flagged when the review is due or when there's no approval on file. It shows
  as a compliance item for the home.

### B5. Staffing coverage check

- Compares the `HomeShift` template against the required staff for each home and
  shift (set per home).
- Shows gaps in the home's week view and on the status board, e.g. "Overnight Tue:
  0 of 1".
- Optionally, it alerts the house manager when a shift starts with no one clocked in.

### B6. Guardian access

- A read-only link per resident, built on share links: recent shift notes (if B-side
  shift notes exist), incidents, upcoming appointments.
- The guardian signs the Rights of Individuals form (IL 462-1201) with the existing
  signature or DocuSign flow.
- Incident alerts go to the guardian by email or SMS. Whether to send them is a
  per-organization setting.

## Suggested order

1. **A1 Mock survey scorecard** and **A3 Deficiencies one item at a time**. They fit
   stages CTK works in every week, have no dependencies, and save time on every client.
2. **A4 Key personnel** and **A7 Yearly post-license package**. Both are small, and A7
   turns the `PLA` stage into recurring work.
3. **A5 Policy manual builder** and **A2 Oral exam prep**. Both need CTK's content
   loaded first.
4. **A6 Adding sites**. Comes before or alongside group homes Phase 1.
5. **Part B**, once group homes Phase 1 is built: B1 first (filling beds), then
   B3 and B2 (compliance risk), then B4, B5 and B6.

## Open questions

1. A1: Is there an existing mock survey checklist (spreadsheet or document) to load
   as the first tool? Is it based on the IDHS/BQM review tool?
2. A2: Does CTK keep a list of past oral exam questions?
3. A3: Should clients see deficiencies and add their own responses through the
   share link, or is it CTK staff only?
4. A5: Roughly how many policies are in a standard CTK CILA manual, and is there one
   master version?
5. A6: Is a new site its own pipeline, or a few stages added to the CILA pipeline?
6. B: Which licensed clients would run their homes in a client workspace? This is
   the same blocker as the group-homes plan.

## Rules to check before building

- 59 Ill. Adm. Code 115 (CILA): key personnel qualifications (A4), and the staffing
  and DSP training requirements (B2, B5).
- 59 Ill. Adm. Code 50 (OIG): reporting deadline for allegations (B3).
- The DSP training curriculum and its deadlines (B2).
- Human Rights Committee and behavior review rules (B4).
