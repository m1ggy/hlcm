import { db, tenantDb } from "@/lib/db";
import { OPEN_WORK_STATUSES } from "@/lib/work";
import { homeOrgAssignments } from "@/lib/workspace-assignments";
import { STUCK_AFTER_REPORTS, addDays, repeatedByPerson, teamPeople, type RepeatedLine } from "@/lib/team-updates";

// The morning digest's additions (docs/service-checklists-plan.md, Phase 3),
// run in the managing company's own scope:
// - each person's overdue / soon-due checklist items in client workspaces;
// - for managers, end-of-day lines stuck on report after report.

export type DigestChecklistItem = { workspace: string; checklist: string; title: string; due: string; overdue: boolean };

/**
 * Open checklist items assigned to the home org's people in the client
 * workspaces they're assigned to now, due by `today + withinDays` (overdue
 * included), by home person. `today` is YYYY-MM-DD in the home org's zone.
 */
export async function checklistItemsDueByPerson(homeOrgId: string, today: string, withinDays: number) {
  const until = new Date(`${addDays(today, withinDays)}T23:59:59.999Z`);
  const byOrg = new Map<string, { name: string; linkedToHome: Map<string, string> }>();
  for (const a of await homeOrgAssignments(homeOrgId)) {
    if (!a.active) continue;
    const entry = byOrg.get(a.org.id) ?? { name: a.org.name, linkedToHome: new Map() };
    entry.linkedToHome.set(a.linkedUserId, a.homeUserId);
    byOrg.set(a.org.id, entry);
  }
  const out = new Map<string, DigestChecklistItem[]>();
  for (const [orgId, { name, linkedToHome }] of byOrg) {
    const tasks = await tenantDb(orgId).workTask.findMany({
      where: {
        status: { in: OPEN_WORK_STATUSES },
        dueDate: { lte: until },
        project: { checklistName: { not: null }, status: { notIn: ["ARCHIVED", "DONE"] } },
        assignees: { some: { userId: { in: [...linkedToHome.keys()] } } },
      },
      orderBy: { dueDate: "asc" },
      select: { title: true, dueDate: true, project: { select: { name: true } }, assignees: { select: { userId: true } } },
    });
    for (const t of tasks) {
      const due = t.dueDate!.toISOString().slice(0, 10);
      for (const a of t.assignees) {
        const homeId = linkedToHome.get(a.userId);
        if (!homeId) continue;
        const list = out.get(homeId) ?? [];
        list.push({ workspace: name, checklist: t.project.name, title: t.title, due, overdue: due < today });
        out.set(homeId, list);
      }
    }
  }
  return out;
}

/**
 * Lines stuck on the latest reports (3+ in a row, no status change), by
 * person: the most recent report day in the week before `today`.
 */
export async function stuckLinesByPerson(today: string): Promise<{ day: string | null; people: { name: string; lines: RepeatedLine[] }[] }> {
  const latest = await db.eodReport.findFirst({
    where: { reportDate: { lt: new Date(`${today}T00:00:00Z`), gte: new Date(`${addDays(today, -7)}T00:00:00Z`) } },
    orderBy: { reportDate: "desc" },
    select: { reportDate: true },
  });
  if (!latest) return { day: null, people: [] };
  const day = latest.reportDate.toISOString().slice(0, 10);
  const people = await teamPeople();
  const streaks = await repeatedByPerson(
    day,
    people.map((p) => p.id)
  );
  return {
    day,
    people: people
      .map((p) => ({ name: p.name, lines: (streaks.get(p.id) ?? []).filter((l) => l.reports >= STUCK_AFTER_REPORTS) }))
      .filter((p) => p.lines.length > 0),
  };
}
