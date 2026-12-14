"use client";

import { useEffect, useMemo, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Folder, ListChecks } from "lucide-react";
import { addChecklistAction, addChecklistOptionsAction } from "@/lib/actions/service-checklists";
import { assignStaff } from "@/lib/actions/workspaces";
import { unexpectedErrorMessage } from "@/lib/action-result";
import { groupBySection } from "@/lib/checklist-outline";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { SearchableSelect } from "@/components/ui/searchable-select";

type Options = {
  assignedHere: boolean;
  me: string;
  templates: {
    id: string;
    name: string;
    description: string | null;
    items: { id: string; section: string | null; title: string; dueOffsetDays: number | null }[];
    folders: { name: string; description: string | null }[];
  }[];
  team: { id: string; name: string }[];
  /** Our people not assigned here yet: added from the dialog as staff. */
  others: { id: string; name: string }[];
};

/**
 * "Add checklist" (docs/service-checklists-plan.md): pick a service
 * checklist, untick what isn't in this client's agreement, assign the team
 * and an optional start date for due dates. Creates a project in the
 * client's workspace that they can follow.
 */
export function AddChecklistDialog({ orgId, workspaceName }: { orgId: string; workspaceName: string }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [options, setOptions] = useState<Options | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [templateId, setTemplateId] = useState("");
  const [excluded, setExcluded] = useState<Set<string>>(new Set());
  const [people, setPeople] = useState<Set<string>>(new Set());
  const [startDate, setStartDate] = useState("");
  const [name, setName] = useState("");
  const [makeFolders, setMakeFolders] = useState(true);
  const [isPending, startTransition] = useTransition();
  const [adding, startAdding] = useTransition();

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    addChecklistOptionsAction(orgId)
      .then((r) => {
        if (cancelled) return;
        if (!r.ok) return setLoadError(r.error);
        setOptions(r.data);
        setTemplateId((t) => t || r.data.templates[0]?.id || "");
        // Default: everyone assigned to the workspace.
        setPeople(new Set(r.data.team.map((p) => p.id)));
      })
      .catch((e) => !cancelled && setLoadError(unexpectedErrorMessage(e, "Couldn't load the checklists")));
    return () => {
      cancelled = true;
    };
  }, [open, orgId]);

  const template = options?.templates.find((t) => t.id === templateId) ?? null;
  const groups = useMemo(() => (template ? groupBySection(template.items) : []), [template]);
  const included = template ? template.items.filter((i) => !excluded.has(i.id)) : [];
  const hasOffsets = template?.items.some((i) => i.dueOffsetDays != null) ?? false;

  function toggle(set: Set<string>, id: string, on: boolean) {
    const next = new Set(set);
    if (on) next.add(id);
    else next.delete(id);
    return next;
  }

  /** Assigns one of our people to the workspace as staff, then ticks them here. */
  function addPerson(id: string) {
    const person = options?.others.find((p) => p.id === id);
    if (!person) return;
    startAdding(async () => {
      try {
        const r = await assignStaff({ orgId, homeUserId: id, role: "STAFF", canAssign: false });
        if (!r.ok) return void toast.error(r.error);
        setOptions((o) =>
          o && {
            ...o,
            assignedHere: o.assignedHere || id === o.me,
            team: [...o.team, person].sort((a, b) => a.name.localeCompare(b.name)),
            others: o.others.filter((p) => p.id !== id),
          }
        );
        setPeople((s) => toggle(s, id, true));
        toast.success(`${person.name} added to ${workspaceName}`);
        router.refresh();
      } catch (error) {
        toast.error(unexpectedErrorMessage(error, "Couldn't add them"));
      }
    });
  }

  function submit() {
    if (!template) return;
    startTransition(async () => {
      try {
        const r = await addChecklistAction({
          orgId,
          templateId: template.id,
          itemIds: included.map((i) => i.id),
          assigneeHomeUserIds: [...people],
          startDate: startDate || null,
          name: name.trim() || null,
          makeFolders,
        });
        if (!r.ok) return void toast.error(r.error);
        toast.success(
          `Added "${name.trim() || template.name}" to ${workspaceName} (${r.data.items} items${r.data.folders ? `, ${r.data.folders} folders in Files` : ""})`
        );
        setOpen(false);
        setExcluded(new Set());
        setName("");
        router.refresh();
      } catch (error) {
        toast.error(unexpectedErrorMessage(error, "Couldn't add the checklist"));
      }
    });
  }

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger
        render={
          <Button size="sm">
            <ListChecks className="size-4" /> Add checklist
          </Button>
        }
      />
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>Add a checklist to {workspaceName}</DialogTitle>
          <DialogDescription>It becomes a project in {workspaceName}&apos;s workspace, one task per item. The client can follow it as items are completed.</DialogDescription>
        </DialogHeader>

        {loadError ? (
          <p className="text-sm text-destructive">{loadError}</p>
        ) : !options ? (
          <p className="text-sm text-muted-foreground">Loading…</p>
        ) : options.templates.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            There are no service checklists yet. Add them in <Link className="underline" href="/admin/service-checklists">Admin → Service checklists</Link>.
          </p>
        ) : (
          <div className="space-y-5">
            {!options.assignedHere && (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-100">
                <span>You aren&apos;t assigned to {workspaceName}. The checklist is added as you there.</span>
                {options.others.some((p) => p.id === options.me) && (
                  <Button size="sm" variant="outline" disabled={adding} onClick={() => addPerson(options.me)}>
                    Assign me
                  </Button>
                )}
              </div>
            )}
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label>Checklist</Label>
                <Select
                  items={Object.fromEntries(options.templates.map((t) => [t.id, t.name]))}
                  value={templateId}
                  onValueChange={(v) => {
                    setTemplateId(v ?? "");
                    setExcluded(new Set());
                  }}
                >
                  <SelectTrigger className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {options.templates.map((t) => (
                      <SelectItem key={t.id} value={t.id}>
                        {t.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="cl-project-name">Project name (optional)</Label>
                <Input id="cl-project-name" value={name} onChange={(e) => setName(e.target.value)} placeholder={template?.name ?? ""} maxLength={200} />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="cl-start">Start date {hasOffsets ? "(sets the due dates)" : "(optional)"}</Label>
                <Input id="cl-start" type="date" value={startDate} onChange={(e) => setStartDate(e.target.value)} />
              </div>
            </div>

            <div className="space-y-1.5">
              <Label>Assign every item to</Label>
              {options.team.length === 0 ? (
                <p className="text-sm text-muted-foreground">Nobody is assigned to {workspaceName} yet. Items start unassigned.</p>
              ) : (
                <div className="flex flex-wrap gap-x-5 gap-y-2">
                  {options.team.map((p) => (
                    <label key={p.id} className="flex items-center gap-2 text-sm">
                      <Checkbox checked={people.has(p.id)} onCheckedChange={(v) => setPeople((s) => toggle(s, p.id, Boolean(v)))} />
                      {p.name}
                    </label>
                  ))}
                </div>
              )}
              {options.others.length > 0 && (
                <SearchableSelect
                  key={options.others.length}
                  items={Object.fromEntries(options.others.map((p) => [p.id, p.name]))}
                  value={null}
                  onValueChange={(id) => id && addPerson(id)}
                  disabled={adding}
                  size="sm"
                  className="mt-1 w-full sm:w-72"
                  placeholder={adding ? "Adding…" : `Add someone to ${workspaceName}…`}
                  searchPlaceholder="Search the team…"
                  emptyText="Nobody else to add."
                />
              )}
              <p className="text-xs text-muted-foreground">People you add join {workspaceName} as staff. Change who does each item later, on the checklist.</p>
            </div>

            {template && template.folders.length > 0 && (
              <div className="space-y-1.5">
                <label className="flex items-center gap-2 text-sm font-medium">
                  <Checkbox checked={makeFolders} onCheckedChange={(v) => setMakeFolders(Boolean(v))} />
                  Make {template.folders.length} folders in {workspaceName}&apos;s Files
                </label>
                {makeFolders && (
                  <div className="rounded-md border bg-muted/30 px-3 py-2 text-sm">
                    <p className="flex items-center gap-1.5 font-medium">
                      <Folder className="size-3.5 text-primary" aria-hidden /> {name.trim() || template.name}
                    </p>
                    <ul className="mt-1 max-h-32 space-y-0.5 overflow-y-auto pl-5 text-muted-foreground">
                      {template.folders.map((f) => (
                        <li key={f.name} className="flex items-center gap-1.5 truncate" title={f.description ?? undefined}>
                          <Folder className="size-3.5 shrink-0" aria-hidden /> {f.name}
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>
            )}

            {template && (
              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <Label>
                    Items <span className="font-normal text-muted-foreground tabular-nums">· {included.length} of {template.items.length}</span>
                  </Label>
                  <span className="flex gap-2 text-xs">
                    <button type="button" className="underline" onClick={() => setExcluded(new Set())}>
                      All
                    </button>
                    <button type="button" className="underline" onClick={() => setExcluded(new Set(template.items.map((i) => i.id)))}>
                      None
                    </button>
                  </span>
                </div>
                <p className="text-xs text-muted-foreground">Untick anything that isn&apos;t in this client&apos;s agreement.</p>
                <div className="max-h-72 overflow-y-auto rounded-md border">
                  {groups.map((g, gi) => (
                    <div key={gi}>
                      {g.section && <p className="sticky top-0 border-b bg-muted px-3 py-1.5 text-xs font-semibold">{g.section}</p>}
                      {g.rows.map((item) => (
                        <label key={item.id} className="flex items-start gap-2 border-b px-3 py-1.5 text-sm last:border-b-0">
                          <Checkbox className="mt-0.5" checked={!excluded.has(item.id)} onCheckedChange={(v) => setExcluded((s) => toggle(s, item.id, !v))} />
                          <span className="flex-1">{item.title}</span>
                          {item.dueOffsetDays != null && <span className="text-xs text-muted-foreground tabular-nums">Day {item.dueOffsetDays}</span>}
                        </label>
                      ))}
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}

        <DialogFooter>
          <Button variant="outline" onClick={() => setOpen(false)}>
            Cancel
          </Button>
          <Button onClick={submit} disabled={isPending || !template || included.length === 0 || !options?.assignedHere}>
            {isPending ? "Adding…" : "Add checklist"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
