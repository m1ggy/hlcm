"use client";

import { useCallback, useEffect, useMemo, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { ArrowRight, Check, ChevronDown, CircleCheck, Eye, Link2, Loader2, Pencil, Plus, Send, Trash2, X } from "lucide-react";
import { saveEodDraftAction, submitEodAction } from "@/lib/actions/eod";
import { TASK_STATUS_LABELS } from "@/lib/task-status";
import { WORK_TASK_STATUS_LABELS } from "@/lib/work";
import { unexpectedErrorMessage } from "@/lib/action-result";
import { formatMinutes } from "@/lib/eod-format";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Checkbox } from "@/components/ui/checkbox";
import { SearchableSelect } from "@/components/ui/searchable-select";
import { lineKey, type CapturedRow, type EodLine, type EodReportData, type LinkableCorrespondence, type TaskOption, type WorkTaskOption } from "./eod-types";

// A report while it's a draft (docs/eod-consolidation-plan.md) — today's, or a
// missed past day's (written late, within EOD_BACKFILL_DAYS): one box
// for what they did, blockers and tomorrow's plan tucked away, and below it
// what the app already captured (updates written on tasks, timers, status
// changes), for reference, not to fill in again. A note on one task is the
// only per-task thing left to type. Saves itself a moment after each change;
// the first save starts the report.

type Draft = Omit<EodLine, "id"> & { id?: string; key: string };
const AUTOSAVE_MS = 1200;
let nextKey = 0;
const keyed = (l: EodLine): Draft => ({ ...l, key: l.id });
const dayLabel = (day: string) => new Date(`${day}T12:00:00Z`).toLocaleDateString("en-US", { weekday: "long", month: "short", day: "numeric", timeZone: "UTC" });
const workKey = (w: { orgId: string; taskId: string }) => `w:${w.orgId}:${w.taskId}`;

/** A line worth showing: it says something (pre-filled empty lines from before this page don't). */
const says = (l: Draft) =>
  Boolean(l.workDone.trim()) ||
  Boolean(l.minutes) ||
  Boolean(l.taskId && l.statusAfter && l.statusAfter !== l.statusBefore) ||
  Boolean(l.work && l.workStatusAfter && l.workStatusAfter !== l.workStatusBefore);

const blankLine = (patch: Partial<Draft>): Draft => ({
  key: `new-${nextKey++}`,
  taskId: null,
  title: "",
  clientId: null,
  clientName: null,
  statusBefore: null,
  statusAfter: null,
  workDone: "",
  internalNote: null,
  minutes: null,
  clientVisible: false,
  correspondence: [],
  work: null,
  workStatusBefore: null,
  workStatusAfter: null,
  fromTaskUpdate: false,
  addedAfterSubmit: false,
  ...patch,
});

export function EodEditor({
  day,
  isToday = true,
  report,
  captured,
  tasks,
  workTasks = [],
  linkable = [],
}: {
  /** The report's day (YYYY-MM-DD); the first save starts the report for it. */
  day: string;
  /** False when writing a missed day's report late: the wording says "that day". */
  isToday?: boolean;
  /** Null until the first save starts the report. */
  report: EodReportData | null;
  captured: CapturedRow[];
  tasks: TaskOption[];
  /** My open tasks in client workspaces (workspace tasks Phase 5). */
  workTasks?: WorkTaskOption[];
  linkable?: LinkableCorrespondence[];
}) {
  const router = useRouter();
  const [reportId, setReportId] = useState(report?.id ?? null);
  const [lines, setLines] = useState<Draft[]>(() => (report?.items ?? []).map(keyed));
  const [summary, setSummary] = useState(report?.summary ?? "");
  const [blockers, setBlockers] = useState(report?.blockers ?? "");
  const [tomorrowPlan, setTomorrowPlan] = useState(report?.tomorrowPlan ?? "");
  const [moreOpen, setMoreOpen] = useState(Boolean(report?.blockers || report?.tomorrowPlan));
  const [editing, setEditing] = useState<string | null>(null);
  const [picking, setPicking] = useState(false);
  const [saveState, setSaveState] = useState<"saved" | "dirty" | "saving" | "error">("saved");
  const [submitting, startSubmit] = useTransition();
  const version = useRef(0);
  const saving = useRef<Promise<boolean> | null>(null);
  const removed = useRef<Set<string>>(new Set());
  const idRef = useRef(reportId);

  const snapshot = useRef({ lines, summary, blockers, tomorrowPlan });
  useEffect(() => {
    snapshot.current = { lines, summary, blockers, tomorrowPlan };
  }, [lines, summary, blockers, tomorrowPlan]);

  const save = useCallback(async (): Promise<boolean> => {
    if (saving.current) await saving.current;
    const sentVersion = version.current;
    const s = snapshot.current;
    const removeIds = [...removed.current];
    const run = (async () => {
      setSaveState("saving");
      try {
        const result = await saveEodDraftAction(idRef.current, {
          summary: s.summary,
          blockers: s.blockers,
          tomorrowPlan: s.tomorrowPlan,
          removeIds,
          items: s.lines.map((l) => ({
            id: l.id,
            taskId: l.taskId,
            title: l.title,
            // No status controls here: statuses change on the task, so they're never sent.
            workDone: l.workDone,
            internalNote: l.internalNote,
            minutes: l.minutes,
            clientVisible: l.clientVisible,
            ...(l.taskId && { correspondenceIds: l.correspondence.map((c) => c.id) }),
            ...(l.work && !l.id && { work: { orgId: l.work.orgId, taskId: l.work.taskId } }),
          })),
        }, day);
        if (!result.ok) {
          toast.error(result.error);
          setSaveState("error");
          return false;
        }
        idRef.current = result.data.reportId;
        setReportId(result.data.reportId);
        for (const id of removeIds) removed.current.delete(id);
        // New lines get their ids; lines added elsewhere meanwhile (an update
        // written on a task) join the list.
        const back = result.data.lines;
        setLines((current) => {
          const known = new Set(current.flatMap((l) => (l.id ? [l.id] : [])));
          const next = current.map((l) => {
            if (l.id) return l;
            const match = back.find((b) => !known.has(b.id) && lineKey(b) === lineKey(l));
            if (!match) return l;
            known.add(match.id);
            return {
              ...l,
              id: match.id,
              statusBefore: match.statusBefore,
              statusAfter: match.statusAfter,
              workStatusBefore: match.workStatusBefore,
              workStatusAfter: match.workStatusAfter,
              clientId: match.clientId,
              clientName: match.clientName,
            };
          });
          const arrived = back.filter((b) => !known.has(b.id) && !removed.current.has(b.id)).map(keyed);
          return arrived.length ? [...next, ...arrived] : next;
        });
        setSaveState(version.current === sentVersion ? "saved" : "dirty");
        return true;
      } catch (error) {
        toast.error(unexpectedErrorMessage(error, "Couldn't save your report"));
        setSaveState("error");
        return false;
      }
    })();
    saving.current = run;
    const ok = await run;
    saving.current = null;
    return ok;
  }, [day]);

  // Autosave a moment after the last change.
  const [changes, setChanges] = useState(0);
  const touch = useCallback(() => {
    version.current++;
    setChanges((c) => c + 1);
    setSaveState("dirty");
  }, []);
  useEffect(() => {
    if (changes === 0) return;
    const t = setTimeout(() => void save(), AUTOSAVE_MS);
    return () => clearTimeout(t);
  }, [changes, save]);

  function update(key: string, patch: Partial<Draft>) {
    setLines((current) => current.map((l) => (l.key === key ? { ...l, ...patch } : l)));
    touch();
  }
  function remove(line: Draft) {
    if (line.id) removed.current.add(line.id);
    setLines((current) => current.filter((l) => l.key !== line.key));
    if (editing === line.key) setEditing(null);
    touch();
  }

  /** Adds a note line for a task (`t:<id>` or `w:<org>:<id>`, picked or captured) and opens it. */
  function addNote(key: string) {
    setPicking(false);
    const existing = lines.find((l) => lineKey(l) === key);
    if (existing) {
      setEditing(existing.key);
      return;
    }
    const cap = captured.find((c) => c.key === key);
    let line: Draft;
    if (key.startsWith("t:")) {
      const taskId = key.slice(2);
      const task = tasks.find((t) => t.id === taskId);
      line = blankLine({ taskId, title: task?.label ?? cap?.title ?? "Task", clientId: task?.clientId ?? null, clientName: task?.clientName ?? cap?.where ?? null });
    } else {
      const option = workTasks.find((o) => workKey(o) === key);
      const work = option ? { orgId: option.orgId, taskId: option.taskId, workspaceName: option.workspaceName } : cap?.work;
      if (!work) return;
      line = blankLine({ title: option?.title ?? cap?.title ?? "Task", work, clientVisible: option?.clientVisible ?? false });
    }
    setLines((current) => [...current, line]);
    setEditing(line.key);
    touch();
  }

  function submit() {
    startSubmit(async () => {
      if (!(await save())) return;
      const result = await submitEodAction(idRef.current!);
      if (!result.ok) {
        toast.error(result.error);
        return;
      }
      toast.success(isToday ? "Report submitted. Have a good evening" : "Report submitted");
      router.refresh();
    });
  }

  // What's shown under "Already captured": lines that say something (or are
  // being written), then captures with no line yet.
  const shownLines = lines.filter((l) => says(l) || l.key === editing);
  const onReport = useMemo(() => new Set(lines.map(lineKey).filter(Boolean)), [lines]);
  const capturedByKey = useMemo(() => new Map(captured.map((c) => [c.key, c])), [captured]);
  const pendingCaptures = captured.filter((c) => !onReport.has(c.key));
  const pickable = useMemo(
    () =>
      Object.fromEntries([
        ...tasks.filter((t) => !onReport.has(`t:${t.id}`)).map((t) => [`t:${t.id}`, t.applicationName ? `${t.label} — ${t.applicationName}` : t.label]),
        ...workTasks.filter((w) => !onReport.has(workKey(w))).map((w) => [workKey(w), `${w.title} — ${w.workspaceName}`]),
      ]),
    [tasks, workTasks, onReport]
  );
  const totalMinutes =
    shownLines.reduce((s, l) => s + (l.minutes ?? capturedByKey.get(lineKey(l) ?? "")?.minutes ?? 0), 0) +
    pendingCaptures.reduce((s, c) => s + (c.minutes ?? 0), 0);
  const capturedCount = shownLines.length + pendingCaptures.length;
  const canSubmit = Boolean(summary.trim()) || capturedCount > 0;

  return (
    <div className="space-y-6">
      <section className="space-y-2">
        <div className="flex items-end justify-between gap-2">
          <Label htmlFor="eod-summary" className="text-base font-semibold">
            {isToday ? "What did you do today?" : `What did you do on ${dayLabel(day)}?`}
          </Label>
          <SaveIndicator state={saveState} />
        </div>
        <Textarea
          id="eod-summary"
          value={summary}
          onChange={(e) => (setSummary(e.target.value), touch())}
          placeholder={isToday ? "Type or paste your day: what you worked on, for whom, and where it stands." : "Writing this one late? Put down what you remember: what you worked on, for whom, and where it stands."}
          rows={10}
          className="min-h-56 text-sm"
        />
        <button
          type="button"
          onClick={() => setMoreOpen((o) => !o)}
          className="flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
          aria-expanded={moreOpen}
        >
          <ChevronDown className={cn("size-4 transition-transform", !moreOpen && "-rotate-90")} />
          Blockers &amp; plan for {isToday ? "tomorrow" : "the next day"} <span className="text-xs">(optional)</span>
        </button>
        {moreOpen && (
          <div className="grid gap-4 md:grid-cols-2">
            <Field id="eod-blockers" label="Blockers" value={blockers} onChange={(v) => (setBlockers(v), touch())} placeholder="Anything stopping you, or waiting on someone" />
            <Field id="eod-tomorrow" label={isToday ? "Plan for tomorrow" : "Plan for the next day"} value={tomorrowPlan} onChange={(v) => (setTomorrowPlan(v), touch())} placeholder="What you'll pick up first" />
          </div>
        )}
      </section>

      <section className="space-y-3 rounded-xl border bg-card p-4">
        <div>
          <h2 className="font-medium">Already captured {isToday ? "today" : "that day"}</h2>
          <p className="text-sm text-muted-foreground">Updates you wrote on tasks, timers and status changes. No need to repeat them above.</p>
        </div>
        {capturedCount === 0 ? (
          <p className="rounded-lg border border-dashed p-4 text-sm text-muted-foreground">
            Nothing yet. Updates you write on a task, timers you run and status changes you make show up here.
          </p>
        ) : (
          <ul className="divide-y">
            {shownLines.map((l) =>
              editing === l.key ? (
                <LineEditor
                  key={l.key}
                  line={l}
                  linkable={l.taskId ? linkable.filter((c) => c.taskId === l.taskId) : []}
                  onChange={(patch) => update(l.key, patch)}
                  onDone={() => setEditing(null)}
                  onRemove={() => remove(l)}
                />
              ) : (
                <CapturedItem
                  key={l.key}
                  title={l.title}
                  where={l.work?.workspaceName ?? l.clientName}
                  minutes={l.minutes ?? capturedByKey.get(lineKey(l) ?? "")?.minutes ?? null}
                  move={statusMove(l) ?? statusMoveOf(capturedByKey.get(lineKey(l) ?? ""))}
                  text={l.workDone}
                  shared={l.clientVisible && Boolean(l.workDone.trim())}
                  source={l.fromTaskUpdate ? `From your updates on the task${l.addedAfterSubmit ? " · added after submitting" : ""}` : null}
                  action={
                    <Button variant="ghost" size="icon-sm" onClick={() => setEditing(l.key)} aria-label={`Edit the note on ${l.title}`}>
                      <Pencil className="size-3.5" />
                    </Button>
                  }
                />
              )
            )}
            {pendingCaptures.map((c) => (
              <CapturedItem
                key={c.key}
                title={c.title}
                where={c.where}
                minutes={c.minutes}
                move={statusMoveOf(c)}
                text=""
                shared={false}
                source={c.minutes && !c.statusAfter ? "From your timer" : null}
                action={
                  <Button variant="ghost" size="sm" onClick={() => addNote(c.key)}>
                    <Plus className="size-3.5" /> Note
                  </Button>
                }
              />
            ))}
          </ul>
        )}

        <div data-print-hide>
          {picking ? (
            <div className="flex w-full max-w-md items-center gap-2">
              <SearchableSelect
                items={pickable}
                value={null}
                onValueChange={(key) => key && addNote(key)}
                placeholder="Pick a task…"
                searchPlaceholder="Search your tasks…"
                emptyText="No other open tasks."
                className="flex-1"
              />
              <Button variant="ghost" onClick={() => setPicking(false)}>
                Cancel
              </Button>
            </div>
          ) : (
            <Button variant="outline" size="sm" onClick={() => setPicking(true)} disabled={!Object.keys(pickable).length}>
              <Plus className="size-4" /> Add a note to a task
            </Button>
          )}
        </div>
      </section>

      <div className="flex flex-wrap items-center justify-end gap-3">
        <p className="text-sm text-muted-foreground tabular-nums">
          {capturedCount} captured{totalMinutes ? ` · ${formatMinutes(totalMinutes)} timed` : ""}
        </p>
        <Button onClick={submit} loading={submitting} disabled={saveState === "saving" || !canSubmit}>
          <Send className="size-4" /> Submit report
        </Button>
      </div>
    </div>
  );
}

type Move = { from: string; to: string } | null;

function statusMove(l: Draft): Move {
  if (l.taskId && l.statusAfter && l.statusBefore && l.statusAfter !== l.statusBefore) return { from: TASK_STATUS_LABELS[l.statusBefore], to: TASK_STATUS_LABELS[l.statusAfter] };
  if (l.work && l.workStatusAfter && l.workStatusBefore && l.workStatusAfter !== l.workStatusBefore)
    return { from: WORK_TASK_STATUS_LABELS[l.workStatusBefore], to: WORK_TASK_STATUS_LABELS[l.workStatusAfter] };
  return null;
}

function statusMoveOf(c: CapturedRow | undefined): Move {
  if (!c?.statusAfter) return null;
  return { from: c.statusBefore ? TASK_STATUS_LABELS[c.statusBefore] : "—", to: TASK_STATUS_LABELS[c.statusAfter] };
}

function CapturedItem({
  title,
  where,
  minutes,
  move,
  text,
  shared,
  source,
  action,
}: {
  title: string;
  where: string | null;
  minutes: number | null;
  move: Move;
  text: string;
  shared: boolean;
  source: string | null;
  action: React.ReactNode;
}) {
  return (
    <li className="flex gap-3 py-2.5">
      <CircleCheck className="mt-0.5 size-4 shrink-0 text-emerald-600" aria-hidden />
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-baseline gap-x-2">
          <span className="font-medium">{title}</span>
          {where && <span className="text-xs text-muted-foreground">{where}</span>}
        </div>
        <div className="flex flex-wrap items-center gap-x-3 text-xs text-muted-foreground">
          {move && (
            <span className="flex items-center gap-1">
              {move.from} <ArrowRight className="size-3" /> <span className="font-medium text-foreground">{move.to}</span>
            </span>
          )}
          {minutes ? <span className="tabular-nums">{formatMinutes(minutes)}</span> : null}
          {shared && (
            <span className="flex items-center gap-1" title="Shared with the client">
              <Eye className="size-3" /> Client
            </span>
          )}
          {source && <span>{source}</span>}
        </div>
        {text.trim() && <p className="mt-1 text-sm whitespace-pre-wrap">{text}</p>}
      </div>
      <div className="shrink-0">{action}</div>
    </li>
  );
}

function LineEditor({
  line,
  linkable,
  onChange,
  onDone,
  onRemove,
}: {
  line: Draft;
  linkable: LinkableCorrespondence[];
  onChange: (p: Partial<Draft>) => void;
  onDone: () => void;
  onRemove: () => void;
}) {
  const [linking, setLinking] = useState(false);
  const linked = new Set(line.correspondence.map((c) => c.id));
  const choices = Object.fromEntries(
    linkable.filter((c) => !linked.has(c.id)).map((c) => [c.id, `${c.subject} · ${new Date(c.occurredAt).toLocaleDateString("en-US", { month: "short", day: "numeric" })}`])
  );
  const id = `line-${line.key}`;
  return (
    <li className="space-y-2 py-3">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <p className="font-medium">
          {line.title}{" "}
          {(line.work?.workspaceName ?? line.clientName) && <span className="text-xs font-normal text-muted-foreground">{line.work?.workspaceName ?? line.clientName}</span>}
        </p>
        <Button variant="ghost" size="icon-sm" onClick={onRemove} aria-label={`Remove ${line.title} from the report`}>
          <Trash2 className="size-3.5" />
        </Button>
      </div>
      <Label htmlFor={id} className="sr-only">
        What you did on {line.title}
      </Label>
      <Textarea id={id} autoFocus value={line.workDone} onChange={(e) => onChange({ workDone: e.target.value })} placeholder="What you did on this task" rows={2} />
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-sm">
        {(line.clientId || line.work) && (
          <label className="flex items-center gap-2">
            <Checkbox checked={line.clientVisible} onCheckedChange={(c) => onChange({ clientVisible: Boolean(c) })} />
            Share with the client
          </label>
        )}
        {line.taskId &&
          (linking ? (
            <div className="flex w-full max-w-md items-center gap-2">
              <SearchableSelect
                items={choices}
                value={null}
                onValueChange={(cid) => {
                  const c = linkable.find((x) => x.id === cid);
                  setLinking(false);
                  if (c) onChange({ correspondence: [...line.correspondence, { id: c.id, subject: c.subject, kind: c.kind, occurredAt: c.occurredAt }] });
                }}
                placeholder="Pick an email or call…"
                searchPlaceholder="Search correspondence…"
                emptyText="Nothing from the last 30 days on this task or its application."
                className="flex-1"
              />
              <Button variant="ghost" size="sm" onClick={() => setLinking(false)}>
                Cancel
              </Button>
            </div>
          ) : (
            linkable.length > linked.size && (
              <button type="button" className="flex items-center gap-1 text-muted-foreground underline-offset-4 hover:underline" onClick={() => setLinking(true)}>
                <Link2 className="size-3.5" /> Link correspondence
              </button>
            )
          ))}
        <Button size="sm" variant="outline" className="ml-auto" onClick={onDone}>
          Done
        </Button>
      </div>
      {line.correspondence.length > 0 && (
        <ul className="flex flex-wrap gap-2" aria-label={`Correspondence on ${line.title}`}>
          {line.correspondence.map((c) => (
            <li key={c.id} className="flex items-center gap-1 rounded-md border bg-muted/40 py-0.5 pr-0.5 pl-2 text-xs">
              <Link2 className="size-3 text-muted-foreground" />
              <span className="max-w-64 truncate">{c.subject}</span>
              <Button
                variant="ghost"
                size="icon-xs"
                aria-label={`Unlink ${c.subject}`}
                onClick={() => onChange({ correspondence: line.correspondence.filter((x) => x.id !== c.id) })}
              >
                <X className="size-3" />
              </Button>
            </li>
          ))}
        </ul>
      )}
    </li>
  );
}

function Field({ id, label, value, onChange, placeholder }: { id: string; label: string; value: string; onChange: (v: string) => void; placeholder: string }) {
  return (
    <div className="space-y-1">
      <Label htmlFor={id}>{label}</Label>
      <Textarea id={id} value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder} rows={3} />
    </div>
  );
}

function SaveIndicator({ state }: { state: "saved" | "dirty" | "saving" | "error" }) {
  if (state === "saving" || state === "dirty")
    return (
      <span className="flex items-center gap-1 text-xs text-muted-foreground">
        <Loader2 className="size-3 animate-spin" /> Saving…
      </span>
    );
  if (state === "error") return <span className="text-xs text-destructive">Not saved</span>;
  return (
    <span className="flex items-center gap-1 text-xs text-muted-foreground">
      <Check className="size-3" /> Saved
    </span>
  );
}
