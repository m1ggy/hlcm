"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { PhoneOff, Search } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";

export type WorkspaceListItem = {
  id: string;
  slug: string;
  name: string;
  status: string;
  assignedCount: number;
  /** A client workspace where none of its people has a mobile number yet. */
  noPhone: boolean;
};

// Shows a filter box once the list is long enough to need one.
const FILTER_FROM = 8;

/**
 * The Client workspaces page's left column. It scrolls on its own and stays in
 * view, so a long list of workspaces doesn't stretch the cards beside it.
 */
export function WorkspaceListNav({ workspaces, selectedId }: { workspaces: WorkspaceListItem[]; selectedId: string }) {
  const [q, setQ] = useState("");
  const [onlyNoPhone, setOnlyNoPhone] = useState(false);
  const noPhoneCount = workspaces.filter((w) => w.noPhone).length;
  const listRef = useRef<HTMLElement>(null);
  const selectedRef = useRef<HTMLAnchorElement>(null);
  const needle = q.trim().toLowerCase();
  const shown = workspaces.filter((w) => (!needle || w.name.toLowerCase().includes(needle)) && (!onlyNoPhone || w.noPhone));

  // Keep the open workspace visible in the list after navigating, scrolling
  // only the list (scrollIntoView would move the whole page too).
  useEffect(() => {
    const list = listRef.current;
    const item = selectedRef.current;
    if (!list || !item) return;
    const top = item.offsetTop - list.offsetTop;
    if (top < list.scrollTop || top + item.offsetHeight > list.scrollTop + list.clientHeight) {
      list.scrollTop = top - (list.clientHeight - item.offsetHeight) / 2;
    }
  }, [selectedId]);

  return (
    <div className="flex flex-col gap-2 md:sticky md:top-4 md:max-h-[calc(100svh-10rem)]">
      {workspaces.length >= FILTER_FROM && (
        <div className="relative shrink-0">
          <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
          <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder={`Find among ${workspaces.length} workspaces`} aria-label="Find a workspace" className="pl-8" />
        </div>
      )}
      {noPhoneCount > 0 && (
        <button
          type="button"
          aria-pressed={onlyNoPhone}
          onClick={() => setOnlyNoPhone((v) => !v)}
          className={`flex shrink-0 items-center gap-1.5 rounded-md border px-2.5 py-1.5 text-left text-xs font-medium ${
            onlyNoPhone
              ? "border-amber-400 bg-amber-100 text-amber-900 dark:border-amber-700 dark:bg-amber-950 dark:text-amber-100"
              : "border-amber-300 bg-amber-50 text-amber-900 hover:bg-amber-100 dark:border-amber-800 dark:bg-amber-950/60 dark:text-amber-100"
          }`}
        >
          <PhoneOff className="size-3.5 shrink-0" aria-hidden />
          {onlyNoPhone ? `Showing ${noPhoneCount} without phone numbers · show all` : `${noPhoneCount} without phone numbers · show ${noPhoneCount === 1 ? "it" : "them"}`}
        </button>
      )}
      <nav ref={listRef} aria-label="Client workspaces" className="max-h-72 space-y-1 overflow-y-auto overscroll-contain md:max-h-none md:min-h-0 md:flex-1">
        {shown.map((ws) => (
          <Link
            key={ws.id}
            ref={ws.id === selectedId ? selectedRef : undefined}
            href={`/client-workspaces?w=${ws.slug}`}
            aria-current={ws.id === selectedId ? "page" : undefined}
            className={`flex items-center justify-between gap-2 rounded-md px-3 py-2 text-sm hover:bg-muted ${ws.id === selectedId ? "bg-muted font-medium" : ""}`}
          >
            <span className="truncate">{ws.name}</span>
            <span className="flex shrink-0 items-center gap-1.5">
              {ws.noPhone && <PhoneOff className="size-3.5 text-amber-600 dark:text-amber-400" aria-label="No phone numbers yet" />}
              {ws.status === "SUSPENDED" && <Badge variant="outline">Suspended</Badge>}
              <span className="text-xs text-muted-foreground">{ws.assignedCount}</span>
            </span>
          </Link>
        ))}
        {shown.length === 0 && (
          <p className="px-3 py-2 text-sm text-muted-foreground">{needle ? `No workspace matches “${q.trim()}”.` : "None left without phone numbers."}</p>
        )}
      </nav>
    </div>
  );
}
