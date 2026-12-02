"use client";

import { useState, useTransition } from "react";
import { toast } from "sonner";
import { Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { unexpectedErrorMessage } from "@/lib/action-result";
import { createEventAction, deleteEventAction, updateEventAction } from "@/lib/actions/calendar";

// New / edit one of your own events (docs/calendar-plan.md, Phase 2).

export type EventDraft = {
  /** CalendarItem id ("event:…") when editing. */
  id?: string;
  title: string;
  allDay: boolean;
  startDay: string;
  endDay: string;
  startTime: string;
  endTime: string;
  location: string;
  notes: string;
};

export function EventDialog({ draft, onClose }: { draft: EventDraft | null; onClose: () => void }) {
  return (
    <Dialog open={!!draft} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-md">
        {/* Keyed so each new draft starts from its own values. */}
        {draft && <EventForm key={`${draft.id ?? "new"}-${draft.startDay}-${draft.startTime}-${draft.allDay}`} draft={draft} onClose={onClose} />}
      </DialogContent>
    </Dialog>
  );
}

function EventForm({ draft, onClose }: { draft: EventDraft; onClose: () => void }) {
  const [form, setForm] = useState(draft);
  const [pending, startTransition] = useTransition();
  const set = <K extends keyof EventDraft>(key: K, value: EventDraft[K]) => setForm((f) => ({ ...f, [key]: value }));

  function save(e: React.FormEvent) {
    e.preventDefault();
    const input = {
      title: form.title,
      allDay: form.allDay,
      startDay: form.startDay,
      endDay: form.endDay < form.startDay ? form.startDay : form.endDay,
      startTime: form.allDay ? undefined : form.startTime,
      endTime: form.allDay ? undefined : form.endTime,
      location: form.location,
      notes: form.notes,
    };
    startTransition(async () => {
      try {
        const result = form.id ? await updateEventAction(form.id, input) : await createEventAction(input);
        if (!result.ok) return void toast.error(result.error);
        toast.success(form.id ? "Event saved" : "Event added");
        onClose();
      } catch (error) {
        toast.error(unexpectedErrorMessage(error, "Couldn't save the event"));
      }
    });
  }

  function remove() {
    if (!form.id) return;
    startTransition(async () => {
      try {
        const result = await deleteEventAction(form.id!);
        if (!result.ok) return void toast.error(result.error);
        toast.success("Event deleted");
        onClose();
      } catch (error) {
        toast.error(unexpectedErrorMessage(error, "Couldn't delete the event"));
      }
    });
  }

  // Moving the start day carries the end day along when they were the same.
  function setStartDay(value: string) {
    setForm((f) => ({ ...f, startDay: value, endDay: f.endDay === f.startDay || f.endDay < value ? value : f.endDay }));
  }

  return (
    <form onSubmit={save} className="grid gap-4">
      <DialogHeader>
        <DialogTitle>{form.id ? "Edit event" : "New event"}</DialogTitle>
      </DialogHeader>
      <div className="grid gap-1.5">
        <Label htmlFor="event-title">Title</Label>
        <Input id="event-title" autoFocus required maxLength={200} value={form.title} onChange={(e) => set("title", e.target.value)} placeholder="Call with the IDPH reviewer" />
      </div>
      <label className="flex items-center gap-2 text-sm">
        <Checkbox checked={form.allDay} onCheckedChange={(v) => set("allDay", Boolean(v))} />
        All day
      </label>
      <div className="grid grid-cols-2 gap-3">
        <div className="grid gap-1.5">
          <Label htmlFor="event-start">Starts</Label>
          <Input id="event-start" type="date" required value={form.startDay} onChange={(e) => setStartDay(e.target.value)} />
          {!form.allDay && <Input aria-label="Start time" type="time" step={900} required value={form.startTime} onChange={(e) => set("startTime", e.target.value)} />}
        </div>
        <div className="grid gap-1.5">
          <Label htmlFor="event-end">Ends</Label>
          <Input id="event-end" type="date" required min={form.startDay} value={form.endDay} onChange={(e) => set("endDay", e.target.value)} />
          {!form.allDay && <Input aria-label="End time" type="time" step={900} required value={form.endTime} onChange={(e) => set("endTime", e.target.value)} />}
        </div>
      </div>
      <div className="grid gap-1.5">
        <Label htmlFor="event-location">Location or link</Label>
        <Input id="event-location" maxLength={500} value={form.location} onChange={(e) => set("location", e.target.value)} placeholder="Office, or a Zoom/Teams link" />
      </div>
      <div className="grid gap-1.5">
        <Label htmlFor="event-notes">Notes</Label>
        <Textarea id="event-notes" rows={3} maxLength={5000} value={form.notes} onChange={(e) => set("notes", e.target.value)} />
      </div>
      <DialogFooter className="sm:justify-between">
        {form.id ? (
          <Button type="button" variant="destructive" onClick={remove} disabled={pending}>
            <Trash2 /> Delete
          </Button>
        ) : (
          <span />
        )}
        <div className="flex flex-col-reverse gap-2 sm:flex-row">
          <Button type="button" variant="outline" onClick={onClose} disabled={pending}>
            Cancel
          </Button>
          <Button type="submit" loading={pending}>
            Save
          </Button>
        </div>
      </DialogFooter>
    </form>
  );
}
