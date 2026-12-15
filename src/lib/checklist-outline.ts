// A service checklist template written as plain text (docs/service-checklists-plan.md),
// so admins can add, edit and reorder items in one box:
//
//   # Program descriptions
//   Description of individuals to be served [+7d]
//   > Who the agency will serve, and their needs.
//   Admission policy (115.320)
//
// "# " starts a section, every other line is an item, "> " lines add details
// to the item above, and a trailing "[+14d]" makes it due 14 days after the
// checklist's start date. Pure, so the editor's preview and the server agree.

export type OutlineItem = { section: string | null; title: string; description: string | null; dueOffsetDays: number | null };

export const MAX_CHECKLIST_ITEMS = 300;

/** One row of a checklist table (a task made from a checklist item). */
export type ChecklistRow = {
  id: string;
  title: string;
  description: string | null;
  section: string | null;
  status: "TODO" | "IN_PROGRESS" | "IN_REVIEW" | "BLOCKED" | "DONE" | "CANCELLED";
  /** YYYY-MM-DD. */
  dueDate: string | null;
  /** The workspace's calendar day it was finished (YYYY-MM-DD), when done. */
  completedDay: string | null;
  completedBy: string | null;
  assignees: { id: string; name: string }[];
  fileCount: number;
  /** Needs a file to finish, and none is on it or in its folders yet. */
  waitingOnFile?: boolean;
  clientVisible: boolean;
};

const DUE = /\s*\[\s*\+?\s*(\d{1,3})\s*d?\s*\]\s*$/i;

export function parseOutline(text: string): { items: OutlineItem[]; errors: string[] } {
  const items: OutlineItem[] = [];
  const errors: string[] = [];
  let section: string | null = null;
  text.split(/\r?\n/).forEach((raw, i) => {
    const line = raw.trim();
    if (!line) return;
    if (line.startsWith("#")) {
      section = line.replace(/^#+\s*/, "").trim().slice(0, 200) || null;
      return;
    }
    if (line.startsWith(">")) {
      const detail = line.replace(/^>\s?/, "").trim();
      const last = items[items.length - 1];
      if (!last) return void errors.push(`Line ${i + 1}: details ("> …") need an item above them`);
      if (detail) last.description = last.description ? `${last.description}\n${detail}` : detail;
      return;
    }
    let title = line.replace(/^[-*•]\s+/, "");
    let dueOffsetDays: number | null = null;
    const due = title.match(DUE);
    if (due) {
      dueOffsetDays = Number(due[1]);
      title = title.slice(0, due.index).trim();
    }
    if (!title) return void errors.push(`Line ${i + 1}: an item needs a title`);
    if (title.length > 500) return void errors.push(`Line ${i + 1}: keep an item under 500 characters`);
    items.push({ section, title, description: null, dueOffsetDays });
  });
  if (items.length > MAX_CHECKLIST_ITEMS) errors.push(`A checklist can have up to ${MAX_CHECKLIST_ITEMS} items`);
  return { items, errors };
}

/** The items back as text, for the editor. */
export function formatOutline(items: { section: string | null; title: string; description: string | null; dueOffsetDays: number | null }[]): string {
  const lines: string[] = [];
  let section: string | null | undefined = undefined;
  for (const item of items) {
    if (item.section !== section) {
      if (item.section) {
        if (lines.length) lines.push("");
        lines.push(`# ${item.section}`);
      }
      section = item.section;
    }
    lines.push(item.dueOffsetDays != null ? `${item.title} [+${item.dueOffsetDays}d]` : item.title);
    for (const d of item.description?.split("\n") ?? []) if (d.trim()) lines.push(`> ${d.trim()}`);
  }
  return lines.join("\n");
}

/** YYYY-MM-DD plus `days`. */
export function addDays(day: string, days: number): string {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** Tasks grouped under their sections, in order (a section shows once, where it first appears). */
export function groupBySection<T extends { section: string | null }>(rows: T[]): { section: string | null; rows: T[] }[] {
  const groups: { section: string | null; rows: T[] }[] = [];
  const bySection = new Map<string | null, { section: string | null; rows: T[] }>();
  for (const row of rows) {
    let g = bySection.get(row.section);
    if (!g) {
      g = { section: row.section, rows: [] };
      bySection.set(row.section, g);
      groups.push(g);
    }
    g.rows.push(row);
  }
  return groups;
}

/** Done out of everything not cancelled: "12 of 29 complete". */
export function checklistProgress(rows: { status: string }[]) {
  const counted = rows.filter((r) => r.status !== "CANCELLED");
  const done = counted.filter((r) => r.status === "DONE").length;
  return { done, total: counted.length, pct: counted.length ? Math.round((done / counted.length) * 100) : 0 };
}

/** Weekdays after `from` up to and including `to` (both YYYY-MM-DD); 0 when `to` isn't later. */
export function workingDaysBetween(from: string, to: string): number {
  let n = 0;
  for (let d = addDays(from, 1); d <= to; d = addDays(d, 1)) {
    const wd = new Date(`${d}T00:00:00Z`).getUTCDay();
    if (wd !== 0 && wd !== 6) n++;
  }
  return n;
}

/** Started items quiet this many working days count as "no movement" on Client progress. */
export const NO_MOVEMENT_WORKING_DAYS = 3;
