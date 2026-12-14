"use client";

import { useState } from "react";
import { FolderOpen, Upload } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { cn } from "@/lib/utils";
import { MAX_FILE_DESCRIPTION } from "@/lib/file-limits";

const SHOWN = 5;

export type UploadFolderChoice = { id: string; label: string };

/**
 * The step between picking/dropping files and sending them: an optional
 * description that goes on every file in the batch. `files` null = closed.
 * With `folders` (a checklist task's Files folders), also which one the
 * batch goes in: the first is picked to start with.
 */
export function UploadDialog({
  files,
  onCancel,
  onUpload,
  folders,
}: {
  files: { name: string }[] | null;
  onCancel: () => void;
  onUpload: (description: string, folderId?: string) => void;
  folders?: UploadFolderChoice[];
}) {
  return (
    <Dialog open={files !== null} onOpenChange={(open) => !open && onCancel()}>
      <DialogContent className={folders?.length ? "sm:max-w-xl" : "sm:max-w-md"}>
        {/* Remounted per batch so the box starts empty. */}
        {files && <UploadForm key={files.map((f) => f.name).join("\n")} files={files} onCancel={onCancel} onUpload={onUpload} folders={folders} />}
      </DialogContent>
    </Dialog>
  );
}

function UploadForm({
  files,
  onCancel,
  onUpload,
  folders,
}: {
  files: { name: string }[];
  onCancel: () => void;
  onUpload: (description: string, folderId?: string) => void;
  folders?: UploadFolderChoice[];
}) {
  const [description, setDescription] = useState("");
  const [folderId, setFolderId] = useState(folders?.[0]?.id ?? "");
  const send = () => onUpload(description, folders?.length ? folderId : undefined);
  const tooLong = description.length > MAX_FILE_DESCRIPTION;
  const many = files.length > 1;

  return (
    <form
      className="space-y-4"
      onSubmit={(e) => {
        e.preventDefault();
        if (!tooLong) send();
      }}
    >
      <DialogHeader>
        <DialogTitle>{many ? `Upload ${files.length} files` : "Upload file"}</DialogTitle>
        <DialogDescription className="sr-only">Add an optional description, then upload.</DialogDescription>
      </DialogHeader>

      <ul className="space-y-0.5 text-sm">
        {files.slice(0, SHOWN).map((f, i) => (
          <li key={i} className="truncate" title={f.name}>
            {f.name}
          </li>
        ))}
        {files.length > SHOWN && <li className="text-muted-foreground">and {files.length - SHOWN} more</li>}
      </ul>

      {folders && folders.length > 0 && (
        <fieldset className="min-w-0 space-y-1.5">
          <legend className="text-xs font-medium text-muted-foreground">{folders.length === 1 ? `Also goes in this folder in Files` : `Which folder in Files ${many ? "they go" : "it goes"} in`}</legend>
          <div className="space-y-1">
            {folders.map((f) => (
              <label
                key={f.id}
                className={cn(
                  "flex cursor-pointer items-center gap-2 rounded-md border px-3 py-2 text-sm",
                  folderId === f.id ? "border-primary bg-primary/5" : "hover:bg-accent/50"
                )}
              >
                <input type="radio" name="upload-folder" value={f.id} checked={folderId === f.id} onChange={() => setFolderId(f.id)} className="accent-primary" />
                <FolderOpen className="size-4 shrink-0 text-primary" aria-hidden />
                <span className="min-w-0 truncate" title={f.label}>
                  {f.label}
                </span>
              </label>
            ))}
          </div>
        </fieldset>
      )}

      <div className="space-y-1.5">
        <label htmlFor="upload-description" className="text-xs font-medium text-muted-foreground">
          Description <span className="font-normal">(optional{many ? ", added to every file" : ""})</span>
        </label>
        <Textarea
          id="upload-description"
          autoFocus
          value={description}
          onChange={(e) => setDescription(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && (e.metaKey || e.ctrlKey) && !tooLong) {
              e.preventDefault();
              send();
            }
          }}
          placeholder="What is this? Notes, context, anything worth knowing…"
          aria-invalid={tooLong || undefined}
          className="max-h-80 min-h-24"
        />
        {description.length > 0 && (
          <p className={cn("text-right text-xs", tooLong ? "text-destructive" : "text-muted-foreground")}>
            {description.length.toLocaleString()} / {MAX_FILE_DESCRIPTION.toLocaleString()}
          </p>
        )}
      </div>

      <DialogFooter>
        <Button type="button" variant="outline" onClick={onCancel}>
          Cancel
        </Button>
        <Button type="submit" disabled={tooLong}>
          <Upload className="size-3.5" /> Upload
        </Button>
      </DialogFooter>
    </form>
  );
}
