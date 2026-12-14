// The service checklists offered as "Add starter checklists" on Admin → Service
// checklists (docs/service-checklists-plan.md). Written in the outline format of
// src/lib/checklist-outline.ts: "# " starts a section, "> " lines are the
// details the client sees, and "[+30d]" makes an item due 30 days after the
// checklist is added. Once loaded, each is edited in the form like any other.
//
// Sources (in docs/, not committed): "CTK - CILA Step I, II and III Task
// Checklists" (Steps I–III, with the Rule 115 policy list from the IDHS Step II
// requirements, rev. July 2025), "ACE HOME CARE OPENING CHECKLIST" and "MCO Step
// by Step Instruction Guide". Only the general steps were taken: no client's
// numbers, logins or call notes.

export type StarterChecklist = {
  name: string;
  description: string;
  outline: string;
  /** Made in the client's Files when the checklist is added. */
  folders?: { name: string; description: string }[];
  /** Folder name → the tasks (by title) whose uploads can land in it. A task can be in several. */
  taskFolders?: Record<string, string[]>;
};

// CILA Step I folders, from the "Folder List" sheet of the team's
// CRM_Proposed_Enhancements.xlsx (Step 2 and post-license are still blank there).
const CILA_STEP_I_FOLDERS = [
  ["01 – Client Onboarding & Engagement", "Welcome letter, signed Consulting Agreement, invoice and payment records, completed intake form, NPO registration and attendance confirmations, client briefing records"],
  ["02 – CILA Licensure Application Form", "Official application form, completed application, signed application where required, supporting application information"],
  ["03 – IRS & Tax Documents", "IRS EIN Determination Letter or EIN Confirmation Letter, relevant IRS correspondence"],
  ["04 – Legal & Corporate Documents", "Articles of Incorporation or Organization, By-laws, corporate registration documents"],
  ["05 – Required Statements, Attestations & Affidavits", "Required notarized statements, signed declarations concerning convictions and other applicable attestations"],
  ["06 – Background Checks & Fingerprinting", "Illinois State Police fingerprint results, sealed-copy mailing records, delivery confirmation"],
  ["07 – Governing Body Meeting Minutes & Mission Statement", "Minutes approving the pursuit of CILA licensure, approval of mission statement, final mission statement"],
  ["08 – Policies & Procedures – HCBS Settings Rule", "Description of individuals served, philosophy of services, description of services, Attachment A, HCBS policies, policy reference matrix"],
  ["09 – Cover Letters & Submission Documents", "Application submission cover letter, application fee cover letter, fingerprint results submission cover letter"],
  ["10 – Final Application Packet & Submission Records", "Consolidated application packet, final checklist, approved documents, submission confirmations, mailing records, BALC correspondence and reviewer feedback"],
].map(([name, description]) => ({ name, description }));

const [F01, F02, F03, F04, F05, F06, F07, F08, F09, F10] = CILA_STEP_I_FOLDERS.map((f) => f.name);
// Tasks that make no document (domain setup, mock interviews…) stay unlinked.
const CILA_STEP_I_TASK_FOLDERS: Record<string, string[]> = {
  [F01]: [
    "Client intake and engagement",
    "Validate the submitted Intake Form",
    "Prepare the Consulting Agreement",
    "Review and issue the Consulting Agreement",
    "Complete signing of the Consulting Agreement",
    "Send the Welcome Letter",
    "NPO registration for every individual named on the application",
    "NPO Session 1",
    "NPO Session 2",
    "NPO Session 3",
  ],
  [F02]: ["Confirm the roster of officials to be named on the application", "Request the CILA Application Form", "Complete the application, all fields"],
  [F03]: ["Collect the client's information for the FEIN application", "Prepare and file the FEIN request"],
  [F04]: ["Check entity name availability", "Apply for Articles for the selected entity", "Develop bylaws, consents and minutes"],
  [F05]: ["Prepare the required statements, attestations, governing body minutes and mission statement"],
  [F06]: ["Background check"],
  // Same task as 05: the minutes and mission statement go here, the attestations there.
  [F07]: ["Prepare the required statements, attestations, governing body minutes and mission statement", "Develop bylaws, consents and minutes"],
  [F08]: ["Prepare the CILA policies (Parts 115, 116, 50 and 120)"],
  [F09]: ["Nonrefundable application fee ($200)"],
  [F10]: [
    "Conduct the internal review",
    "Finalize the application packet",
    "File the Step I packet with BALC and save the submission records",
    "Log any BALC deficiency letter, set the 30-day due date, prepare the response and get client sign-off",
    "Close out follow-up requests from BALC",
    "Save the Step II Advancement Notice; issue the Step II invoice or agreement",
    "Step II Advancement Notice saved in the CRM",
  ],
};

const CILA_STEP_I = `# Client onboarding (P0)
Client intake and engagement
> Who: VA · Stage: S1 WCD
> Done when: Intake form received
Validate the submitted Intake Form
> Who: VA · Stage: S1 WCD
> Done when: Intake form validated
Prepare the Consulting Agreement
> Who: VA · Stage: S1 WCD
> Done when: Consulting Agreement prepared
Review and issue the Consulting Agreement
> Who: VA · Stage: S1 WCD
> Done when: Sent for signature; invoice issued
Complete signing of the Consulting Agreement
> Who: VA · Stage: S1 WCD
> Done when: Signed agreement; invoice and payment records on file
Send the Welcome Letter
> Who: VA · Stage: S1 WCD
> Done when: Welcome letter sent

# Business domain and email setup
Confirm the roster of officials to be named on the application
> Who: VA · Stage: S1 CAP
> Done when: Roster of named individuals
Set up the business domain under the agency legal name
> Who: VA · Stage: S1 CAP
> Done when: Domain registration record
Set up the general mailbox for IDHS correspondence
> Who: VA · Stage: S1 CAP
> Done when: Mailbox and routing rules record

# Business setup and federal setup
Check entity name availability
> Who: VA · Stage: S1 CAP
> Done when: Name availability search result
Apply for Articles for the selected entity
> Who: VA · Stage: S1 CAP
> Done when: Stamped Articles of Incorporation or Organization
Develop bylaws, consents and minutes
> Who: VA · Stage: S1 CAP
> Done when: Bylaws; consents; governing body minutes
Collect the client's information for the FEIN application
> Who: VA · Stage: S1 CAP
> Done when: Client information for the FEIN request
Prepare and file the FEIN request
> Who: VA · Stage: S1 CAP
> Done when: IRS EIN letter

# New Provider Orientation
NPO registration for every individual named on the application
> Who: Client · Stage: S1 CAP
> Done when: NPO registration confirmations
NPO Session 1
> Who: Client · Stage: S1 CAP
> Done when: Attendance confirmation
NPO Session 2
> Who: Client · Stage: S1 CAP
> Done when: Attendance confirmation
NPO Session 3
> Who: Client · Stage: S1 CAP
> Done when: Written confirmation of NPO credits

# Step I application development
Request the CILA Application Form
> Who: VA · Stage: S1 CAP
> Done when: Request to BALC; form as released
Complete the application, all fields
> Who: VA · Stage: S1 CAP
> Done when: Completed CILA application form
Prepare the CILA policies (Parts 115, 116, 50 and 120)
> Who: VA · Stage: S1 CAP
> Done when: Policies; HCBS Settings Rule documents; policy reference matrix
Background check
> Who: VA · Stage: S1 CAP
> Done when: Results in the format BALC requires
Nonrefundable application fee ($200)
> Who: VA · Stage: S1 CAP
> Done when: Fee cover letter; payment record
Prepare the required statements, attestations, governing body minutes and mission statement
> Who: VA · Stage: S1 CAP
> Done when: Notarized statements; signed declarations; minutes; mission statement

# Supervisor review and submission
Conduct the internal review
> Who: OM · Stage: S1 SVR
> Done when: Reviewer comments
Finalize the application packet
> Who: VA · Stage: S1 RTS
> Done when: Consolidated packet; final checklist; cover letters
File the Step I packet with BALC and save the submission records
> Who: VA · Stage: S1 RTS
> Done when: Submission confirmations; mailing records

# Corrections and approval
Log any BALC deficiency letter, set the 30-day due date, prepare the response and get client sign-off
> Who: VA / OM · Stage: S1 COR
> Done when: Response sent within 30 days
Schedule the IDHS technical assistance session and mock interview with the client
> Who: VA · Stage: S1 APM
> Done when: Dates confirmed

# Technical assistance and interviews
Conduct the Technical Assistance session
> Who: President / OM · Stage: CMK
> Done when: Session notes
IDHS mock interview (70 to pass)
> Who: Client · Stage: WMK
> Done when: Mock interview score record
Close out follow-up requests from BALC
> Who: VA · Stage: WMK
> Done when: BALC correspondence and responses

# Remediation, oral exam and hearing
Record the IDHS mock result; if failed, run a remediation plan and retest
> Who: VA / OM · Stage: MKF or MKP
> Done when: Result logged
Hold CTK's oral exam mock before the BALC oral interview
> Who: President / OM · Stage: COM
> Done when: Mock notes in CRM
Record the BALC oral interview result; if failed, discuss a hearing request with Ms. Nelia
> Who: VA · Stage: WOE, OEF, hearing
> Done when: Result logged
Save the Step II Advancement Notice; issue the Step II invoice or agreement
> Who: VA / Bookkeeper · When: On approval
> Done when: Notice in CRM; invoice sent

# Ready for Step II
BALC oral interview passed
Step II Advancement Notice saved in the CRM
Step II agreement signed or Step II payment received`;

const CILA_STEP_II = `# Start Step II
Confirm the Step II agreement and payment
> Who: Bookkeeper / OM · Stage: S2 CAP
> Done when: Recorded in CRM
Send the client the IDHS Step II requirements and CTK's information request
> Who: VA · Stage: S2 CAP
> Done when: Request sent

# Step II documents
Write the description of individuals to be served
> Who: VA · Stage: S2 CAP
> Done when: Draft complete
Prepare the sample Personal Plan (IL462-4457), Discovery Tool (IL462-4455) and Implementation Strategy (IL462-4470)
> Who: VA · Stage: S2 CAP
> Done when: All three forms complete
Build the John or Jane Doe sample individual record with every item in 115.320(h), each section labeled
> Who: VA · Stage: S2 CAP
> Done when: Record complete
Write the services and supports description and how the Provider Support Team will be staffed
> Who: VA · Stage: S2 CAP
> Done when: Draft complete
Write the first home plan: how the home will be chosen and readied for BALC
> Who: VA · Stage: S2 CAP
> Done when: Draft complete
Prepare the projected two-year operating budget with the client's numbers
> Who: VA / OM · Stage: S2 CAP
> Done when: Budget approved by client
Include every Attachment A HCBS settings policy
> Who: VA · Stage: S2 CAP
> Done when: All present
Check that no document is copied from another client or the rule text
> Who: OM · Stage: S2 SVR
> Done when: Check done

# Policies & procedures (Rule 115)
Admission policy (115.320)
Informed Consent policy (115.210)
Termination of services policy (115.215)
Confidentiality policy (115.250)
Restriction of rights policy (115.250)
Grievance procedure (115.250)
Rights, privacy, dignity and respect policy (115.250)
Functions of the Provider Support Team policy statement (115.220)
Sex education policy statement (115.220)
Medication administration policy and procedure (115.240)
Abuse, neglect and exploitation prevention and reporting policy (115.320)
Staff training plan (115.320)
Quality assurance plan (115.320)
Unusual incident investigation and reporting policy (115.320)
Restraint and seclusion policy (115.245)
Electronic monitoring of bedrooms policy (115.300)
Integrated competitive employment choice policy (115.220)
CILA visitors policy (115.200)
Access to own funds policy (115.220)
Use of individual space in the bedroom policy (115.300)
Choice of roommate or single occupancy policy (115.300)
Residency agreements and housing rights policy (115.200)
Lease holders policy (115.200)

# Review, submission and provisional license
Quality review against the Step II Readiness Checklist
> Who: OM · Stage: S2 SVR
> Done when: All items Yes or N/A
Send to the client for review and signatures
> Who: VA · Stage: S2 RTS
> Done when: Signed copies back
Submit the Step II package to BALC; save the sent email
> Who: VA · Stage: S2 SUB
> Done when: Sent email in CRM
Log any Plan of Correction or deficiency, set the due date, respond and get client sign-off
> Who: VA / OM · Stage: S2 COR
> Done when: Response sent on time
Save the provisional license; tell the client, Ms. Nelia and the team; diary the expiry and 18-month deadline
> Who: VA · Stage: S2 ACC
> Done when: License in CRM; dates diaried
Register the client for any courses IDHS assigns after the license
> Who: VA · Stage: S2 ACC
> Done when: Registrations saved
Issue the Step III agreement or invoice
> Who: Bookkeeper / OM · Stage: S2 ACC
> Done when: Sent

# Ready for Step III
Provisional license received and saved
License expiry and 18-month deadline in the CRM
Step III agreement signed or Step III payment received`;

const CILA_STEP_III = `# DDD enrollment and systems
Confirm or obtain the agency NPI [+7d]
> Who: VA · When: Week 1
> Done when: NPI on file
Prepare the DDD enrollment packet (cover letter, W-9, IL462-1246 Part A, FTP Registration, IL444-2022, license copy, IRS letters) [+7d]
> Who: VA · When: Week 1
> Done when: Packet sent to DDD
Track the four-digit DHS provider ID from DDD
> Who: VA · When: After packet
> Done when: ID saved in CRM
Enroll in IMPACT after the W-9 is submitted, listing owners, CEO and board
> Who: VA / Client · When: After W-9
> Done when: IMPACT approval saved
Set up ROCS, CIRAS and the Capacity Management Application
> Who: VA · When: After DHS ID
> Done when: Logins saved in CRM
Receive the Public Health Number letter and register in the Health Care Worker Registry portal
> Who: VA · When: After DHS ID
> Done when: Registry access working
Set up direct deposit with the Illinois Comptroller and sign up for DDD updates [+21d]
> Who: VA / Client · When: Week 2–3
> Done when: Confirmations saved

# Required personnel
Confirm the Executive Director and Residential Services Director are named and qualified [+30d]
> Who: OM · When: Month 1
> Done when: Resumes on file
Confirm the QIDP (CTK QIDP services or the client's own) [+30d]
> Who: OM / President · When: Month 1
> Done when: QIDP named
Confirm the RN, RN Nurse-Trainer certification and 24/7 medication consultation [+30d]
> Who: OM · When: Month 1
> Done when: License and certificate on file
Set up the behavior management and human rights committees with a chairperson [+30d]
> Who: VA / Client · When: Month 1
> Done when: Members and chair listed

# Staff checks and training
Run the Health Care Worker Registry check within 30 days of each start date, with fingerprints
> Who: VA / Client · When: Before hire
> Done when: Results in staff file
Run DCFS CANTS, Illinois Sex Offender Registry and HFS OIG sanctions checks
> Who: VA · When: Before hire
> Done when: Results in staff file
Schedule DSP, medication administration, First Aid/CPR and OIG Rule 50 training; designate an OIG Liaison
> Who: VA / Client · When: Before working alone
> Done when: Certificates on file
Document education (TABE if needed) and keep the written training plan
> Who: VA · When: At hire
> Done when: Training records complete
Diary yearly rechecks and training renewals
> Who: VA · When: At hire
> Done when: Reminders in CRM

# Home readiness and first admission
Confirm the home meets the site rules and every Property Preparation item
> Who: VA / Client · When: Before lease or purchase
> Done when: Property checklist complete
Arrange the fire, local and other inspections; save the reports
> Who: Client / VA · When: Before BALC visit
> Done when: Reports on file
Request the BALC pre-occupancy inspection and record the result
> Who: VA · When: When home is ready
> Done when: Approval saved
Run the Pre-Survey Readiness Checklist and review the survey tools with the client; offer the CTK mock survey
> Who: OM · When: Before first admission
> Done when: Checklist all Yes or N/A
Coordinate the first referral and admission with the ISC agency; post the vacancy in the CMA
> Who: VA / Client · When: After BALC approval
> Done when: First individual admitted
Track the BALC visit and full license; offer QIDP, nurse and post-license support
> Who: OM / President · When: After admission
> Done when: Full license saved; case closed or moved to support

# Case complete
Full CILA license saved in the CRM
Client handed to post-license support or the case closed`;

const HOME_CARE_OPENING = `# Company information
Company name, logo and address
> Done when: Recorded
Office hours
> Done when: Recorded
Company email, phone and fax
> Done when: Domain email, phone and fax set up
Company website address
> Done when: Website live
Agency manager / administrator named
> Done when: Name recorded
Social media accounts
> Done when: Accounts listed

# Registrations
Incorporate with the Illinois Secretary of State ($150, or $250 expedited) [+30d]
> When: Month 1
> Done when: File number recorded
Get the EIN from the IRS [+30d]
> When: Month 1
> Done when: EIN letter on file
Register with the Illinois Department of Human Rights ($81.80) [+30d]
> When: Month 1
> Done when: IDHR number recorded
Register for state taxes on mytax.illinois.gov [+30d]
> When: Month 1
> Done when: Business income, unemployment and withholding numbers recorded
Apply for the NPI through NPPES [+30d]
> When: Month 1
> Done when: NPI recorded
Obtain a DUNS number [+30d]
> When: Month 1
> Done when: DUNS recorded
Apply for IDPH home care agency licensure ($1,500) with a Certificate of Good Standing ($25) [+60d]
> When: Month 2
> Done when: License number and expiry recorded
Get general liability, workers' comp and professional liability insurance [+60d]
> When: Month 2
> Done when: Policies and effective dates on file
Buy and post the required labor law posters [+60d]
> When: Month 2
> Done when: Posted in office
Register with the Illinois Department of Aging (business plan required) [+120d]
> When: Month 4
> Done when: Provider number recorded
Register as a Veterans Home Care provider [+120d]
> When: Month 4
> Done when: Provider number recorded
Create the IDPH web portal account [+120d]
> When: Month 4
> Done when: Account working
Provide one veteran client for VA certification [+120d]
> When: Month 4
> Done when: Client named

# Franchise requirements (franchise clients only)
Franchise agreement signed; FDD receipt acknowledged (14-day wait) [+30d]
> When: Month 1
> Done when: Dates recorded
Office space secured (min. 200 sq ft) [+60d]
> When: Month 2
> Done when: Lease signed
Technology: QuickBooks Online, SmartCare EVV, professional email [+60d]
> When: Month 2
> Done when: Accounts active
Website and marketing materials per franchise standards [+90d]
> When: Month 3
> Done when: Live and ordered
Franchise training completed [+90d]
> When: Month 3
> Done when: Certificate received
Banking: checking, savings and merchant services [+120d]
> When: Month 4
> Done when: Accounts open
Initial staff hired: office manager, clinical supervisor, caregivers [+90d]
> When: Month 3
> Done when: Names recorded

# Corporate documents
Corporate documents, business plan, bylaws and minutes [+30d]
> When: Month 1
> Done when: On file
IRS Form 2553 [+30d]
> When: Month 1
> Done when: Filed if electing S-corp

# Policies, handbooks and packets
Administrative policies and forms [+90d]
> When: Month 3
> Done when: Complete
Client care policies and forms [+90d]
> When: Month 3
> Done when: Complete
Personnel policies and forms [+90d]
> When: Month 3
> Done when: Complete
Employee handbook [+90d]
> When: Month 3
> Done when: Complete
Orientation handbook with SmartCare manual [+90d]
> When: Month 3
> Done when: Complete
State survey handbook [+90d]
> When: Month 3
> Done when: Complete
Website and marketing handbook [+90d]
> When: Month 3
> Done when: Complete
Training and development handbook [+90d]
> When: Month 3
> Done when: Complete
Client admission packet and employee packet [+90d]
> When: Month 3
> Done when: Complete
Client and employee lists (current and past)
> When: Month 3–4
> Done when: Lists on file

# Original forms
Elder abuse pledge, emergency profile and 90-day supervisory visit forms [+90d]
> When: Month 3
> Done when: Forms ready
Terms of service agreement, client bill of rights and complaint record [+90d]
> When: Month 3
> Done when: Forms ready
Client care portfolio, suggestion, risks summary, profile and service plan forms [+90d]
> When: Month 3
> Done when: Forms ready
Visitation checklist, doctor visit report and daily log sheet [+90d]
> When: Month 3
> Done when: Forms ready
Employee profile / competency evaluation and auto insurance confirmation [+90d]
> When: Month 3
> Done when: Forms ready
Initial and annual training checklist [+90d]
> When: Month 3
> Done when: Forms ready
Label and bind all handbooks and forms [+90d]
> When: Month 3
> Done when: Printed

# Pre-launch
All licenses and permits obtained [+120d]
> When: Month 4
> Done when: All on file
Insurance policies active; office equipped and operational [+60d]
> When: Month 2
> Done when: Confirmed
All handbooks and forms printed and organized [+90d]
> When: Month 3
> Done when: Binders ready
Technology tested; QA procedures in place [+120d]
> When: Month 4
> Done when: Confirmed
Marketing launched; referral sources contacted
> When: Month 3–4
> Done when: Campaign live; contacts logged
Grand opening planned; soft launch with test clients [+120d]
> When: Month 4
> Done when: Completed`;

const PAYER_ENROLLMENT = `# Before you apply
NPI, IRS EIN letter and IDPH license on file
> Who: VA
> How: All three saved to the client's files
Enroll in IMPACT as an Atypical Agency
> Who: VA / Client
> How: Owner identity proofing, then steps 1–14; allow 4–8 weeks. Done when the IMPACT provider number is saved
Apply to DRS Home Services Program (Medicaid vendor)
> Who: VA
> How: Email DHS.HSPAgency@illinois.gov. Step 1 documents, Step 2 compliance review, Step 3 IMPACT. Homemaker agencies need 3 years' in-home experience

# Standard packet
Current signed W-9
> Who: VA
> How: On file
Certificate of liability insurance
> Who: VA
> How: On file
Universal IAMHP roster (one line per Medicaid waiver number)
> Who: VA
> How: From iamhp.net/providers
Disclosure of Ownership form and IRS TIN letter
> Who: VA
> How: On file

# Medicaid health plans
Join Meridian Health Plan
> Who: VA
> How: ilmeridian.com → Join our Network → Network Intake Form, “HCBS Waiver”. Upload W-9, insurance, IAMHP roster. Reply within 20 business days; sign the agreement
Join Aetna Better Health of IL
> Who: VA
> How: Join-network intake form or Provider Services 1-866-329-4701. Return W-9, roster and Disclosure of Ownership by email
Join Blue Cross Community Health Plans (BCBS IL)
> Who: VA
> How: Letter of interest to Professional_Government_Contracting@bcbsil.com with NPI, TIN, IDPH license, waiver numbers, counties. Roster + attestation. BCCHP training after contract
Join CountyCare
> Who: VA
> How: countycare.com/providers → vendor gateway → create account → Requests → Provider Agreement
Join Humana (FIDE SNP and HealthChoice Illinois)
> Who: VA
> How: LTSS line 800-626-2741 or ILProviderRelations@humana.com. Ask if accepting homemaker providers in Cook County; one contract or two
Join UnitedHealthcare Community Plan
> Who: VA
> How: uhcprovider.com: One Healthcare ID, connect TIN, submit the join request. Save the reference number
Register on Availity
> Who: VA
> How: Portal only: add organization, TIN, NPI; then use each plan's Payer Space

# Workers' comp networks
Apply to IHCS (Homemaker / Companion category)
> Who: VA
> How: Closest fit of the workers' comp networks
Apply to Orchid Medical (Sedgwick's home care network)
> Who: VA
> How: careworks.com ancillary care network request
Apply to CorVel
> Who: VA
> How: National_PPO@CorVel.com; complete the Provider Information Template; ask about Chicago-area referrals
Ask Gallagher Bassett and The Hartford which networks they use; join those
> Who: VA
> How: No direct application. Likely Enlyte (Coventry) or CorVel

# Check again later
VA Community Care Network (Optum, Region 2)
> Who: VA
> How: Closed to new providers; call 844-839-6108 periodically
TriWest (TRICARE West, VA CCN Next Gen)
> Who: VA
> How: Watch for the 2027 task orders; TRICARE rarely pays for homemaker care
Introduce the agency to local Concentra centers (referrals)
> Who: VA
> How: Only after joining the workers' comp networks`;

export const STARTER_CHECKLISTS: StarterChecklist[] = [
  { name: "CILA Step I", description: "From the signed consulting agreement to the Step II Advancement Notice.", outline: CILA_STEP_I, folders: CILA_STEP_I_FOLDERS, taskFolders: CILA_STEP_I_TASK_FOLDERS },
  { name: "CILA Step II", description: "Program descriptions, sample records and the 23 Rule 115 policies, through the provisional license.", outline: CILA_STEP_II },
  { name: "CILA Step III", description: "DDD enrollment, personnel, staff checks and home readiness, through the first admission and full license.", outline: CILA_STEP_III },
  { name: "Home care agency opening", description: "Opening a non-medical home care agency in Illinois, months 1 to 4. Untick the franchise section for non-franchise clients.", outline: HOME_CARE_OPENING },
  { name: "Payer & MCO enrollment", description: "Getting a home care agency into Medicaid health plans and workers' comp networks, in the order it has to happen.", outline: PAYER_ENROLLMENT },
];

/** Earlier starters these replace: "Add starter checklists" turns them off (it never deletes them). */
export const RETIRED_STARTER_NAMES = ["CILA Step I application", "CILA Step II application"];

/** A starter task's folders, by its title, in the folder list's order. */
export function starterTaskFolders(starter: StarterChecklist, title: string): string[] {
  return Object.entries(starter.taskFolders ?? {})
    .filter(([, titles]) => titles.includes(title))
    .map(([folder]) => folder);
}
