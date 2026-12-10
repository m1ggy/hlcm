// The first service checklists (docs/service-checklists-plan.md), offered as
// "Add starter checklists" on Admin → Service checklists. Written in the
// outline format of src/lib/checklist-outline.ts, so they can be edited
// there like any other.

export type StarterChecklist = { name: string; description: string; outline: string };

// From IDHS "Required Information for Completion of Step II of the CILA
// License Application" (rev. July 2025): 5 program descriptions + 24 policies.
const CILA_STEP_II = `# Program descriptions
Description of individuals to be served
Completed sample Implementation Strategies and assessment tools
> Include fully completed IDHS forms IL462-4457 Personal Plan, IL462-4455 Discovery Tool and IL462-4470 Implementation Strategy.
Completed sample individual record (John or Jane Doe)
> Every personal document and IDHS form listed in Rule 115.320 h), fully completed and clearly labeled, as for a typical individual.
Description of Services and Supports, and Provider Support Team staffing
> How the PST will be staffed and how its members will work together.
Selecting the first CILA home and readying it for BALC inspection

# Policies & procedures (Rule 115)
Admission policy (115.320)
Informed Consent policy (115.210)
Termination of services policy (115.215)
Confidentiality policy (115.250)
Restriction of rights policy (115.250)
Grievance procedure (115.250)
Rights, privacy, dignity and respect for individuals policy (115.250)
Functions of the Provider Support Team (PST) policy statement (115.220)
Sex education policy statement (115.220)
Medication administration policy and procedure (115.240)
> Include documenting missed doses and reporting medication errors.
Abuse, neglect and exploitation prevention and reporting policy (115.320)
Staff training plan (115.320)
Quality assurance plan (115.320)
Unusual incident investigation, reporting, tracking and analysis policy and procedure (115.320)
Restraint and seclusion policy (115.245)
Electronic monitoring of bedrooms policy (115.300)
Integrated competitive employment choice policy (115.220)
CILA visitors policy (115.200)
Access to own funds policy (115.220)
Use of individual space in the bedroom policy (115.300)
Choice of roommate or single occupancy policy (115.300)
Residency agreements and housing rights policy (115.200)
Lease holders policy for agency-leased and individually controlled homes (115.200)
All Attachment A policies for the HCBS Settings Rule`;

// From the team's CRM_Proposed_Enhancements.xlsx (List of Services & Tasks):
// CILA Step I, Preliminary through filing, grouped by milestone.
const CILA_STEP_I = `# Client onboarding
Client intake and engagement
> Intake form
Validate the submitted intake form
Prepare the Consulting Agreement
Review and issue the Consulting Agreement
> Consulting Agreement for signature; invoice
Complete signing of the Consulting Agreement
> Signed Consulting Agreement; invoice and payment records
Send the welcome letter

# Business domain and email setup
Confirm the roster of officials named on the application
Set up the business domain under the agency's legal name
Set up the general mailbox for IDHS correspondence

# Business and federal setup
Check entity name availability
Apply for Articles for the selected entity
> Articles of Incorporation or Organization (stamped)
Develop bylaws, consents and minutes
Collect the client's information for the FEIN application
Prepare and file the FEIN request
> IRS EIN Determination Letter or EIN Confirmation Letter

# New Provider Orientation
NPO registration for every individual named on the application
NPO Session 1
NPO Session 2
NPO Session 3
> Written confirmation of NPO credits

# Step I application
Request the CILA application form from BALC
Complete every field of the application
Draft CILA policies (Parts 115, 116, 50 and 120)
> Policies and procedures; HCBS Settings Rule documents; policy reference matrix
Background checks
> Results in the format BALC requires
Nonrefundable application fee ($200)
> Fee cover letter; payment record
Required statements, attestations, governing body minutes and mission statement

# Review and submission
Internal review
Finalize the application packet
> Consolidated packet; final checklist; cover letters
File the Step I packet with BALC and save the submission records`;

export const STARTER_CHECKLISTS: StarterChecklist[] = [
  { name: "CILA Step II application", description: "IDHS requirements for Step II of the CILA license application (rev. July 2025).", outline: CILA_STEP_II },
  { name: "CILA Step I application", description: "Onboarding through filing the Step I packet with BALC.", outline: CILA_STEP_I },
];
