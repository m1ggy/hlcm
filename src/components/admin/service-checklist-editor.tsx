"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { ArrowDown, ArrowUp, CalendarClock, ChevronDown, ClipboardPaste, FileCheck2, FileText, Folder, FolderPlus, MoreHorizontal, Plus, Trash2, X } from "lucide-react";
import { MAX_CHECKLIST_ITEMS, groupBySection, type OutlineItem } from "@/lib/checklist-outline";
import { createChecklistTemplateAction, deleteChecklistTemplateAction, updateChecklistTemplateAction } from "@/lib/actions/service-checklists";
import { unexpectedErrorMessage } from "@/lib/action-result";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Checkbox } from "@/components/ui/checkbox";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { cn } from "@/lib/utils";

// A service checklist as a form: sections, each with its tasks in order.
// Every task has a name, optional details and an optional "due N days after
// the start date". No special typing to learn (docs/service-checklists-plan.md).

type Task = { key: number; title: string; details: string; due: string; folders: string[]; needsFile: boolean };
type Section = { key: number; name: string; tasks: Task[]; pasting: string | null };
type FolderDraft = { key: number; name: string; description: string };
const MAX_FOLDERS = 50;

let nextKey = 1;
const newTask = (title = ""): Task => ({ key: nextKey++, title, details: "", due: "", folders: [], needsFile: false });
const newSection = (name = ""): Section => ({ key: nextKey++, name, tasks: [newTask()], pasting: null });
const newFolder = (name = "", description = ""): FolderDraft => ({ key: nextKey++, name, description });

type EditorItem = OutlineItem & { folders?: string[]; needsFile?: boolean };

function toSections(items: EditorItem[]): Section[] {
  if (items.length === 0) return [newSection()];
  return groupBySection(items).map((g) => ({
    key: nextKey++,
    name: g.section ?? "",
    pasting: null,
    tasks: g.rows.map((i) => ({
      key: nextKey++,
      title: i.title,
      details: i.description ?? "",
      due: i.dueOffsetDays != null ? String(i.dueOffsetDays) : "",
      folders: i.folders ?? [],
      needsFile: i.needsFile ?? false,
    })),
  }));
}

function move<T>(list: T[], from: number, to: number): T[] {
  if (to < 0 || to >= list.length) return list;
  const copy = [...list];
  const [x] = copy.splice(from, 1);
  copy.splice(to, 0, x);
  return copy;
}

const focusTask = (key: number) => requestAnimationFrame(() => document.getElementById(`task-${key}`)?.focus());

/** Write or change a service checklist: name, description, and its sections and tasks. */
export function ServiceChecklistEditor({
  template,
}: {
  template?: {
    id: string;
    name: string;
    description: string | null;
    active: boolean;
    items: EditorItem[];
    folders: { name: string; description: string | null }[];
  };
}) {
  const router = useRouter();
  const [name, setName] = useState(template?.name ?? "");
  const [description, setDescription] = useState(template?.description ?? "");
  const [active, setActive] = useState(template?.active ?? true);
  const [sections, setSections] = useState<Section[]>(() => toSections(template?.items ?? []));
  const [folders, setFolders] = useState<FolderDraft[]>(() => (template?.folders ?? []).map((f) => newFolder(f.name, f.description ?? "")));
  const [pastingFolders, setPastingFolders] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();
  // The one task whose settings (due, folders, needs a file, details) are open.
  const [openKey, setOpenKey] = useState<number | null>(null);

  const taskCount = sections.reduce((n, s) => n + s.tasks.filter((t) => t.title.trim()).length, 0);

  const updateSection = (si: number, patch: Partial<Section>) => setSections((all) => all.map((s, i) => (i === si ? { ...s, ...patch } : s)));
  const updateTask = (si: number, ti: number, patch: Partial<Task>) =>
    setSections((all) => all.map((s, i) => (i === si ? { ...s, tasks: s.tasks.map((t, j) => (j === ti ? { ...t, ...patch } : t)) } : s)));

  function addTask(si: number, at?: number) {
    const t = newTask();
    setSections((all) => all.map((s, i) => (i === si ? { ...s, tasks: [...s.tasks.slice(0, at ?? s.tasks.length), t, ...s.tasks.slice(at ?? s.tasks.length)] } : s)));
    focusTask(t.key);
  }

  function removeTask(si: number, ti: number) {
    setSections((all) => all.map((s, i) => (i === si ? { ...s, tasks: s.tasks.filter((_, j) => j !== ti) } : s)));
  }

  function moveTask(si: number, ti: number, by: -1 | 1) {
    setSections((all) => {
      const s = all[si];
      const to = ti + by;
      // Off the top or bottom of a section: into the neighbouring section.
      if (to < 0 || to >= s.tasks.length) {
        const ns = si + by;
        if (ns < 0 || ns >= all.length) return all;
        const task = s.tasks[ti];
        return all.map((x, i) => {
          if (i === si) return { ...x, tasks: x.tasks.filter((_, j) => j !== ti) };
          if (i === ns) return { ...x, tasks: by < 0 ? [...x.tasks, task] : [task, ...x.tasks] };
          return x;
        });
      }
      return all.map((x, i) => (i === si ? { ...x, tasks: move(x.tasks, ti, to) } : x));
    });
  }

  function addSection() {
    const s = newSection();
    setSections((all) => [...all, s]);
    requestAnimationFrame(() => document.getElementById(`section-${s.key}`)?.focus());
  }

  function removeSection(si: number) {
    const s = sections[si];
    const filled = s.tasks.filter((t) => t.title.trim()).length;
    if (filled > 0 && !confirm(`Remove "${s.name || "this section"}" and its ${filled} task${filled === 1 ? "" : "s"}?`)) return;
    setSections((all) => (all.length === 1 ? [newSection()] : all.filter((_, i) => i !== si)));
  }

  function addPasted(si: number) {
    const lines = (sections[si].pasting ?? "")
      .split(/\r?\n/)
      .map((l) => l.replace(/^\s*(?:[-*•]|\d+[.)])\s+/, "").trim())
      .filter(Boolean);
    setSections((all) =>
      all.map((s, i) => (i === si ? { ...s, pasting: null, tasks: [...s.tasks.filter((t) => t.title.trim() || t.details.trim() || t.due), ...lines.map((l) => newTask(l))] } : s))
    );
    if (lines.length) toast.success(`Added ${lines.length} task${lines.length === 1 ? "" : "s"}`);
  }

  function updateFolder(fi: number, patch: Partial<FolderDraft>) {
    const before = folders[fi]?.name.trim();
    setFolders((all) => all.map((f, i) => (i === fi ? { ...f, ...patch } : f)));
    // Renaming a folder keeps its tasks pointing at it.
    if (patch.name !== undefined && before) {
      const after = patch.name.trim();
      setSections((all) => all.map((s) => ({ ...s, tasks: s.tasks.map((t) => ({ ...t, folders: t.folders.map((f) => (f === before ? after : f)) })) })));
    }
  }

  function addFolder() {
    const f = newFolder();
    setFolders((all) => [...all, f]);
    requestAnimationFrame(() => document.getElementById(`folder-${f.key}`)?.focus());
  }

  function addPastedFolders() {
    const lines = (pastingFolders ?? "")
      .split(/\r?\n/)
      .map((l) => l.replace(/^\s*[-*•]\s+/, "").trim())
      .filter(Boolean);
    setFolders((all) => [...all.filter((f) => f.name.trim() || f.description.trim()), ...lines.map((l) => newFolder(l))]);
    setPastingFolders(null);
    if (lines.length) toast.success(`Added ${lines.length} folder${lines.length === 1 ? "" : "s"}`);
  }

  /** The folders to save, or an error naming the first problem. */
  function collectFolders(): { folders: { name: string; description: string | null }[] } | { error: string } {
    const out = [];
    const seen = new Set<string>();
    for (const [fi, f] of folders.entries()) {
      const name = f.name.replace(/\s+/g, " ").trim();
      if (!name) {
        if (f.description.trim()) return { error: `Give folder ${fi + 1} a name, or remove it` };
        continue;
      }
      if (/[/\\]/.test(name)) return { error: `Folder names can't contain / or \\ (“${name}”)` };
      if (seen.has(name.toLowerCase())) return { error: `There are two folders called “${name}”` };
      seen.add(name.toLowerCase());
      out.push({ name, description: f.description.trim() || null });
    }
    if (out.length > MAX_FOLDERS) return { error: `A checklist can have up to ${MAX_FOLDERS} folders` };
    return { folders: out };
  }

  // Folder names a task can point at: the named folders, as typed.
  const folderNames = folders.map((f) => f.name.replace(/\s+/g, " ").trim()).filter(Boolean);

  /** The tasks to save, or an error naming the first problem. */
  function collect():
    | { items: { section: string | null; title: string; description: string | null; dueOffsetDays: number | null; folders: string[]; needsFile: boolean }[] }
    | { error: string } {
    const items = [];
    for (const s of sections) {
      for (const [ti, t] of s.tasks.entries()) {
        const where = `${s.name.trim() ? `“${s.name.trim()}”` : "the first section"}, task ${ti + 1}`;
        if (!t.title.trim()) {
          if (t.details.trim() || t.due) return { error: `Give ${where} a name, or remove it` };
          continue;
        }
        let due: number | null = null;
        if (t.due.trim()) {
          due = Number(t.due);
          if (!Number.isInteger(due) || due < 0 || due > 999) return { error: `Due days for ${where} must be a whole number from 0 to 999` };
        }
        // Only folders still in the list (one removed above drops off its tasks).
        const taskFolders = t.folders.filter((f) => folderNames.includes(f));
        items.push({ section: s.name.trim() || null, title: t.title.trim(), description: t.details.trim() || null, dueOffsetDays: due, folders: taskFolders, needsFile: t.needsFile });
      }
    }
    if (items.length === 0) return { error: "Add at least one task" };
    if (items.length > MAX_CHECKLIST_ITEMS) return { error: `A checklist can have up to ${MAX_CHECKLIST_ITEMS} tasks` };
    return { items };
  }

  function save() {
    const c = collect();
    if ("error" in c) return void toast.error(c.error);
    const fc = collectFolders();
    if ("error" in fc) return void toast.error(fc.error);
    startTransition(async () => {
      try {
        if (template) {
          const r = await updateChecklistTemplateAction(template.id, { name, description, items: c.items, folders: fc.folders, active });
          if (!r.ok) return void toast.error(r.error);
          toast.success("Checklist saved");
          router.refresh();
        } else {
          const r = await createChecklistTemplateAction({ name, description, items: c.items, folders: fc.folders });
          if (!r.ok) return void toast.error(r.error);
          toast.success("Checklist created");
          router.push(`/admin/service-checklists/${r.data.id}`);
        }
      } catch (error) {
        toast.error(unexpectedErrorMessage(error, "Couldn't save the checklist"));
      }
    });
  }

  function remove() {
    if (!template || !confirm(`Delete "${template.name}"? Checklists already added to client workspaces stay as they are.`)) return;
    startTransition(async () => {
      const r = await deleteChecklistTemplateAction(template.id);
      if (!r.ok) return void toast.error(r.error);
      toast.success("Checklist deleted");
      router.push("/admin/service-checklists");
    });
  }

  let number = 0;

  return (
    <div className="max-w-4xl space-y-6">
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="space-y-1.5">
          <Label htmlFor="cl-name">Name</Label>
          <Input id="cl-name" value={name} onChange={(e) => setName(e.target.value)} placeholder="CILA Step II application" maxLength={200} />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="cl-desc">Description (optional)</Label>
          <Input id="cl-desc" value={description} onChange={(e) => setDescription(e.target.value)} placeholder="What this service covers" maxLength={2000} />
        </div>
      </div>

      <div className="space-y-1">
        <h2 className="text-base font-semibold">Tasks</h2>
        <p className="text-sm text-muted-foreground">
          Group tasks into sections, in the order they&apos;re done. Open a task&apos;s settings for its due date, folders, details and whether it needs a file.
        </p>
      </div>

      <div className="space-y-4">
        {sections.map((s, si) => (
          <div key={s.key} className="rounded-lg border bg-card">
            <div className="flex flex-wrap items-center gap-2 border-b bg-teal-50/70 px-3 py-2 dark:bg-teal-950/30">
              <Input
                id={`section-${s.key}`}
                aria-label={`Section ${si + 1} name`}
                value={s.name}
                onChange={(e) => updateSection(si, { name: e.target.value })}
                placeholder={si === 0 ? "Section name (optional), e.g. Client onboarding" : "Section name, e.g. New Provider Orientation"}
                maxLength={200}
                className="h-9 min-w-48 flex-1 bg-background font-medium"
              />
              <div className="flex items-center gap-1">
                <Button variant="ghost" size="icon-sm" aria-label="Move section up" disabled={si === 0} onClick={() => setSections((all) => move(all, si, si - 1))}>
                  <ArrowUp />
                </Button>
                <Button variant="ghost" size="icon-sm" aria-label="Move section down" disabled={si === sections.length - 1} onClick={() => setSections((all) => move(all, si, si + 1))}>
                  <ArrowDown />
                </Button>
                <Button variant="ghost" size="icon-sm" aria-label="Remove section" onClick={() => removeSection(si)}>
                  <Trash2 />
                </Button>
              </div>
            </div>

            <ol className="divide-y">
              {s.tasks.map((t, ti) => {
                if (t.title.trim()) number++;
                const label = t.title.trim() ? `“${t.title.trim()}”` : `task ${ti + 1}`;
                const open = openKey === t.key;
                const chosen = t.folders.filter((f) => folderNames.includes(f));
                const left = folderNames.filter((n) => !chosen.includes(n));
                return (
                  <li key={t.key} className={cn("px-3 py-1.5", open && "bg-muted/40")}>
                    <div className="flex items-center gap-2">
                      <span className="w-6 shrink-0 text-right text-sm text-muted-foreground tabular-nums">{t.title.trim() ? number : ""}</span>
                      <Input
                        id={`task-${t.key}`}
                        aria-label={`Task ${ti + 1} name`}
                        value={t.title}
                        onChange={(e) => updateTask(si, ti, { title: e.target.value })}
                        onKeyDown={(e) => {
                          if (e.key === "Enter" && !e.nativeEvent.isComposing) {
                            e.preventDefault();
                            addTask(si, ti + 1);
                          }
                        }}
                        placeholder="What needs doing, e.g. Prepare the Consulting Agreement"
                        maxLength={500}
                        className="h-9 min-w-0 flex-1 border-transparent bg-transparent shadow-none hover:border-input focus-visible:border-ring focus-visible:bg-background"
                      />
                      {/* What's set, at a glance; a click opens the settings. */}
                      <button
                        type="button"
                        onClick={() => setOpenKey(open ? null : t.key)}
                        aria-expanded={open}
                        aria-label={`${open ? "Close" : "Open"} settings for ${label}`}
                        className="flex shrink-0 items-center gap-1 rounded-md px-1.5 py-1 text-xs text-muted-foreground hover:bg-muted hover:text-foreground"
                      >
                        {t.due.trim() && (
                          <span className="inline-flex items-center gap-1 rounded bg-muted px-1.5 py-0.5 tabular-nums" title={`Due ${t.due} days after the start date`}>
                            <CalendarClock className="size-3" aria-hidden /> {t.due}d
                          </span>
                        )}
                        {chosen.length > 0 && (
                          <span className="inline-flex max-w-40 items-center gap-1 rounded bg-teal-50 px-1.5 py-0.5 text-teal-900 dark:bg-teal-950/40 dark:text-teal-200" title={chosen.join(", ")}>
                            <Folder className="size-3 shrink-0" aria-hidden />
                            <span className="truncate">{chosen[0]}</span>
                            {chosen.length > 1 && <span className="shrink-0">+{chosen.length - 1}</span>}
                          </span>
                        )}
                        {t.needsFile && (
                          <span className="inline-flex items-center gap-1 rounded bg-amber-100 px-1.5 py-0.5 text-amber-800 dark:bg-amber-950/50 dark:text-amber-300" title="Needs a file before it can be marked done">
                            <FileCheck2 className="size-3" aria-hidden /> File
                          </span>
                        )}
                        {t.details.trim() && <FileText className="size-3.5" aria-label="Has details" />}
                        <ChevronDown className={cn("size-4 transition-transform", open && "rotate-180")} aria-hidden />
                      </button>
                      <DropdownMenu>
                        <DropdownMenuTrigger render={<Button variant="ghost" size="icon-sm" aria-label={`More for ${label}`} title="Move or remove" />}>
                          <MoreHorizontal />
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="end" className="min-w-44">
                          <DropdownMenuItem disabled={si === 0 && ti === 0} onClick={() => moveTask(si, ti, -1)}>
                            <ArrowUp /> Move up
                          </DropdownMenuItem>
                          <DropdownMenuItem disabled={si === sections.length - 1 && ti === s.tasks.length - 1} onClick={() => moveTask(si, ti, 1)}>
                            <ArrowDown /> Move down
                          </DropdownMenuItem>
                          <DropdownMenuItem onClick={() => addTask(si, ti + 1)}>
                            <Plus /> Add task below
                          </DropdownMenuItem>
                          <DropdownMenuSeparator />
                          <DropdownMenuItem variant="destructive" onClick={() => removeTask(si, ti)}>
                            <Trash2 /> Remove task
                          </DropdownMenuItem>
                        </DropdownMenuContent>
                      </DropdownMenu>
                    </div>

                    {open && (
                      <div className="mt-2 mb-1 ml-8 space-y-3 rounded-lg border bg-background p-3 text-sm">
                        <label className="flex flex-wrap items-center gap-2">
                          <span className="w-24 shrink-0 text-muted-foreground">Due</span>
                          <Input
                            type="number"
                            inputMode="numeric"
                            min={0}
                            max={999}
                            aria-label={`Due days for ${label}`}
                            value={t.due}
                            onChange={(e) => updateTask(si, ti, { due: e.target.value })}
                            placeholder="–"
                            className="h-8 w-16 tabular-nums"
                          />
                          <span className="text-muted-foreground">days after the start date (empty: no due date)</span>
                        </label>

                        <div className="flex flex-wrap items-start gap-2">
                          <span className="w-24 shrink-0 pt-1 text-muted-foreground">Files go to</span>
                          {folderNames.length === 0 ? (
                            <span className="pt-1 text-muted-foreground">The task only. Add folders below to file its uploads in the client&apos;s Files.</span>
                          ) : (
                            <div className="flex min-w-0 flex-1 flex-wrap items-center gap-1.5">
                              {chosen.length === 0 && <span className="text-muted-foreground">The task only</span>}
                              {chosen.map((f, i) => (
                                <span key={f} className="inline-flex h-7 max-w-full items-center gap-1 rounded-md border bg-teal-50 pr-0.5 pl-2 dark:bg-teal-950/40">
                                  <span className="truncate">{f}</span>
                                  {i === 0 && chosen.length > 1 && <span className="shrink-0 text-xs text-muted-foreground">(default)</span>}
                                  <button
                                    type="button"
                                    aria-label={`Remove ${f} from ${label}`}
                                    onClick={() => updateTask(si, ti, { folders: chosen.filter((x) => x !== f) })}
                                    className="flex size-6 shrink-0 items-center justify-center rounded text-muted-foreground hover:bg-background hover:text-foreground"
                                  >
                                    <X className="size-3.5" />
                                  </button>
                                </span>
                              ))}
                              {left.length > 0 && (
                                <select
                                  aria-label={`Add a folder to ${label}`}
                                  value=""
                                  onChange={(e) => e.target.value && updateTask(si, ti, { folders: [...chosen, e.target.value] })}
                                  className="h-7 max-w-64 truncate rounded-md border border-dashed border-input bg-background px-2 text-muted-foreground"
                                >
                                  <option value="">{chosen.length ? "+ Another folder…" : "+ Add a folder…"}</option>
                                  {left.map((n) => (
                                    <option key={n} value={n}>
                                      {n}
                                    </option>
                                  ))}
                                </select>
                              )}
                            </div>
                          )}
                        </div>

                        <label className="flex items-start gap-2">
                          <span className="w-24 shrink-0 text-muted-foreground">Finishing</span>
                          <Checkbox className="mt-0.5" checked={t.needsFile} onCheckedChange={(v) => updateTask(si, ti, { needsFile: Boolean(v) })} />
                          <span>
                            Needs a file before it can be marked done
                            <span className="block text-xs text-muted-foreground">Added to the task{folderNames.length ? " or put in its folder" : ""}.</span>
                          </span>
                        </label>

                        <div className="flex flex-wrap items-start gap-2">
                          <span className="w-24 shrink-0 pt-1 text-muted-foreground">Details</span>
                          <Textarea
                            aria-label={`Details for ${label}`}
                            value={t.details}
                            onChange={(e) => updateTask(si, ti, { details: e.target.value })}
                            placeholder="What “done” looks like, forms to use, links. The client can see this."
                            maxLength={4000}
                            className="min-h-16 min-w-0 flex-1 text-sm"
                          />
                        </div>

                        <div className="flex justify-end">
                          <Button size="sm" variant="outline" onClick={() => setOpenKey(null)}>
                            Done
                          </Button>
                        </div>
                      </div>
                    )}
                  </li>
                );
              })}
            </ol>

            {s.pasting !== null ? (
              <div className="space-y-2 border-t p-3">
                <Label htmlFor={`paste-${s.key}`}>Paste a list: one task per line</Label>
                <Textarea
                  id={`paste-${s.key}`}
                  value={s.pasting}
                  onChange={(e) => updateSection(si, { pasting: e.target.value })}
                  placeholder={"NPO Session 1\nNPO Session 2\nNPO Session 3"}
                  className="min-h-32 text-sm"
                  autoFocus
                />
                <div className="flex gap-2">
                  <Button size="sm" onClick={() => addPasted(si)} disabled={!s.pasting.trim()}>
                    Add these tasks
                  </Button>
                  <Button size="sm" variant="outline" onClick={() => updateSection(si, { pasting: null })}>
                    Cancel
                  </Button>
                </div>
              </div>
            ) : (
              <div className="flex flex-wrap gap-2 border-t p-2">
                <Button variant="ghost" size="sm" onClick={() => addTask(si)}>
                  <Plus /> Add task
                </Button>
                <Button variant="ghost" size="sm" onClick={() => updateSection(si, { pasting: "" })}>
                  <ClipboardPaste /> Paste a list
                </Button>
              </div>
            )}
          </div>
        ))}

        <Button variant="outline" onClick={addSection}>
          <Plus /> Add section
        </Button>
      </div>

      <div className="space-y-3">
        <div className="space-y-1">
          <h2 className="text-base font-semibold">Folders</h2>
          <p className="text-sm text-muted-foreground">
            Made in the client&apos;s Files when this checklist is added, inside a folder named after the checklist. Folders that are already
            there are reused. “What goes in it” shows on the folder. Give a task one or more folders above: whoever adds a file to the task
            picks which one it goes in (the first is picked to start with).
          </p>
        </div>
        {folders.length > 0 && (
          <ol className="divide-y rounded-lg border bg-card">
            {folders.map((f, fi) => {
              const label = f.name.trim() ? `“${f.name.trim()}”` : `folder ${fi + 1}`;
              return (
                <li key={f.key} className="grid grid-cols-[1rem_1fr_auto] items-center gap-x-2 gap-y-1.5 px-3 py-2">
                  <Folder className="size-4 shrink-0 text-primary" aria-hidden />
                  <Input
                    id={`folder-${f.key}`}
                    aria-label={`Folder ${fi + 1} name`}
                    value={f.name}
                    onChange={(e) => updateFolder(fi, { name: e.target.value })}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" && !e.nativeEvent.isComposing) {
                        e.preventDefault();
                        addFolder();
                      }
                    }}
                    placeholder="Folder name, e.g. 03 – IRS & Tax Documents"
                    maxLength={120}
                    className="h-9 font-medium"
                  />
                  <div className="flex items-center gap-0.5">
                    <Button variant="ghost" size="icon-sm" aria-label={`Move ${label} up`} disabled={fi === 0} onClick={() => setFolders((all) => move(all, fi, fi - 1))}>
                      <ArrowUp />
                    </Button>
                    <Button variant="ghost" size="icon-sm" aria-label={`Move ${label} down`} disabled={fi === folders.length - 1} onClick={() => setFolders((all) => move(all, fi, fi + 1))}>
                      <ArrowDown />
                    </Button>
                    <Button variant="ghost" size="icon-sm" aria-label={`Remove ${label}`} onClick={() => setFolders((all) => all.filter((_, i) => i !== fi))}>
                      <Trash2 />
                    </Button>
                  </div>
                  <Input
                    aria-label={`What goes in ${label}`}
                    value={f.description}
                    onChange={(e) => updateFolder(fi, { description: e.target.value })}
                    placeholder="What goes in it (optional), e.g. EIN letter, IRS correspondence"
                    maxLength={500}
                    className="col-start-2 h-8 text-sm text-muted-foreground"
                  />
                </li>
              );
            })}
          </ol>
        )}
        {pastingFolders !== null ? (
          <div className="space-y-2 rounded-lg border p-3">
            <Label htmlFor="paste-folders">Paste a list: one folder per line</Label>
            <Textarea
              id="paste-folders"
              value={pastingFolders}
              onChange={(e) => setPastingFolders(e.target.value)}
              placeholder={"01 – Client Onboarding & Engagement\n02 – Application Form\n03 – IRS & Tax Documents"}
              className="min-h-32 text-sm"
              autoFocus
            />
            <div className="flex gap-2">
              <Button size="sm" onClick={addPastedFolders} disabled={!pastingFolders.trim()}>
                Add these folders
              </Button>
              <Button size="sm" variant="outline" onClick={() => setPastingFolders(null)}>
                Cancel
              </Button>
            </div>
          </div>
        ) : (
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" onClick={addFolder}>
              <FolderPlus /> Add folder
            </Button>
            <Button variant="ghost" onClick={() => setPastingFolders("")}>
              <ClipboardPaste /> Paste a list
            </Button>
          </div>
        )}
      </div>

      {template && (
        <label className="flex items-center gap-2 text-sm">
          <Checkbox checked={active} onCheckedChange={(v) => setActive(Boolean(v))} />
          Active (offered when adding a checklist to a client)
        </label>
      )}
      <div className="flex flex-wrap items-center gap-3 border-t pt-4">
        <Button onClick={save} disabled={isPending || !name.trim() || taskCount === 0}>
          {template ? "Save checklist" : "Create checklist"}
        </Button>
        {template && (
          <Button variant="outline" onClick={remove} disabled={isPending}>
            Delete
          </Button>
        )}
        <span className="text-sm text-muted-foreground tabular-nums">
          {taskCount} task{taskCount === 1 ? "" : "s"} in {sections.length} section{sections.length === 1 ? "" : "s"}
          {folders.some((f) => f.name.trim()) && ` · ${folders.filter((f) => f.name.trim()).length} folders`}
        </span>
      </div>
      {template && <p className="text-xs text-muted-foreground">Changes apply to checklists added from now on. Ones already in client workspaces keep their tasks and folders.</p>}
    </div>
  );
}
