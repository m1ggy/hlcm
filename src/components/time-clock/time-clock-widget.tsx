"use client";

import { useEffect, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import Link from "next/link";
import { Clock, Coffee, LogOut, Monitor } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { AvatarInitials } from "@/components/ui/avatar-initials";
import { clockIn, clockOut, startBreak, endBreak, endBreakForDay } from "@/lib/actions/time-entries";
import { formatDuration } from "@/lib/time-entries";
import { myEodStatusToday } from "@/lib/actions/eod";
import { useStartVisit } from "@/components/visits/use-start-visit";
import { EndVisitDialog } from "@/components/visits/end-visit-dialog";

type CareRecipient = { id: string; name: string; address: string | null; latitude: number | null; longitude: number | null };

export function TimeClockWidget({
  initialClockIn,
  initialBreakStart,
  initialCareRecipientId = null,
  isCaregiver = false,
  careRecipients = [],
  desktopClockRequired = false,
  desktopOpensBreakLink = false,
}: {
  initialClockIn: string | null;
  /** Server passes the open BreakEntry's breakStart as an ISO string, same
   * as initialClockIn — null means not currently on a break. */
  initialBreakStart: string | null;
  /** The recipient of the visit in progress (open, or paused on a break),
   * if any — clock-out/End day then go through the End visit dialog. */
  initialCareRecipientId?: string | null;
  /** Caregiver-only: whether to prompt for a recipient + capture GPS on
   * clock-in/out at all. Every other role's flow below is byte-for-byte
   * what it was before this prop existed. */
  isCaregiver?: boolean;
  /** This Caregiver's assigned recipients — 0 skips the picker entirely
   * (office work, clocks in same as any other role), 1 auto-selects, 2+
   * prompts. See src/lib/actions/care-recipients.ts#listMyCareRecipients. */
  careRecipients?: CareRecipient[];
  /** Clock-in and end break only work from the desktop app for this user
   * (Admin > Activity). Clock out, Break and End day still work here. */
  desktopClockRequired?: boolean;
  /** Their desktop app (0.5.0+) opens carenela://break, its end-break prompt. */
  desktopOpensBreakLink?: boolean;
}) {
  const [clockedInAt, setClockedInAt] = useState(initialClockIn ? new Date(initialClockIn) : null);
  const [breakStartedAt, setBreakStartedAt] = useState(initialBreakStart ? new Date(initialBreakStart) : null);
  const [elapsedHours, setElapsedHours] = useState(0);
  const [isPending, startTransition] = useTransition();
  const [pickerOpen, setPickerOpen] = useState(false);
  const [endVisitOpen, setEndVisitOpen] = useState(false);
  const { startVisit, isPending: isStartingVisit } = useStartVisit();
  // Only set while an actual visit is in progress — office work (no
  // recipient) clocks out directly, same as any other role. The layout
  // remounts this widget whenever the server-side clock state changes, so
  // seeding it once from props is enough.
  const activeRecipientId = isCaregiver ? initialCareRecipientId : null;

  // Starting a break closes the open TimeEntry, so clockedInAt goes back to
  // null while on break — this picks whichever of the two is the "live"
  // anchor right now, so the same ticker drives both a work session's and a
  // break's elapsed-time display.
  const anchor = breakStartedAt ?? clockedInAt;

  useEffect(() => {
    if (!anchor) return;
    // `Date.now()` is impure, so it can't run directly in the effect body
    // (or during render) — schedule it via setTimeout/setInterval callbacks
    // instead, same pattern as the tour's pending-navigation fix.
    const tick = () => setElapsedHours((Date.now() - anchor.getTime()) / 3_600_000);
    const timeoutId = setTimeout(tick, 0);
    const intervalId = setInterval(tick, 30_000);
    return () => {
      clearTimeout(timeoutId);
      clearInterval(intervalId);
    };
  }, [anchor]);

  // End-of-day report prompts (docs/client-portal-eod-plan.md, decided D3):
  // offered at clock-in and clock-out, never in the way of clocking.
  const router = useRouter();
  async function eodPrompt(moment: "in" | "out", message: string) {
    if (isCaregiver) return toast.success(message);
    const status = await myEodStatusToday().catch(() => "NOT_USED" as const);
    if (moment === "in" && status === "NONE") {
      return toast.success(message, { action: { label: "Start your EOD", onClick: () => router.push("/eod") } });
    }
    if (moment === "out" && (status === "NONE" || status === "DRAFT")) {
      return toast.success(`${message} — don't forget your end-of-day report`, {
        action: { label: "Write it", onClick: () => router.push("/eod") },
        duration: 10_000,
      });
    }
    toast.success(message);
  }

  function doClockIn() {
    startTransition(async () => {
      try {
        const entry = await clockIn();
        setClockedInAt(new Date(entry.clockIn));
        await eodPrompt("in", "Clocked in");
      } catch (error) {
        toast.error(error instanceof Error ? error.message : "Failed to clock in");
      }
    });
  }

  function handleClockIn() {
    // Non-Caregivers, and a Caregiver with no assignments (pure office
    // work), clock in exactly as before — no picker, no geo prompt.
    if (!isCaregiver || careRecipients.length === 0) {
      doClockIn();
      return;
    }
    if (careRecipients.length === 1) {
      startVisit(careRecipients[0]);
      return;
    }
    setPickerOpen(true);
  }

  function handlePickRecipient(id: string) {
    setPickerOpen(false);
    const recipient = careRecipients.find((r) => r.id === id);
    if (recipient) startVisit(recipient);
  }

  function handleClockOut() {
    // A visit ends through the End visit dialog (checklist recap + note).
    if (activeRecipientId) {
      setEndVisitOpen(true);
      return;
    }
    startTransition(async () => {
      try {
        await clockOut();
        setClockedInAt(null);
        await eodPrompt("out", "Clocked out");
      } catch (error) {
        toast.error(error instanceof Error ? error.message : "Failed to clock out");
      }
    });
  }

  function handleStartBreak() {
    startTransition(async () => {
      try {
        const entry = await startBreak();
        setClockedInAt(null);
        setBreakStartedAt(new Date(entry.breakStart));
        toast.success("Break started");
      } catch (error) {
        toast.error(error instanceof Error ? error.message : "Failed to start break");
      }
    });
  }

  function handleEndBreak() {
    startTransition(async () => {
      try {
        const entry = await endBreak();
        setBreakStartedAt(null);
        setClockedInAt(new Date(entry.clockIn));
        toast.success("Break ended");
      } catch (error) {
        toast.error(error instanceof Error ? error.message : "Failed to end break");
      }
    });
  }

  function handleEndBreakForDay() {
    if (activeRecipientId) {
      setEndVisitOpen(true);
      return;
    }
    startTransition(async () => {
      try {
        await endBreakForDay();
        setBreakStartedAt(null);
        await eodPrompt("out", "Clocked out for the day");
      } catch (error) {
        toast.error(error instanceof Error ? error.message : "Failed to end break");
      }
    });
  }

  const picker = isCaregiver && careRecipients.length > 1 && (
    <Dialog open={pickerOpen} onOpenChange={setPickerOpen}>
      <DialogContent className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle>Who&apos;s this visit for?</DialogTitle>
        </DialogHeader>
        <div className="flex flex-col gap-1">
          {careRecipients.map((recipient) => (
            <button
              key={recipient.id}
              type="button"
              onClick={() => handlePickRecipient(recipient.id)}
              className="flex items-center gap-2.5 rounded-lg border px-3 py-2 text-left transition-colors hover:bg-muted/60"
            >
              <AvatarInitials name={recipient.name} className="size-8 text-sm" />
              <div className="min-w-0">
                <div className="font-medium">{recipient.name}</div>
                {recipient.address && <div className="truncate text-xs text-muted-foreground">{recipient.address}</div>}
              </div>
            </button>
          ))}
        </div>
      </DialogContent>
    </Dialog>
  );

  const endVisitDialog = activeRecipientId && (
    <EndVisitDialog open={endVisitOpen} onOpenChange={setEndVisitOpen} fromBreak={Boolean(breakStartedAt)} />
  );

  if (breakStartedAt) {
    return (
      <div className="flex items-center gap-1" data-tour="time-clock">
        {endVisitDialog}
        <span className="rounded-md border border-amber-500/40 px-2 py-1 text-xs font-medium text-amber-700 dark:text-amber-400">
          On break · {formatDuration(elapsedHours)}
        </span>
        {desktopClockRequired && desktopOpensBreakLink ? (
          // Opens the app's own "End your break?" prompt; nothing ends until
          // they answer it there.
          <Button variant="outline" size="sm" nativeButton={false} render={<a href="carenela://break" />}>
            <Monitor className="size-3.5" /> End break <span className="hidden sm:inline">in the app</span>
          </Button>
        ) : desktopClockRequired ? (
          <span className="hidden text-xs text-muted-foreground sm:inline">End your break in the desktop app</span>
        ) : (
          <Button variant="outline" size="sm" onClick={handleEndBreak} loading={isPending}>
            <Clock className="size-3.5" /> End break
          </Button>
        )}
        <Button variant="ghost" size="sm" onClick={handleEndBreakForDay} loading={isPending}>
          <LogOut className="size-3.5" /> {activeRecipientId ? "End visit" : "End day"}
        </Button>
      </div>
    );
  }

  if (clockedInAt) {
    return (
      <div className="flex items-center gap-1" data-tour="time-clock">
        {endVisitDialog}
        <Button
          variant="outline"
          size="sm"
          onClick={handleClockOut}
          loading={isPending}
          className="border-green-600/40 text-green-700 dark:text-green-400"
        >
          <LogOut className="size-3.5" /> {activeRecipientId ? "End visit" : "Clock out"} · {formatDuration(elapsedHours)}
        </Button>
        <Button variant="ghost" size="sm" onClick={handleStartBreak} loading={isPending}>
          <Coffee className="size-3.5" /> Break
        </Button>
      </div>
    );
  }

  if (desktopClockRequired) {
    return (
      <Button variant="outline" size="sm" nativeButton={false} data-tour="time-clock" render={<Link href="/time/app" />}>
        <Monitor className="size-3.5" /> <span className="hidden sm:inline">Clock in from the</span> desktop app
      </Button>
    );
  }

  return (
    <>
      <Button variant="default" size="sm" onClick={handleClockIn} loading={isPending || isStartingVisit} data-tour="time-clock">
        <Clock className="size-3.5" /> {isPending || isStartingVisit ? "Clocking in..." : isCaregiver && careRecipients.length > 0 ? "Start visit" : "Clock in"}
      </Button>
      {picker}
    </>
  );
}
