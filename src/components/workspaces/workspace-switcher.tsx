"use client";

import { useState, useTransition } from "react";
import Link from "next/link";
import { toast } from "sonner";
import { Check, ChevronsUpDown, Home } from "lucide-react";
import { switchWorkspace } from "@/lib/actions/workspaces";
import type { SwitchTarget } from "@/lib/workspace-switch";
import { Button } from "@/components/ui/button";
import { BrandLogo } from "@/components/brand-logo";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Command, CommandDialog, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from "@/components/ui/command";

// Sidebar header for someone assigned to other workspaces
// (src/lib/workspace-switch.ts): the current workspace's name opens a list
// of the others; picking one opens it signed in there. A short list is a
// dropdown; past SEARCH_FROM workspaces (a manager in every client
// workspace) it's a search box, home first, then the clients A–Z.

const SEARCH_FROM = 9;

export function WorkspaceSwitcher({ currentName, targets }: { currentName: string; targets: SwitchTarget[] }) {
  const [isPending, startTransition] = useTransition();
  const [searchOpen, setSearchOpen] = useState(false);

  if (targets.length === 0) {
    return (
      <Link href="/" className="flex min-w-0 items-center gap-2">
        <BrandLogo iconOnly className="h-7 shrink-0" />
        <span className="truncate font-heading text-lg font-semibold tracking-tight">{currentName}</span>
      </Link>
    );
  }

  function open(slug: string) {
    setSearchOpen(false);
    startTransition(async () => {
      const result = await switchWorkspace(slug);
      if (!result.ok) {
        toast.error(result.error);
        return;
      }
      window.location.assign(result.data.url);
    });
  }

  const trigger = (props: Record<string, unknown> = {}) => (
    <Button variant="ghost" className="h-auto w-full justify-between gap-2 px-2 py-1.5 text-left" disabled={isPending} data-tour="workspace-switcher" {...props}>
      <BrandLogo iconOnly className="h-7 shrink-0" />
      <span className="min-w-0 flex-1">
        <span className="block truncate font-heading text-lg font-semibold tracking-tight">{currentName}</span>
        <span className="block text-xs font-normal text-muted-foreground">
          {isPending ? "Opening…" : targets.length >= SEARCH_FROM ? `Switch workspace · ${targets.length}` : "Switch workspace"}
        </span>
      </span>
      <ChevronsUpDown className="size-4 shrink-0 text-muted-foreground" />
    </Button>
  );

  if (targets.length >= SEARCH_FROM) {
    const home = targets.filter((t) => t.home);
    const clients = targets.filter((t) => !t.home);
    const item = (t: SwitchTarget) => (
      <CommandItem key={t.slug} value={`${t.name} ${t.slug}`} disabled={t.current} onSelect={() => open(t.slug)}>
        {t.home ? <Home className="size-4" /> : <span className="size-4" />}
        <span className="flex-1 truncate">{t.name}</span>
        {t.current && <Check className="size-4" />}
      </CommandItem>
    );
    return (
      <>
        {trigger({ onClick: () => setSearchOpen(true) })}
        <CommandDialog open={searchOpen} onOpenChange={setSearchOpen} title="Switch workspace" description="Find a workspace to open">
          <Command>
            <CommandInput placeholder={`Search ${targets.length} workspaces…`} />
            <CommandList className="max-h-[min(60vh,28rem)]">
              <CommandEmpty>No workspace by that name.</CommandEmpty>
              {home.length > 0 && <CommandGroup heading="Home">{home.map(item)}</CommandGroup>}
              <CommandGroup heading={`Client workspaces (${clients.length})`}>{clients.map(item)}</CommandGroup>
            </CommandList>
          </Command>
        </CommandDialog>
      </>
    );
  }

  return (
    <DropdownMenu>
      <DropdownMenuTrigger render={trigger()} />
      <DropdownMenuContent align="start" className="min-w-56">
        <DropdownMenuGroup>
          <DropdownMenuLabel>Workspaces</DropdownMenuLabel>
          {targets.map((t) => (
            <DropdownMenuItem key={t.slug} disabled={t.current} onClick={() => open(t.slug)}>
              {t.home ? <Home className="size-4" /> : <span className="size-4" />}
              <span className="flex-1 truncate">{t.name}</span>
              {t.current && <Check className="size-4" />}
            </DropdownMenuItem>
          ))}
        </DropdownMenuGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
