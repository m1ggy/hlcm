import { FileText, Paperclip, Search } from "lucide-react";
import { cn } from "@/lib/utils";

// The home page's hero picture: one case in the app, drawn with markup so it
// stays sharp and never shows real client data. Made-up names only. Keep the
// sidebar wording in step with the real navigation.

const NAV = ["Today", "Clients", "Cases", "Leads", "Client workspaces", "Caregivers", "Schedule", "Time clock", "Invoices", "Forms", "Reports"];

const STEPS: { label: string; who: string; when: string; state: "done" | "doing" | "file" | "todo"; file?: string }[] = [
  { label: "Articles of organization filed", who: "Jamie L.", when: "Dec 2", state: "done", file: "Articles.pdf" },
  { label: "EIN confirmation letter", who: "Jamie L.", when: "Dec 4", state: "done", file: "EIN letter.pdf" },
  { label: "NPI registration", who: "Priya S.", when: "Dec 9", state: "done", file: "NPI.pdf" },
  { label: "Policies and procedures manual", who: "Priya S.", when: "Due Jan 8", state: "doing" },
  { label: "Floor plan and fire inspection", who: "Client", when: "Due Jan 12", state: "file" },
  { label: "Submit Step II packet", who: "Jamie L.", when: "Due Jan 20", state: "todo" },
];

const STATE_LABEL = { done: "Done", doing: "In progress", file: "Needs a file", todo: "Not started" } as const;
const STATE_CLASS = {
  done: "bg-emerald-50 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300",
  doing: "bg-primary/10 text-primary",
  file: "bg-marigold-tint text-marigold-ink",
  todo: "bg-muted text-muted-foreground",
} as const;

export function AppPreview() {
  return (
    <div className="overflow-hidden rounded-xl border bg-card text-left shadow-[0_1px_2px_rgba(15,45,92,0.06),0_24px_48px_-24px_rgba(15,45,92,0.25)]">
      <div className="flex items-center gap-3 border-b bg-muted/50 px-4 py-2.5">
        <div className="flex gap-1.5" aria-hidden>
          <span className="size-2.5 rounded-full bg-foreground/15" />
          <span className="size-2.5 rounded-full bg-foreground/15" />
          <span className="size-2.5 rounded-full bg-foreground/15" />
        </div>
        <p className="flex-1 truncate text-center font-mono text-[11px] text-muted-foreground">youragency.carenela.com/cases</p>
      </div>

      <div className="grid md:grid-cols-[176px_1fr]">
        <nav aria-hidden className="hidden border-r bg-muted/30 py-3 text-[13px] md:block">
          {NAV.map((n) => (
            <p key={n} className={cn("mx-2 rounded-md px-2.5 py-1.5", n === "Cases" ? "bg-background font-medium text-foreground shadow-sm" : "text-muted-foreground")}>
              {n}
            </p>
          ))}
        </nav>

        <div className="min-w-0 p-4 sm:p-6">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <p className="text-xs text-muted-foreground">Oak Grove Living LLC · Illinois</p>
              <p className="mt-0.5 font-heading text-lg font-semibold">CILA license: Step II</p>
            </div>
            <div className="flex items-center gap-2 text-xs">
              <span className="rounded-md border px-2 py-1 text-muted-foreground">
                Stage: <span className="text-foreground">Documents</span>
              </span>
              <span className="hidden items-center gap-1 rounded-md border px-2 py-1 text-muted-foreground sm:inline-flex">
                <Search className="size-3" aria-hidden /> Search
              </span>
            </div>
          </div>

          <div className="mt-4 flex items-center gap-3 text-xs text-muted-foreground">
            <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-muted">
              <div className="h-full w-1/2 rounded-full bg-primary" />
            </div>
            3 of 6 steps
          </div>

          <table className="mt-4 w-full text-[13px]">
            <thead className="sr-only">
              <tr>
                <th>Step</th>
                <th>Status</th>
                <th>Who</th>
                <th>When</th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {STEPS.map((s) => (
                <tr key={s.label}>
                  <td className="py-2.5 pr-3">
                    <p className={cn(s.state === "done" && "text-muted-foreground")}>{s.label}</p>
                    {s.file && (
                      <p className="mt-0.5 flex items-center gap-1 text-[11px] text-muted-foreground">
                        <Paperclip className="size-3" aria-hidden />
                        {s.file}
                      </p>
                    )}
                  </td>
                  <td className="py-2.5 pr-3 whitespace-nowrap">
                    <span className={cn("rounded px-1.5 py-0.5 text-[11px] font-medium", STATE_CLASS[s.state])}>{STATE_LABEL[s.state]}</span>
                  </td>
                  <td className="hidden py-2.5 pr-3 text-muted-foreground sm:table-cell">{s.who}</td>
                  <td className="py-2.5 text-right font-mono text-[11px] whitespace-nowrap text-muted-foreground">{s.when}</td>
                </tr>
              ))}
            </tbody>
          </table>

          <div className="mt-4 flex items-start gap-2 rounded-lg bg-muted/50 p-3 text-xs">
            <FileText className="mt-0.5 size-3.5 shrink-0 text-muted-foreground" aria-hidden />
            <p>
              <span className="font-medium">Priya S.</span> <span className="text-muted-foreground">finished</span> NPI registration{" "}
              <span className="text-muted-foreground">and uploaded NPI.pdf · Dec 9, 3:41 PM</span>
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}
