"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { Search } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";

export type WorkspaceListItem = { id: string; slug: string; name: string; status: string; assignedCount: number };

// Shows a filter box once the list is long enough to need one.
const FILTER_FROM = 8;

/**
 * The Client workspaces page's left column. It scrolls on its own and stays in
 * view, so a long list of workspaces doesn't stretch the cards beside it.
 */
export function WorkspaceListNav({ workspaces, selectedId }: { workspaces: WorkspaceListItem[]; selectedId: string }) {
  const [q, setQ] = useState("");
  const listRef = useRef<HTMLElement>(null);
  const selectedRef = useRef<HTMLAnchorElement>(null);
  const needle = q.trim().toLowerCase();
  const shown = needle ? workspaces.filter((w) => w.name.toLowerCase().includes(needle)) : workspaces;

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
              {ws.status === "SUSPENDED" && <Badge variant="outline">Suspended</Badge>}
              <span className="text-xs text-muted-foreground">{ws.assignedCount}</span>
            </span>
          </Link>
        ))}
        {shown.length === 0 && <p className="px-3 py-2 text-sm text-muted-foreground">No workspace matches “{q.trim()}”.</p>}
      </nav>
    </div>
  );
}
