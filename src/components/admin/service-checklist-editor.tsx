"use client";

import { useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { parseOutline, groupBySection } from "@/lib/checklist-outline";
import { createChecklistTemplateAction, deleteChecklistTemplateAction, updateChecklistTemplateAction } from "@/lib/actions/service-checklists";
import { unexpectedErrorMessage } from "@/lib/action-result";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Checkbox } from "@/components/ui/checkbox";

const EXAMPLE = `# Program descriptions
Description of individuals to be served [+7d]
> Who the agency will serve, and their needs.

# Policies & procedures
Admission policy (115.320) [+14d]
Informed Consent policy (115.210) [+14d]`;

/** Write or change a service checklist: name, description, and its items as an outline with a live preview. */
export function ServiceChecklistEditor({
  template,
}: {
  template?: { id: string; name: string; description: string | null; active: boolean; outline: string };
}) {
  const router = useRouter();
  const [name, setName] = useState(template?.name ?? "");
  const [description, setDescription] = useState(template?.description ?? "");
  const [outline, setOutline] = useState(template?.outline ?? "");
  const [active, setActive] = useState(template?.active ?? true);
  const [isPending, startTransition] = useTransition();
  const parsed = useMemo(() => parseOutline(outline), [outline]);
  const groups = useMemo(() => groupBySection(parsed.items), [parsed.items]);

  function save() {
    startTransition(async () => {
      try {
        if (template) {
          const r = await updateChecklistTemplateAction(template.id, { name, description, outline, active });
          if (!r.ok) return void toast.error(r.error);
          toast.success("Checklist saved");
          router.refresh();
        } else {
          const r = await createChecklistTemplateAction({ name, description, outline });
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

  return (
    <div className="grid gap-6 lg:grid-cols-2">
      <div className="space-y-4">
        <div className="space-y-1.5">
          <Label htmlFor="cl-name">Name</Label>
          <Input id="cl-name" value={name} onChange={(e) => setName(e.target.value)} placeholder="CILA Step II application" maxLength={200} />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="cl-desc">Description (optional)</Label>
          <Input id="cl-desc" value={description} onChange={(e) => setDescription(e.target.value)} placeholder="What this service covers" maxLength={2000} />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="cl-outline">Items</Label>
          <p className="text-xs text-muted-foreground">
            One item per line, in order. <code># Section</code> starts a section, <code>&gt; text</code> adds details to the item above, and{" "}
            <code>[+14d]</code> at the end makes it due 14 days after the checklist&apos;s start date.
          </p>
          <Textarea id="cl-outline" value={outline} onChange={(e) => setOutline(e.target.value)} placeholder={EXAMPLE} className="min-h-[28rem] font-mono text-sm" spellCheck={false} />
          {parsed.errors.map((e) => (
            <p key={e} className="text-sm text-destructive">
              {e}
            </p>
          ))}
        </div>
        {template && (
          <label className="flex items-center gap-2 text-sm">
            <Checkbox checked={active} onCheckedChange={(v) => setActive(Boolean(v))} />
            Active (offered when adding a checklist to a client)
          </label>
        )}
        <div className="flex flex-wrap gap-2">
          <Button onClick={save} disabled={isPending || !name.trim() || parsed.items.length === 0 || parsed.errors.length > 0}>
            {template ? "Save checklist" : "Create checklist"}
          </Button>
          {template && (
            <Button variant="outline" onClick={remove} disabled={isPending}>
              Delete
            </Button>
          )}
        </div>
        {template && <p className="text-xs text-muted-foreground">Changes apply to checklists added from now on. Ones already in client workspaces keep their tasks.</p>}
      </div>

      <div className="space-y-2">
        <p className="text-sm font-medium">
          Preview <span className="font-normal text-muted-foreground tabular-nums">· {parsed.items.length} items</span>
        </p>
        <div className="max-h-[40rem] overflow-y-auto rounded-lg border bg-card">
          {parsed.items.length === 0 ? (
            <p className="p-6 text-center text-sm text-muted-foreground">The items you type show here.</p>
          ) : (
            groups.map((g, gi) => (
              <div key={gi}>
                {g.section && <p className="border-b bg-teal-50/70 px-3 py-2 text-xs font-semibold text-teal-800 dark:bg-teal-950/30 dark:text-teal-200">{g.section}</p>}
                <ol className="divide-y">
                  {g.rows.map((item, i) => (
                    <li key={i} className="flex items-start justify-between gap-3 px-3 py-2 text-sm">
                      <span>
                        {item.title}
                        {item.description && <span className="block text-xs whitespace-pre-line text-muted-foreground">{item.description}</span>}
                      </span>
                      {item.dueOffsetDays != null && <span className="shrink-0 text-xs text-muted-foreground tabular-nums">Day {item.dueOffsetDays}</span>}
                    </li>
                  ))}
                </ol>
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
}
