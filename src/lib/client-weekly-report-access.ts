// Who sees the client weekly report (docs/client-weekly-report-plan.md)
// while it's being finished: developers only. Flip this to true when it's
// ready for the team — the button, the Reports tab and the downloads all
// follow it.
export const WEEKLY_REPORTS_FOR_EVERYONE = false;

export function canSeeWeeklyReports(role: string | null | undefined) {
  return WEEKLY_REPORTS_FOR_EVERYONE || role === "DEVELOPER";
}
