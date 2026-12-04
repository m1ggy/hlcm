"use client";

import { useState } from "react";
import { Download, ExternalLink } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { cn } from "@/lib/utils";

// Files the browser can show in place (/api/files/<id>?inline=1 serves only
// these inline; see INLINE_TYPES there).
const PREVIEW_TYPES = new Set(["application/pdf", "image/png", "image/jpeg", "image/gif", "image/webp"]);

export function canPreview(mimeType: string) {
  return PREVIEW_TYPES.has(mimeType);
}

/** A PDF or picture, shown large over the page, with Download and Open in new tab. */
export function FilePreviewDialog({
  file,
  open,
  onOpenChange,
}: {
  file: { id: string; fileName: string; mimeType: string; description?: string | null } | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const src = file ? `/api/files/${file.id}?inline=1` : "";
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex h-[calc(100dvh-2rem)] flex-col gap-3 sm:max-w-5xl">
        <DialogHeader className="flex-row flex-wrap items-center gap-2 pr-8">
          <DialogTitle className="min-w-0 flex-1 truncate">{file?.fileName ?? "File"}</DialogTitle>
          {file && (
            <>
              <Button variant="outline" size="sm" nativeButton={false} render={<a href={src} target="_blank" rel="noopener" />}>
                <ExternalLink className="size-3.5" /> Open in new tab
              </Button>
              <Button variant="outline" size="sm" nativeButton={false} render={<a href={`/api/files/${file.id}`} />}>
                <Download className="size-3.5" /> Download
              </Button>
            </>
          )}
        </DialogHeader>
        {file?.description && <PreviewDescription key={file.id} text={file.description} />}
        {file && open && (
          <div className="min-h-0 flex-1 overflow-hidden rounded-lg border bg-muted">
            {file.mimeType === "application/pdf" ? (
              <iframe src={src} title={file.fileName} className="size-full" />
            ) : (
              // eslint-disable-next-line @next/next/no-img-element -- an authenticated file route, not a static asset
              <img src={src} alt={file.fileName} className="size-full object-contain" />
            )}
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

// Two lines by default so the file keeps the room; "Show more" opens it up
// to a scrollable box.
function PreviewDescription({ text }: { text: string }) {
  const [expanded, setExpanded] = useState(false);
  const long = text.length > 160 || text.split("\n").length > 2;
  return (
    <div className="shrink-0 text-sm">
      <p className={cn("break-words whitespace-pre-wrap text-muted-foreground", expanded ? "max-h-48 overflow-y-auto" : "line-clamp-2")}>{text}</p>
      {long && (
        <button type="button" className="text-xs font-medium text-muted-foreground hover:text-foreground" onClick={() => setExpanded((x) => !x)}>
          {expanded ? "Show less" : "Show more"}
        </button>
      )}
    </div>
  );
}
