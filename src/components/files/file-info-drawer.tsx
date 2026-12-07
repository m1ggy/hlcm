"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import { toast } from "sonner";
import { Download, Eye, Pencil, RotateCcw, Trash2, Upload } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Textarea } from "@/components/ui/textarea";
import { listFileVersions, revertFileVersion, updateFileDescription } from "@/lib/actions/files";
import { useUpload } from "./use-upload";
import { UploadProgress } from "./upload-progress";
import { unexpectedErrorMessage } from "@/lib/action-result";
import { MAX_FILE_BYTES, MAX_FILE_DESCRIPTION, fileTooLargeMessage } from "@/lib/file-limits";
import { formatBytes } from "./format-bytes";
import type { FileRow } from "./types";
import { canPreview, FilePreviewDialog } from "./file-preview-dialog";

type VersionRow = {
  id: string;
  version: number;
  fileName: string;
  sizeBytes: number;
  createdAt: Date;
  uploadedBy: { name: string };
};

// One drawer instance per pool, opened against whichever file was clicked.
// `file` stays populated after close (only `open` flips) so the closing
// transition doesn't flash empty content.
export function FileInfoDrawer({
  file,
  open,
  onOpenChange,
  canEdit,
  isDeleting,
  onDelete,
  onChanged,
  signAction,
  extraActions,
  toTrash,
}: {
  file: FileRow | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  canEdit: boolean;
  isDeleting: boolean;
  onDelete: () => void;
  onChanged: () => void;
  signAction?: React.ReactNode;
  /** More buttons in the action row (FileBrowser: Rename, Move). */
  extraActions?: React.ReactNode;
  /** Delete moves the file to the Trash (FileBrowser): no confirm, the toast offers Undo. */
  toTrash?: boolean;
}) {
  const [previewing, setPreviewing] = useState(false);
  // What was last saved in this drawer; `file` is a snapshot from opening it.
  const [savedDescription, setSavedDescription] = useState<{ fileId: string; text: string } | null>(null);
  const previewFile =
    file && savedDescription?.fileId === file.id ? { ...file, description: savedDescription.text || null } : file;
  const [versionsState, setVersionsState] = useState<{ fileId: string; rows: VersionRow[] } | null>(null);
  const [isPending, startTransition] = useTransition();
  const [revertingId, setRevertingId] = useState<string | null>(null);
  const { status: uploadStatus, upload, cancel: cancelUpload, uploading: isUploading } = useUpload();
  const formRef = useRef<HTMLFormElement>(null);

  const fileId = file?.id ?? null;
  // Keyed by fileId so switching files never flashes the previous file's
  // version list — a mismatch just reads as "still loading".
  const versions = fileId && versionsState?.fileId === fileId ? versionsState.rows : null;

  useEffect(() => {
    if (!open || !fileId) return;
    listFileVersions(fileId)
      .then((rows) => setVersionsState({ fileId, rows }))
      .catch(() => toast.error("Failed to load version history"));
  }, [open, fileId]);

  function handleUploadVersion(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!file) return;
    const formData = new FormData(e.currentTarget);
    const uploaded = formData.get("file");
    if (!(uploaded instanceof File) || uploaded.size === 0) {
      toast.error("Choose a file to upload");
      return;
    }
    if (uploaded.size > MAX_FILE_BYTES) {
      toast.error(fileTooLargeMessage(uploaded.name));
      return;
    }
    const fileId = file.id;
    void upload("fileVersion", fileId, formData).then(async (result) => {
      if (!result.ok) {
        toast.error(result.error);
        return;
      }
      formRef.current?.reset();
      onChanged();
      toast.success("New version uploaded");
      try {
        setVersionsState({ fileId, rows: await listFileVersions(fileId) });
      } catch {
        toast.error("Failed to load version history");
      }
    });
  }

  function handleRevert(versionId: string) {
    if (!file) return;
    setRevertingId(versionId);
    startTransition(async () => {
      try {
        const result = await revertFileVersion(file.id, versionId);
        if (!result.ok) {
          toast.error(result.error);
          return;
        }
        const refreshed = await listFileVersions(file.id);
        setVersionsState({ fileId: file.id, rows: refreshed });
        onChanged();
        toast.success("Reverted — added as the newest version");
      } catch (error) {
        toast.error(unexpectedErrorMessage(error, "Revert failed. Please try again."));
      } finally {
        setRevertingId(null);
      }
    });
  }

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent className="sm:max-w-md">
        <SheetHeader className="pb-0">
          <SheetTitle className="truncate pr-6">{file?.fileName ?? "File"}</SheetTitle>
          {file && (
            <p className="text-xs text-muted-foreground">
              {formatBytes(file.sizeBytes)} · {file.uploadedBy.name} · {new Date(file.createdAt).toLocaleString()}
            </p>
          )}
        </SheetHeader>

        {file && (
          <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-4 pb-4">
            <div className="flex flex-wrap items-center gap-2">
              {canPreview(file.mimeType) && (
                <Button variant="outline" size="sm" onClick={() => setPreviewing(true)}>
                  <Eye className="size-3.5" /> Preview
                </Button>
              )}
              <Button variant="outline" size="sm" nativeButton={false} render={<a href={`/api/files/${file.id}`} />}>
                <Download className="size-3.5" /> Download
              </Button>
              {signAction}
              {extraActions}
              {canEdit && (
                <Button
                  variant="destructive"
                  size="sm"
                  loading={isDeleting}
                  onClick={() => {
                    if (toTrash || confirm(`Delete "${file.fileName}"? This can't be undone.`)) onDelete();
                  }}
                >
                  <Trash2 className="size-3.5" /> Delete
                </Button>
              )}
            </div>

            <FileDescription
              key={file.id}
              fileId={file.id}
              initial={file.description ?? ""}
              canEdit={canEdit}
              onSaved={(text) => {
                setSavedDescription({ fileId: file.id, text });
                onChanged();
              }}
            />

            {file.isSigned && (
              <p className="rounded-lg bg-muted px-3 py-2 text-xs text-muted-foreground">
                This file has been signed, so its content is locked — no new versions can be added.
              </p>
            )}

            {canEdit && !file.isSigned && (
              <form ref={formRef} onSubmit={handleUploadVersion} className="flex items-center gap-2">
                <input
                  type="file"
                  name="file"
                  required
                  className="h-8 flex-1 rounded-lg border border-input bg-transparent text-sm file:mr-2 file:h-8 file:border-0 file:bg-transparent file:text-sm file:font-medium file:text-foreground"
                />
                <Button type="submit" size="sm" loading={isUploading}>
                  <Upload className="size-3.5" /> New version
                </Button>
              </form>
            )}
            <UploadProgress status={uploadStatus} onCancel={cancelUpload} />

            <div className="space-y-1.5">
              <p className="text-xs font-medium text-muted-foreground">Version history</p>
              {versions === null && <p className="text-sm text-muted-foreground">Loading...</p>}
              {versions?.length === 0 && <p className="text-sm text-muted-foreground">No versions found.</p>}
              {versions?.map((v, i) => (
                <div key={v.id} className="flex items-center justify-between gap-2 rounded-lg border p-2 text-sm">
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <span className="font-medium">v{v.version}</span>
                      {i === 0 && (
                        <Badge variant="outline" className="text-[0.65rem]">
                          Current
                        </Badge>
                      )}
                    </div>
                    <p className="truncate text-xs text-muted-foreground">
                      {v.uploadedBy.name} · {new Date(v.createdAt).toLocaleString()} · {formatBytes(v.sizeBytes)}
                    </p>
                  </div>
                  <div className="flex shrink-0 items-center gap-1">
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      nativeButton={false}
                      render={<a href={`/api/files/${file.id}/versions/${v.id}`} />}
                      title="Download this version"
                    >
                      <Download className="size-3.5" />
                    </Button>
                    {canEdit && !file.isSigned && i !== 0 && (
                      <Button
                        variant="ghost"
                        size="icon-sm"
                        title="Revert to this version"
                        loading={isPending && revertingId === v.id}
                        onClick={() => handleRevert(v.id)}
                      >
                        <RotateCcw className="size-3.5" />
                      </Button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}
      </SheetContent>
      <FilePreviewDialog file={previewFile} open={previewing && !!file} onOpenChange={setPreviewing} />
    </Sheet>
  );
}

// Keyed by file id by the drawer, so switching files resets the draft.
// `saved` tracks what's stored locally because the drawer's `file` is a
// snapshot taken when it opened and won't pick up the new text by itself.
function FileDescription({
  fileId,
  initial,
  canEdit,
  onSaved,
}: {
  fileId: string;
  initial: string;
  canEdit: boolean;
  onSaved: (text: string) => void;
}) {
  const [saved, setSaved] = useState(initial);
  const [draft, setDraft] = useState(initial);
  const [editing, setEditing] = useState(false);
  const [isSaving, startSaving] = useTransition();
  const tooLong = draft.length > MAX_FILE_DESCRIPTION;

  function save() {
    startSaving(async () => {
      try {
        const result = await updateFileDescription(fileId, draft);
        if (!result.ok) {
          toast.error(result.error);
          return;
        }
        const clean = draft.trim();
        setSaved(clean);
        setDraft(clean);
        setEditing(false);
        onSaved(clean);
        toast.success(clean ? "Description saved" : "Description removed");
      } catch (error) {
        toast.error(unexpectedErrorMessage(error, "Couldn't save the description. Please try again."));
      }
    });
  }

  if (editing) {
    return (
      <div className="space-y-1.5">
        <p className="text-xs font-medium text-muted-foreground">Description</p>
        <Textarea
          autoFocus
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && (e.metaKey || e.ctrlKey) && !tooLong) save();
          }}
          placeholder="What is this file? Notes, context, anything worth knowing…"
          aria-invalid={tooLong || undefined}
          className="max-h-96 min-h-28"
        />
        <div className="flex items-center justify-between gap-2">
          <span className={tooLong ? "text-xs text-destructive" : "text-xs text-muted-foreground"}>
            {draft.length.toLocaleString()} / {MAX_FILE_DESCRIPTION.toLocaleString()}
          </span>
          <div className="flex gap-2">
            <Button
              variant="ghost"
              size="sm"
              disabled={isSaving}
              onClick={() => {
                setDraft(saved);
                setEditing(false);
              }}
            >
              Cancel
            </Button>
            <Button size="sm" loading={isSaving} disabled={tooLong || draft.trim() === saved} onClick={save}>
              Save
            </Button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between gap-2">
        <p className="text-xs font-medium text-muted-foreground">Description</p>
        {canEdit && (
          <Button variant="ghost" size="sm" className="h-6 px-2 text-xs" onClick={() => setEditing(true)}>
            <Pencil className="size-3" /> {saved ? "Edit" : "Add"}
          </Button>
        )}
      </div>
      {saved ? (
        <p className="text-sm break-words whitespace-pre-wrap">{saved}</p>
      ) : (
        <p className="text-sm text-muted-foreground">No description.</p>
      )}
    </div>
  );
}
