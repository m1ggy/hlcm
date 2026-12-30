# Group homes (plan, 2026-12-02)

Support for clients that run group homes, such as Illinois CILAs: several residents
living in one house, with staff working 24/7 shifts there. Research done 2026-12-02;
Therap account scan added 2026-12-30 (see "Therap scan" below).
**Decision 2026-12-30: replace Therap, not work alongside it.** Not started. Waiting on
the open questions at the bottom.

## Why

The care side of the CRM (docs/client-care-plan.md) is built for home care, where one
caregiver visits one client at the client's address. A group home works differently:

- Several residents live in one house.
- Staff clock into the house for a shift (day, evening or overnight), not into one person.
- The state inspects both the house and each resident's records.

Many CTK clients are licensing CILAs and group homes with us already. If we support
day-to-day running too, they can get the license and run the home in the same CRM.

### What the rules ask for (Illinois CILA, 59 Ill. Adm. Code 115)

Records a CILA provider has to be able to show:

| Record | How often |
|---|---|
| Home inspection (safety, basic comfort, compliance) | Quarterly, by the agency |
| First-aid kit check and restock | Quarterly |
| Emergency drill | At least yearly **on every shift, including overnight**. New residents are trained within 30 days of moving in. |
| Registry checks on staff and volunteers (DPH, DCFS, sex offender registry, HFS Sanctions List) | Yearly |
| Training records for caregivers and substitutes | Kept on file |
| Who lives in the home, who staffs it, its address and phone number | Kept up to date |
| Personal Plan (goals) and Implementation Strategy for each resident | Reviewed on a schedule |
| Each resident's money | Ongoing ledger |
| Rights of Individuals form (IL 462-1201) given to the resident or guardian | At move-in |
| CIRAS incident report | Within **2 working days** |

A 2024 state audit found **41% of CIRAS incident reports were late** (FY20 to FY23).
That makes incident deadlines the clearest pain point.

Other states' group-home rules are similar in shape (drills, inspections, MAR,
incidents, staff training), so this design should not be Illinois-only.

### What other tools have

Therap, eResidentCare and MatrixCare are the usual comparisons. They all have:
- per-house residents and staffing
- eMAR (the electronic medication record)
- shift notes for each resident
- incident reports with workflow
- behavior and goal tracking
- a money ledger for each resident
- staff training and certification tracking

### Therap (the boss asked about it)

Therap is the market leader for IDD and HCBS providers (group homes, CILAs, day programs).
It claims 15,000+ providers and 70+ tools. Some states require or license Therap
statewide (Tennessee's DIDD, for example, and Georgia has a provider network). I found
nothing showing Illinois DDD requires it. Illinois providers bill through IMPACT and
ROCS.

**Modules** (from Therap's site):
- Goal and outcome tracking
- Person-centered planning (the ISP)
- EHR and eMAR
- Incident reporting (their "GER")
- Shift notes (their "T-Log")
- Billing and claiming
- Scheduling and EVV
- QA and audit reports
- BI dashboards
- Mobile app
- Employment tracking
- Intake and eligibility
- Waitlist and waiver-slot management
- Case management

**Pricing:** not published. It's a quote-based subscription, priced by module and by
number of individuals. Third parties estimate about $150 per user per month. Therap's
public price sheet only covers state-level contracts (e.g. $680k/year for up to
5,000 records).

**What users say:**
- Rated about 4.6–4.7/5 on G2, Capterra and Software Advice.
- Liked: T-Log alerts for incidents; MAR and ISP documentation.
- Disliked:
  - Navigation that's hard to learn
  - A mobile app limited to T-Logs, MARs and ISP data
  - Only one plan per person for any date range
  - No photos in ISP data
  - Staff can see each other's notes

**What this means for us.** The goal is to **replace Therap** for CILA and group-home
providers, starting with the client whose account we scanned. (An earlier draft suggested
complementing Therap. That was dropped on 2026-12-30.) Illinois doesn't require Therap,
so Illinois clients are free to switch. States that mandate it statewide, such as
Tennessee, are out of reach.

Where we can beat Therap, from its reviews and the scan:
- **One product.** Licensing, running the homes, office work and payroll in one place.
  Therap has no licensing, tasks or payroll.
- **Easy to learn.** Therap's Admin tab alone has over 100 settings screens. Ours should
  work with sensible defaults and a few settings.
- **Full mobile.** Every caregiver step on the phone (notes, meds, goals, incidents,
  photos), not only T-Logs, MARs and ISP data.
- **Fixes for known complaints.** Several plans per person over overlapping dates,
  photos in goal data, and notes visible only to the right staff.
- **Simple, published pricing.** Therap quotes per module and per person.

What a client needs before they can switch (from the scan):
- ISP goal programs at Therap's level (Phase 4)
- eMAR that takes the pharmacy feed (Phase 6)
- billing, if they bill through Therap today (Phase 9)
- an import of their Therap data, and a short time running both (Phase 12)

### Therap scan (2026-12-30)

We looked through a client's own Therap account (one CILA site, four residents) in
Chrome. We read its menus, settings, admin screens and a few existing records,
read-only. Full write-up: "Therap vs CTK CRM: feature gaps",
https://claude.ai/artifact/LTNa8tED8jMrsNfSfg8sYM

**What the client actually uses:**
- **ISP goal programs.** One per resident, taken from the Illinois Personal Plan, each
  task scored Yes or No daily with a note. Drafted, then approved, then acknowledged by staff.
- **eMAR with a pharmacy feed.** The pharmacy sends new, changed and stopped orders
  straight in (drug code, strength, prescriber NPI, Rx number). Staff acknowledge each
  message and can turn it into a medication record. There is a due/overdue list per site.
- **Not in use** (or not visible to this user): no incident reports (GERs) in the last
  3 months, no T-Log shift notes, no resident money accounts.

This client can only switch if our eMAR takes the same pharmacy feed, so the pharmacy
interface is a must-have, not a later add-on.

**Confirmed in Therap, more detail than the phases below:**
- Site vs program: a Site (building: address, time zone, cost center) holds Programs;
  residents are enrolled in programs. See Phase 1.
- Incident severity rules: event type plus detail (injury severity, death cause,
  restraint type, med-error treatment) marks a GER High or Medium, which picks who is
  notified. Investigation is tracked apart from resolution. One event can cover
  several residents (MIE). See Phase 3.
- Goal program fields: objective, reason, completion criteria, frequency and
  max per day, scoring method and default score, comment rule, baselines, a task list,
  teaching methods, billable and EVV flags, signature, attachments. See Phase 4.
- Money: several accounts per resident and a monthly reconciliation step. See Phase 5.
- MAR settings: administration and documentation windows in minutes, PRN scheduling,
  required follow-up, order approval and expiry, drug counts. See Phase 6.

**Gaps outside Phases 1–6** (now Phases 7–12 below): behavior tracking,
health tracking (vitals, seizures, appointments…), medical profile (diagnoses,
allergies), health screenings, care plans with approval, resident consent and rights
forms, person-centered planning tools, personal property inventory, intake waitlist,
service authorizations and claims (incl. ROCS), attendance and EVV, employment
services, in-app messaging (SComm), custom roles and caseloads, and per-user
notification choices across 35 modules.

**Where CTK is ahead:** licensing and the application pipeline, office work (tasks,
EOD, calendar), payroll, and client-facing reports. Therap has none of these.
E-signature, forms and document templates are about even.

## What we have today

| Piece | Today | Gap for group homes |
|---|---|---|
| Resident | `CareRecipient` (address is a free-text field) | Not linked to a house |
| Staffing | `CareRecipientAssignment`, `VisitShift` (weekday + minutes, per recipient) | Shifts are per person, not per house |
| Clock-in | `TimeEntry.careRecipientId` + GPS | One recipient per clock-in |
| Checklist | `CareInstruction` + `VisitInstructionCheck` | Fine for tasks, but not a shift note |
| Incidents | `CareIncident` (category, urgent, resolve) | No state-report deadline, follow-up or sign-off |
| Dates | `/calendar` with layers | No compliance items |
| Files | `FileAsset` / folders | Usable for training certificates and forms |
| Switch | `Organization.careEnabled` | — |

## Plan

Everything stays behind the care switch, plus a new setting, `Organization.groupHomesEnabled`,
so home-care-only agencies don't see any of it.

### Phase 1: Homes and house shifts (the foundation)

- New `CareHome` model:
  - name, address, phone
  - capacity (number of beds)
  - license number and expiry, with an optional link to `ClientLicense`
  - `active`
- Keep it close to Therap's Site (building) and allow a program per home later
  without a migration (Therap: a Site holds Programs, residents enroll in programs).
- `CareRecipient.homeId` (optional). A resident lives in at most one home, and
  home-care recipients leave it empty.
- Move-in and move-out history: `HomeResidency` (recipient, home, `startDate`, `endDate`).
  This gives a census for any date and a move-in date that starts the 30-day drill
  training clock.
- House staffing:
  - `HomeShift`: a weekly template like `VisitShift`, but for a home (weekday,
    start and end minute, caregiver).
  - Overnight shifts run past midnight, the same way the Calendar already handles visit shifts.
- Clock-in: `TimeEntry.homeId` (optional). A caregiver on a house shift picks the home,
  not a person. GPS works the same way.
- Pages:
  - `/homes` and `/homes/[id]`, with the overview, residents, staff, this week's
    shifts and who is on shift now.
  - The caregiver's `/today` shows "You're at Maple House, 3 residents".

### Phase 2: Compliance calendar for each home

- `HomeComplianceItem`: a recurring requirement for one home.
  - type: drill, inspection, first-aid kit check, or custom
  - how often it repeats (quarterly, yearly)
  - for drills, which shift it applies to (day, evening or overnight)
- `HomeComplianceLog`: one row each time an item is done. It records date, who did it,
  notes and an optional attachment (photo or signed form), and moves the next due date.
- Default items for a new CILA home: quarterly inspection, quarterly first-aid check,
  and a yearly drill for each shift.
- **Staff compliance:**
  - `StaffCredential` (user, type, issued, expires, file). Types include CPR, med-admin
    certification, required training, and the yearly registry checks.
  - Expiry warnings reuse the due-date digest (`src/lib/due-date-digest.ts`).
- Both kinds of item show as a "Compliance" layer in `/calendar`.
- A **status board for each home**: green, amber or red for every item. This is the
  page an owner opens the day before a state visit.

### Phase 3: Better incident reports

These are additions to `CareIncident`, not a new model:
- `homeId` (taken from the resident's home), `occurredAt`, witnesses
- `reportableToState`, with a `stateReportDueAt` deadline. Illinois CIRAS gives
  2 working days; the rule is set per organization, since other states differ.
- `stateReportedAt` and a reference number
- Follow-up steps (a short checklist) and a supervisor sign-off, separate from "resolved"
- A countdown on the incident and in notifications:
  - "Due in 1 day"
  - "Overdue"
  - the escalation tiers we already have (`src/lib/notification-tiers.ts`)
- Printable incident report (PDF), using the same path as the invoice PDFs.
- From the Therap scan:
  - A severity level (High / Medium) set by rule from category and detail, like
    Therap's GER category rules, and used to pick the notification tier.
  - Investigation status tracked apart from resolution.
  - Optional: one incident covering several residents.

### Phase 4: Shift notes and handoff

- `ShiftNote`: one note for each resident on each shift. Each note has:
  - mood or behavior, chosen from a short picklist, plus free text
  - optional goal tallies (see below)
- The clock-out flow asks for a note on every resident who doesn't have one yet,
  the same way it nudges with the visit checklist today.
- A **handoff log** for each home: free text for the next shift. "Incoming" staff see
  it when they clock in.
- **Goal programs (ISP), at Therap's level.** The scanned client uses these daily, so a
  simple tally is not enough:
  - `ResidentGoal`: objective, goal, reason, completion criteria, materials, start, end
    and target dates, location
  - frequency (times per day, week or month) and a maximum per day
  - scoring method (yes/no, counts, prompt levels), default score, when a comment is
    required, baseline dates
  - a task list per goal with baseline scores, and teaching methods
  - billable and EVV flags, signature on each entry, file and photo attachments
  - draft, approve and staff-acknowledge steps
  - a template library, so goals copy from one resident to the next
- Better than Therap: several plans per person over overlapping dates, and photos in
  goal data.
- Data entry from the shift note and on its own; a monthly progress report for the
  plan review.

### Phase 5: Resident money

- `ResidentLedgerEntry`: date, amount in or out, category, receipt file, entered by.
- A running balance for each resident and a monthly statement PDF.
- Keep it simple: this is the resident's own allowance, not the agency's billing.

### Phase 6: eMAR (required)

The most valuable feature and the biggest risk. Replacing Therap is not possible without it.
- `Medication` (resident, name, drug code, strength, dose, route, times, PRN flag,
  prescriber with NPI, prescription number, start and end dates)
- `MedOrder`: doctor's orders with approval and an expiry report
- `MedPass` (scheduled time, given / refused / held / missed, who, when, note)
- Agency settings like Therap's: an administration window and a documentation window
  in minutes, PRN scheduling, and required follow-up after a PRN dose
- A due/overdue list for each home on the caregiver's screen, and alerts for missed doses
- Drug counts for controlled medications
- A monthly MAR printout
- **Pharmacy feed.** The scanned client's pharmacy sends changed orders, stopped orders
  and status changes into Therap, and staff acknowledge each one. We need the same:
  find out which format it uses and get the pharmacy to send to us (open question 5).
- Liability: legal review and a clear statement that the agency is responsible for
  clinical accuracy, before launch.

### Phase 7: Behavior tracking

- Lists of behaviors, antecedents and interventions, set per agency, with an intensity scale
- Behavior data entry from the shift note, with a monthly report
- Behavior plans per resident, and restraint use (type, length, who approved),
  which also links to an incident

### Phase 8: Health and the medical profile

- Medical profile: diagnoses, allergies, advance directives, a medication list built
  from Phase 6
- Health tracking: vitals, blood glucose, weight, seizures, sleep, intake and output,
  skin and wound
- Appointments, shown in `/calendar`
- Health screenings with due and overdue lists
- Care plans with approve and staff-acknowledge steps (extends `CareInstruction`)

### Phase 9: Billing

- Service authorizations per resident: service, units, rate, start and end, renewals
- Attendance (days present) that feeds billing
- An Illinois ROCS billing report first; other states and CMS-1500 claims later
- EVV export only where a state requires it

### Phase 10: Access, notifications and messages

- Custom roles and caseloads: staff see only the residents and homes they work with.
  This fixes Therap's "staff can see each other's notes" complaint.
- Per-user notification choices, by kind of event
- In-app messages between staff, with an audit trail (`AuditLog` already exists)

### Phase 11: Intake and person-centered planning

- A waitlist for open beds: priority, status, exit reason (separate from the sales lead pipeline)
- Intake and move-in, which starts the 30-day drill-training clock from Phase 1
- The Personal Plan document and significant life events per resident

### Phase 12: Switching from Therap

- Import residents, contacts, medications, goal programs and staff from Therap's Excel
  exports. Older notes come in as PDFs in the resident's files.
- A cut-over checklist, and one month of running both systems
- Time the switch for the client's Therap renewal date

Employment services (job coaching, employers) are left out until a client runs
supported employment.

### Small additions from the Therap scan

These reuse what we have:
- **Resident consent and rights forms.** Keep the Rights of Individuals form
  (IL 462-1201) and consents as signed documents per resident, using the existing
  e-signature and files.
- **Personal property inventory.** A short list per resident, next to the Phase 5 ledger.
- **Site visitor log.** One form per home, made with the existing form builder.

## Suggested order

Most CTK CILA clients aren't licensed yet (open question 1), so they can start on
CTK with no Therap to leave. That makes Phase 12 matter only for agencies already on
Therap; the rest of the order holds either way. The order is set by what a home needs
to run without Therap:
1. Phase 1 (homes), required for everything else.
2. Phase 6 (eMAR and the pharmacy feed) and Phase 4 (shift notes and goal programs).
   This is what the client uses Therap for today. Start the pharmacy conversation now,
   since it depends on an outside party.
3. Phase 12 (import and cut-over), timed to their renewal date.
4. Phases 2 and 3 alongside, since they are small and reuse the Calendar and digest.
5. Then Phases 10, 7, 8, 5 and 11, and Phase 9 earlier if the client bills through Therap.

## Open questions

Research notes added 2026-12-30. "Still open" marks what only the client, a vendor or
the state can answer.

### 1. Which clients would use this first?

- CTK's production data (2026-12-30): **36 clients have CILA applications** (24 active,
  12 prospects). 35 of those applications are still in draft, 4 are further along, and
  only 1 client has an issued CILA license on file.
- So most CILA clients aren't running homes yet and have no Therap to leave. **The
  easiest first users are new CILAs we license**: they can start on CTK from day one.
  Clients already on Therap, like the one scanned, come second and need Phase 12.
- The scanned Therap account's agency doesn't appear in the CRM under that name.
  Still open: confirm whether it's a CTK client under another name.
- All CILA work so far is Illinois. Other states: still open.

### 2. Which Therap modules does the client pay for, and when does it renew?

- From the scan, the account shows menus for goals (ISP), eMAR with the pharmacy
  interface, GER, T-Log, scheduling, billing, training, personal finance and employment.
  Menus don't prove a paid module, because some may be shown but not licensed.
  In use: ISP goal programs and the pharmacy feed.
- Still open: the contract and renewal date. Ask the client; this sets the cut-over date.

### 3. UI name

- Therap calls the building a "Site" and the service a "Program". Illinois rules say
  "CILA" and the state's billing uses "DD Site ID" for each residential site.
- Suggestion: **"Home"** in the UI (what owners and staff say), with a "DD Site ID"
  field on it for billing. Still open: the user's choice.

### 4. Does the client bill through Therap?

- The Therap account has a ROCS billing report, service authorizations and claims
  screens. We couldn't check for actual billing records before the session timed out.
- How Illinois DD billing works:
  - ROCS ("Reporting of Community Services") is the state's DD billing channel.
    DDD and DoIT updated it for the January 2024 rates, and providers had to download
    a new version (ACMHAI notice, Feb 2024).
  - Every day-program and residential site must bill with its **DD Site ID**, which
    sets the regional rate. Missing sites are requested on form IL462-5206.
  - Therap's billing creates ROCS fee-for-service claim files that providers upload
    to the DHS Community Reporting System (Therap release, 2016).
  - DDD mentioned technical information for "3rd Party ROCS" vendors in 2024. We
    haven't found it; the DHS ROCS pages timed out. **Ask DoIT.ROCS@illinois.gov for
    the third-party file spec** before scoping Phase 9.
- EVV: the federal rule covers in-home personal care and home health visits. DDD
  started EVV for personal support in September 2023 through HHAeXchange; live-in
  caregivers can apply for a yearly exemption. Nothing we found applies EVV to 24-hour
  CILA residential services. **Likely not needed for CILA**; confirm with
  DHS.DDDEVV@illinois.gov.
- Still open: whether the client bills through Therap today.

### 5. The pharmacy feed

- The scanned client's pharmacy is **Tarrytown Expocare**, a long-term-care pharmacy
  focused on IDD providers, with an Illinois location in Morton Grove.
- **Therap's side:** its Pharmacy Interface receives **HL7** messages one way, from
  pharmacy to Therap. Staff link each resident to the pharmacy's record, then turn
  messages into medication records. Named pharmacy systems: QS/1-Primecare,
  Speedscript, FrameworkLTC, LTC400, PROscript 2000/Prodigy (Therap releases 2018–2021).
- **Tarrytown's side:** it says it integrates with **20+ EHR platforms using HL7**,
  both inbound and outbound (Tarrytown blog, Feb 2026). It doesn't name the platforms
  or publish a spec. They offer a discovery call.
- What we'd build: an HL7 endpoint that receives pharmacy order messages (new,
  change, discontinue, status), matches them to residents, and puts them in an
  acknowledge queue, like Therap's. We'd need a secure transport (likely SFTP or a VPN
  or HTTPS endpoint) agreed with each pharmacy.
- **Next step: a call with Tarrytown Expocare** to ask for their HL7 interface spec,
  the message types, the transport and their onboarding process for a new EHR. Then
  ask the client which other pharmacies their homes use.

### 6. Clinical data: HIPAA and legal review

- Once CTK stores residents' medication, incident and care records for agencies,
  **CTK is a HIPAA business associate**. Each agency needs a signed business associate
  agreement (BAA) with us, and **every vendor that stores or sends that data for us**
  (hosting, database backups, file storage, email, SMS) needs a BAA with CTK. Encrypt
  the data at rest and in transit. HHS pages blocked automated reads, so check the
  wording against HHS's cloud-computing guidance and its sample BAA provisions.
- Still open: list our current vendors (DigitalOcean droplet, email, Twilio SMS,
  storage) and confirm each will sign a BAA, or move that data to vendors who will.
- **Illinois eMAR rules** (59 Ill. Adm. Code 116.70, amended 2017). The eMAR must support:
  - MAR fields: name, medication and dosage form, prescriber, dose, frequency or
    times, route, date and time given, latest order date, allergies, special directions
  - PRN: the conditions for giving it and a maximum dose
  - a signature roster (full name and title of everyone who initials)
  - refusals noted, with the reason, and the nurse notified
  - medication error reports within **8 hours or by the end of shift**, whichever is
    earlier, sent to the Nurse-Trainer within 7 days. The same 8-hour rule applies to
    adverse drug reaction reports.
  - medication changes recorded only by licensed staff, or on a Nurse-Trainer's instruction
  - controlled drugs: a separate count sheet per drug and a **shift count at every
    handoff**, signed by the outgoing and incoming staff
  - telephone orders signed by the nurse and countersigned by the prescriber within 10 days
  - Read from the Cornell LII copy because ilga.gov timed out; verify against ilga.gov.
- Still open: a lawyer's review of the eMAR terms and the BAA before launch.

## Sources

- 59 Ill. Adm. Code 115.320: https://ilga.gov/ftp/JCAR/AdminCode/059/059001150C03200R.html
- 59 Ill. Adm. Code 115.300: https://regulations.justia.com/states/illinois/title-59/part-115/subpart-c/section-115-300/
- FY24 DHS CILAs performance audit digest: https://auditor.illinois.gov/Audit-Reports/Performance-Special-Multi/Performance-Audits/2024_Releases/FY24-DHS-CILAs-Perf-Digest.pdf
- IL DHS CILA overview: https://www.dhs.state.il.us/?item=47487
- eResidentCare features: https://www.softwareadvice.com/long-term-care/eresidentcare-profile/
- Group-home and assisted-living software comparisons: https://www.g2.com/products/matrixcare-life-plan-community/competitors/alternatives/small-business
- Therap vs CTK CRM gap write-up (2026-12-30): https://claude.ai/artifact/LTNa8tED8jMrsNfSfg8sYM
- Therap products: https://www.therapservices.net/products/comprehensive-documentation-information-management-system-for-i-dd-providers/
- Therap price sheet (state contracts): https://www.therapservices.net/resources/MSRP-list-price-sheet-July-2025.pdf
- Therap pricing estimate: https://www.itqlick.com/therap/pricing
- Therap reviews: https://capterra.com/p/124101/Therap/reviews/ and https://www.trustradius.com/products/therap-ehr/reviews/all
- Tennessee DIDD and Therap: https://tn.gov/didd/therap.html
- Illinois DDD billing (ROCS): https://www.dhs.state.il.us/page.aspx?item=60314
- 59 Ill. Adm. Code 116.70 (MAR and documentation): https://www.law.cornell.edu/regulations/illinois/Ill-Admin-Code-tit-59-SS-116.70
- ROCS billing update and DD Site IDs (Feb 2024): https://acmhai.org/news/ddd-communication-rocs-billing-update-february-2-2024/
- Therap ROCS integration (2016): https://prnewswire.com/news-releases/therap-integrates-with-illinois-department-of-human-services-community-reporting-system-rocs-for-reporting-waiver-services-300383442.html
- Therap pharmacy interface: https://prnewswire.com/news-releases/direct-pharmacy-connections-now-available-for-therap-emar-301193322.html and https://prnewswire.com/news-releases/therap-services-includes-the-feature-to-receive-direct-messages-from-pharmacies-that-utilize-ltc400-or-proscript-2000prodigy-software-using-the-pharmacy-interface-module-301434241.html
- Tarrytown Expocare on pharmacy–EHR integration (2026): https://tarrytownexpocare.com/?p=4207
- Illinois EVV live-in exemption (May 2023): https://hfs.illinois.gov/medicalproviders/notices/notice.prn230510a.html
- Illinois EVV FAQ: https://hfs.illinois.gov/medicalproviders/electronicvisitverification/ievvfrequentlyaskedquestions.html
- HHS HIPAA cloud computing guidance: https://www.hhs.gov/hipaa/for-professionals/special-topics/cloud-computing
