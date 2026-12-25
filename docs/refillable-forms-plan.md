# Refillable forms, copied to workspaces like checklists

Drafted 2026-12-24. Nothing built yet.

## The idea
- CTK builds form templates once, in a library like the service checklists library.
- A template is copied into a client workspace, just as a checklist is.
- People in the workspace fill the form as often as they need. Each fill is saved as its own dated record, and "Fill again" starts from the last answers.

## What we reuse
- The existing form builder (`FormTemplate` / `FormField`), with its field types, required fields and show-if rules.
- The checklist pattern: a library in CTK, then "Add to workspace" makes the workspace's own copy.

## How it works
- **Library (CTK)**: a list of form templates. Each one gets an optional state and agency tag (e.g. IL / IDOA), so the library can be filtered later when other states are added. Nothing else depends on the tag.
- **Copy to a workspace**: picks a template and makes the workspace's copy. If the template is changed later, CTK can push the update, the same way checklists work.
- **Forms tab in the workspace**: lists the workspace's forms. Open one and fill it in; it's saved as a record.
- **Records**: each form keeps its history (date, who filled it, answers, PDF). Records are never overwritten; an edit is saved as a new version.
- **Fill again**: copies the last answers into a new record. Dates and signatures start blank.
- **Who fills**: the workspace's people and CTK staff (through their linked account). Each record shows who filled it.
- **PDF**: every record downloads as a PDF. If the template has the agency's official PDF attached, the answers are filled into it. Otherwise it's a clean PDF of the form.

## Phases
1. Library and copying: form templates in CTK with a state/agency tag, "Add to workspace", and a Forms tab listing them.
2. Filling: fill, save as a record, history, Fill again.
3. PDFs: a clean PDF of each record, then filling in an attached official PDF.

## Later, only if wanted
- A checklist task that ticks itself when a form is filled.
- Due dates or reminders for forms that must be refilled monthly or yearly.

## Decided
- Refillable means both: filled again and again, and output that looks like the official form.
- Both the workspace's people and CTK staff can fill forms.
- Kept in `docs/refillable-forms-plan.md`.

## Open
- Which forms to load first. Send the names or blank PDFs when you have them; the feature doesn't need them to be built.

## Prep notes (2026-12-25)

### What's already there
- Every workspace, client workspaces included, already has its own Forms (`/intake`): the builder, the submissions inbox and a print page. Refillable forms are built on that, not as a second form system.
- `FormTemplate`, `FormField` and `FormSubmission` belong to each workspace. A submission already keeps who filled it (`submittedById`), the fields as they were (`fieldsSnapshot`) and its files.
- Shift forms already set the pattern for "filled in the app, never by public link" (`shiftForm`, refused in `getPublicFormTemplate`). Refillable forms follow it.
- Checklists are copied as the adder's linked account in the workspace (`addChecklistToWorkspace` in `src/lib/service-checklists.ts`). The "Add checklist" button is on `/client-workspaces`.
- pdf-lib is already installed, and it can fill the fields of an official fillable PDF.

### Correction to the plan
- Checklists **don't** push template updates to workspaces. Each one is a one-time copy. So "CTK can push the update" has to be built here:
  - each copy remembers which library form and version it came from;
  - the library shows "3 workspaces have an older copy" with an "Update copies" button;
  - old records keep their own snapshot, so updating never changes past answers.

### Phase 1 changes
- `FormTemplate` gets new columns (no new tables):
  - `refillable` (filled in the app, no public link, not in the intake inbox);
  - `state` and `agency` (the optional tag, e.g. IL / IDOA);
  - `version`, raised on each save;
  - `sourceTemplateId` and `sourceVersion` (plain ids: the library form a copy came from).
- Builder: a "Refillable (filled in the app)" switch, plus the state and agency boxes.
- CTK's Forms page: a "Library" view of refillable forms, with a state/agency filter.
- An "Add form" button next to "Add checklist" on `/client-workspaces`. It copies the form and its fields into the workspace.
- The workspace's Forms page lists its refillable forms in their own section, with no link to copy.
- `getPublicFormTemplate` refuses refillable forms.
- Tests: the copy, the public-link refusal, and "Update copies".

### Phase 2 and 3 notes
- Records reuse `FormSubmission`, plus a link to the record it replaces (the version chain). They don't land in the intake inbox as "Pending".
- The clean PDF is drawn with pdf-lib, like the weekly report. For the official PDF: upload the fillable PDF on the template, then match each question to a field in the PDF.

### Questions before phase 1
- In a client workspace, Forms shows today for OWNER, ADMIN, MANAGER and STAFF, but not the CLIENT role. Should CLIENT people fill refillable forms? Recommended: yes, fill only.
- Can a workspace edit its own copy? Recommended: no. CTK owns the form, otherwise "Update copies" would overwrite their changes.
