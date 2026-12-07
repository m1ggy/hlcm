"use client";

import { useEffect, useState, useTransition } from "react";
import { toast } from "sonner";
import { Folder, RotateCcw, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { deleteForeverAction, emptyTrashAction, listTrashAction, restoreFromTrashAction } from "@/lib/actions/folders";
import { unexpectedErrorMessage, type ActionResult } from "@/lib/action-result";
import type { FolderOwner } from "@/lib/file-folders";
import type { TrashItem } from "@/lib/file-trash";
import { FileTypeIcon } from "./file-icon";
import { formatBytes } from "./format-bytes";

// The Trash for one folder browser (src/lib/file-trash.ts): restore an item
// to where it was, delete it for good, or empty the lot. Anything left here
// is deleted automatically after TRASH_DAYS.

const TRASH_DAYS = 30; // mirrors src/lib/file-trash.ts (a server module)
const DAY = 24 * 60 * 60 * 1000;

function daysLeft(deletedAt: Date) {
  return Math.max(0, Math.ceil((new Date(deletedAt).getTime() + TRASH_DAYS * DAY - Date.now()) / DAY));
}

export function TrashDialog({
  owner,
  open,
  onOpenChange,
  onChanged,
}: {
  owner: FolderOwner;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** After a restore or delete: the page refreshes its files. */
  onChanged: () => void;
}) {
  const [items, setItems] = useState<TrashItem[] | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [, startTransition] = useTransition();

  useEffect(() => {
    if (!open) return;
    let live = true;
    listTrashAction(owner)
      .then((r) => {
        if (!live) return;
        if (r.ok) setItems(r.data);
        else toast.error(r.error);
      })
      .catch((e) => live && toast.error(unexpectedErrorMessage(e, "Couldn't open the Trash")));
    return () => {
      live = false;
      setItems(null);
    };
  }, [open, owner]);

  function act<T>(key: string, fn: () => Promise<ActionResult<T>>, done: (data: T) => void) {
    setBusy(key);
    startTransition(async () => {
      try {
        const r = await fn();
        if (!r.ok) {
          toast.error(r.error);
          return;
        }
        done(r.data);
        onChanged();
      } catch (e) {
        toast.error(unexpectedErrorMessage(e, "That didn't work. Please try again."));
      } finally {
        setBusy(null);
      }
    });
  }

  const drop = (item: TrashItem) => setItems((list) => list?.filter((i) => !(i.kind === item.kind && i.id === item.id)) ?? null);

  function restore(item: TrashItem) {
    act(`restore:${item.id}`, () => restoreFromTrashAction(owner, [{ kind: item.kind, id: item.id }]), () => {
      drop(item);
      toast.success(`Restored "${item.name}" to ${item.from}`);
    });
  }

  function deleteForever(item: TrashItem) {
    const what =
      item.kind === "folder"
        ? `the folder "${item.name}" and the ${item.fileCount} file${item.fileCount === 1 ? "" : "s"} in it`
        : `"${item.name}"`;
    if (!confirm(`Delete ${what} for good? This can't be undone.`)) return;
    act(`delete:${item.id}`, () => deleteForeverAction(owner, { kind: item.kind, id: item.id }), () => {
      drop(item);
      toast.success(`Deleted "${item.name}" for good`);
    });
  }

  function empty() {
    if (!confirm("Delete everything in the Trash for good? This can't be undone.")) return;
    act("empty", () => emptyTrashAction(owner), () => {
      setItems([]);
      toast.success("Trash emptied");
    });
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>Trash</DialogTitle>
          <DialogDescription>Deleted files and folders stay here for {TRASH_DAYS} days, then they&apos;re deleted for good.</DialogDescription>
        </DialogHeader>

        {items === null ? (
          <p className="py-8 text-center text-sm text-muted-foreground">Loading…</p>
        ) : items.length === 0 ? (
          <p className="rounded-lg border border-dashed py-8 text-center text-sm text-muted-foreground">The Trash is empty</p>
        ) : (
          <div className="max-h-[60vh] divide-y overflow-y-auto rounded-lg border">
            {items.map((item) => {
              const left = daysLeft(item.deletedAt);
              return (
                <div key={`${item.kind}:${item.id}`} className="flex items-center gap-3 px-3 py-2">
                  <div className="flex size-8 shrink-0 items-center justify-center rounded-md bg-muted text-muted-foreground">
                    {item.kind === "folder" ? <Folder className="size-4" /> : <FileTypeIcon mimeType={item.mimeType ?? ""} className="size-4" />}
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium" title={item.name}>
                      {item.name}
                    </p>
                    <p className="truncate text-xs text-muted-foreground">
                      {item.kind === "folder"
                        ? `${item.fileCount} file${item.fileCount === 1 ? "" : "s"}${item.folderCount ? ` · ${item.folderCount} folder${item.folderCount === 1 ? "" : "s"}` : ""}`
                        : formatBytes(item.sizeBytes)}
                      {" · from "}
                      {item.from}
                      {" · deleted "}
                      {new Date(item.deletedAt).toLocaleDateString()}
                      {item.deletedBy && ` by ${item.deletedBy}`}
                      {" · "}
                      <span className={left <= 3 ? "text-destructive" : undefined}>
                        {left === 0 ? "goes today" : `${left} day${left === 1 ? "" : "s"} left`}
                      </span>
                    </p>
                  </div>
                  <Button size="sm" variant="outline" loading={busy === `restore:${item.id}`} disabled={!!busy} onClick={() => restore(item)}>
                    <RotateCcw className="size-3.5" /> Restore
                  </Button>
                  <Button
                    size="icon-sm"
                    variant="ghost"
                    title="Delete for good"
                    aria-label={`Delete "${item.name}" for good`}
                    loading={busy === `delete:${item.id}`}
                    disabled={!!busy}
                    onClick={() => deleteForever(item)}
                  >
                    <Trash2 className="size-3.5" />
                  </Button>
                </div>
              );
            })}
          </div>
        )}

        {items && items.length > 0 && (
          <div className="flex justify-end">
            <Button variant="destructive" size="sm" loading={busy === "empty"} disabled={!!busy} onClick={empty}>
              <Trash2 className="size-3.5" /> Empty Trash
            </Button>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
