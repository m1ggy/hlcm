"use client";

import { useState } from "react";
import { Download, ExternalLink, FileChartColumn, Mail } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { WeeklyReportSendPanel } from "@/components/clients/weekly-report-send-panel";

const SELECT_CLASS =
  "h-8 rounded-lg border border-input bg-transparent px-2.5 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 dark:bg-input/30";

export type WeekChoice = { value: string; label: string };

/**
 * The client page's "Weekly report" (docs/client-weekly-report-plan.md,
 * Phase 3): pick a week (last week first), see the PDF, download it, or
 * email it (Phase 4, the panel on the right). The preview only loads while
 * the dialog is open, so it's always fresh.
 */
export function WeeklyReportDialog({ clientId, weeks }: { clientId: string; weeks: WeekChoice[] }) {
  const [open, setOpen] = useState(false);
  const [week, setWeek] = useState(weeks[0]?.value ?? "");
  const [emailing, setEmailing] = useState(false);
  const href = `/api/clients/${clientId}/weekly-report?week=${week}`;
  const inline = `${href}&inline=1`;

  return (
    <Dialog
      open={open}
      onOpenChange={(o) => {
        setOpen(o);
        if (!o) setEmailing(false);
      }}
    >
      <DialogTrigger
        render={
          <Button variant="outline">
            <FileChartColumn className="size-4" /> Weekly report
          </Button>
        }
      />
      <DialogContent className={`flex h-[90dvh] flex-col ${emailing ? "sm:max-w-6xl" : "sm:max-w-4xl"}`}>
        <DialogHeader className="gap-3 pr-8">
          <div>
            <DialogTitle>Weekly report</DialogTitle>
            <DialogDescription>What the client sees: only items marked visible to them.</DialogDescription>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <label className="flex items-center gap-2 text-sm">
              Week
              <select className={SELECT_CLASS} value={week} onChange={(e) => setWeek(e.target.value)} aria-label="Week">
                {weeks.map((w) => (
                  <option key={w.value} value={w.value}>
                    {w.label}
                  </option>
                ))}
              </select>
            </label>
            <div className="ml-auto flex items-center gap-1">
              <Button size="sm" variant="ghost" nativeButton={false} render={<a href={inline} target="_blank" rel="noopener noreferrer" />}>
                <ExternalLink className="size-3.5" /> Open in new tab
              </Button>
              <Button size="sm" variant="outline" nativeButton={false} render={<a href={href} />}>
                <Download className="size-3.5" /> Download PDF
              </Button>
              <Button size="sm" onClick={() => setEmailing(true)} disabled={emailing}>
                <Mail className="size-3.5" /> Email
              </Button>
            </div>
          </div>
        </DialogHeader>
        <div className="flex min-h-0 flex-1 gap-3">
          {open && <iframe key={week} src={inline} title="Weekly report" className="min-h-0 min-w-0 flex-1 rounded-md border bg-white" />}
          {open && emailing && (
            <div className="w-80 shrink-0 rounded-md border">
              <WeeklyReportSendPanel
                clientId={clientId}
                week={week}
                weekLabel={weeks.find((w) => w.value === week)?.label ?? week}
                onClose={() => setEmailing(false)}
              />
            </div>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
