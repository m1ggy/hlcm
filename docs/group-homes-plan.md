# Group homes (plan, 2026-12-02)

Support for clients that run group homes, such as Illinois CILAs: several residents
living in one house, with staff working 24/7 shifts there. Research done 2026-12-02.
**Not started. Waiting on the open questions at the bottom.**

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

**What this means for us.** We shouldn't try to rebuild Therap. It took them 20 years,
and in states that require it, nobody can switch away. Two realistic positions:

1. **Lightweight alternative for small homes.** A 1–4 home CILA owner pays per module
   for Therap, or runs on paper and binders. If we cover Phases 1–4 well, especially
   mobile shift notes and incidents, small homes get "Therap-lite" plus licensing
   in one place.
2. **Complement Therap.** Agencies that keep Therap for clinical records and billing
   still need what Therap is weak at, and what CTK already does:
   - licensing and renewals
   - the compliance calendar and state-visit readiness (Phase 2)
   - staff credentials
   - the office side: tasks, EOD, invoices

Recommendation: start with **position 2**. Phases 2 and 3 are useful whether or not a
client uses Therap. Move toward position 1 only if small-home clients ask for shift
notes and an eMAR. Ask the boss which clients they have in mind and whether those
clients use Therap now.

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

### Phase 4: Shift notes and handoff

- `ShiftNote`: one note for each resident on each shift. Each note has:
  - mood or behavior, chosen from a short picklist, plus free text
  - optional goal tallies (see below)
- The clock-out flow asks for a note on every resident who doesn't have one yet,
  the same way it nudges with the visit checklist today.
- A **handoff log** for each home: free text for the next shift. "Incoming" staff see
  it when they clock in.
- Goals: `ResidentGoal` (taken from the Personal Plan) with a simple count or yes/no
  for each shift. Gives a monthly progress summary for the plan review.

### Phase 5: Resident money

- `ResidentLedgerEntry`: date, amount in or out, category, receipt file, entered by.
- A running balance for each resident and a monthly statement PDF.
- Keep it simple: this is the resident's own allowance, not the agency's billing.

### Phase 6: eMAR (optional, only if clients ask)

The most valuable feature and the biggest risk.
- In-house version only:
  - `Medication` (resident, name, dose, route, times, PRN flag, start and end dates)
  - `MedPass` (scheduled time, given / refused / held / missed, who, when, note)
  - A "meds due now" list for each home on the caregiver's screen
  - Alerts for missed doses
  - A monthly MAR printout
- **No pharmacy integration** in v1.
- Liability: we need a clear statement that the agency is responsible for clinical
  accuracy. Talk to the user before building.

## Suggested order

Phase 1, then 2, then 3. Phase 1 is required for everything else. Phase 2 reuses the
Calendar and digest, and matches what clients ask CTK about at license time. Phase 3 is
small and fixes a documented problem. Phases 4 and 5 come after, based on client
feedback. Phase 6 only on request.

## Open questions

1. Which clients would use this first? Are they Illinois CILAs only, or other states and license types too?
2. Do those clients already use the care workspace (`careEnabled`), or another tool like Therap? If Therap, what would make them switch, or should we only cover the compliance pieces (Phases 2 and 3)?
3. Name in the UI: "Home", "Site", "House" or "Residence"? (The model is `CareHome` to avoid a clash with `linked-home.ts`.)
4. Should residents get the existing care-recipient invoicing (room and board), or is billing out of scope like it was for client care v1?
5. eMAR: in or out?

## Sources

- 59 Ill. Adm. Code 115.320: https://ilga.gov/ftp/JCAR/AdminCode/059/059001150C03200R.html
- 59 Ill. Adm. Code 115.300: https://regulations.justia.com/states/illinois/title-59/part-115/subpart-c/section-115-300/
- FY24 DHS CILAs performance audit digest: https://auditor.illinois.gov/Audit-Reports/Performance-Special-Multi/Performance-Audits/2024_Releases/FY24-DHS-CILAs-Perf-Digest.pdf
- IL DHS CILA overview: https://www.dhs.state.il.us/?item=47487
- eResidentCare features: https://www.softwareadvice.com/long-term-care/eresidentcare-profile/
- Group-home and assisted-living software comparisons: https://www.g2.com/products/matrixcare-life-plan-community/competitors/alternatives/small-business
- Therap products: https://www.therapservices.net/products/comprehensive-documentation-information-management-system-for-i-dd-providers/
- Therap price sheet (state contracts): https://www.therapservices.net/resources/MSRP-list-price-sheet-July-2025.pdf
- Therap pricing estimate: https://www.itqlick.com/therap/pricing
- Therap reviews: https://capterra.com/p/124101/Therap/reviews/ and https://www.trustradius.com/products/therap-ehr/reviews/all
- Tennessee DIDD and Therap: https://tn.gov/didd/therap.html
- Illinois DDD billing (ROCS): https://www.dhs.state.il.us/page.aspx?item=60314
