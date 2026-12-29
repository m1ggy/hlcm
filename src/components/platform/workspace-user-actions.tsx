"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { KeyRound, MoreHorizontal, Power, ShieldOff, UserCog } from "lucide-react";
import {
  resetWorkspaceUserMfaFromPlatform,
  sendWorkspaceUserPasswordLinkFromPlatform,
  updateWorkspaceUserFromPlatform,
} from "@/lib/actions/platform";
import { CONSOLE_ROLES, type ConsoleRole } from "@/lib/platform-roles";
import { unexpectedErrorMessage } from "@/lib/action-result";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";

const ROLE_LABELS: Record<ConsoleRole, string> = { OWNER: "Owner", ADMIN: "Admin", ACCOUNTANT: "Accountant", MANAGER: "Manager", STAFF: "Staff" };

type User = { id: string; name: string; email: string | null; role: string; active: boolean; mfaEnabled: boolean };

/** One person's actions on the console's workspace page: role, on/off, password link, two-factor. */
export function WorkspaceUserActions({ orgId, user }: { orgId: string; user: User }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [roleOpen, setRoleOpen] = useState(false);
  const [role, setRole] = useState<ConsoleRole>("STAFF");
  const roleChangeable = (CONSOLE_ROLES as readonly string[]).includes(user.role);

  function run<T>(action: () => Promise<{ ok: true; data: T } | { ok: false; error: string }>, onOk: (data: T) => void) {
    start(async () => {
      try {
        const result = await action();
        if (!result.ok) return void toast.error(result.error);
        onOk(result.data);
        router.refresh();
      } catch (error) {
        toast.error(unexpectedErrorMessage(error, "Something went wrong. Please try again."));
      }
    });
  }

  function toggleActive() {
    if (user.active && !confirm(`Deactivate ${user.name}? They can't sign in until they're reactivated.`)) return;
    run(
      () => updateWorkspaceUserFromPlatform(orgId, user.id, { active: !user.active }),
      () => toast.success(`${user.name} ${user.active ? "deactivated" : "reactivated"}`)
    );
  }

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger render={<Button variant="ghost" size="icon-sm" aria-label={`Manage ${user.name}`} disabled={pending} />}>
          <MoreHorizontal className="size-4" />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem
            disabled={!roleChangeable}
            onClick={() => {
              setRole(user.role as ConsoleRole);
              setRoleOpen(true);
            }}
          >
            <UserCog className="size-3.5" /> {roleChangeable ? "Change role" : "Change role (in the workspace)"}
          </DropdownMenuItem>
          <DropdownMenuItem
            disabled={!user.active || !user.email}
            onClick={() =>
              run(
                () => sendWorkspaceUserPasswordLinkFromPlatform(orgId, user.id),
                (kind) => toast.success(kind === "invite" ? `Invite re-sent to ${user.email}` : `Password reset sent to ${user.email}`)
              )
            }
          >
            <KeyRound className="size-3.5" /> Send password link
          </DropdownMenuItem>
          <DropdownMenuItem
            disabled={!user.mfaEnabled}
            onClick={() =>
              confirm(`Turn off two-factor sign-in for ${user.name}? They'll sign in with just their password until they set it up again.`) &&
              run(() => resetWorkspaceUserMfaFromPlatform(orgId, user.id), () => toast.success(`Two-factor sign-in turned off for ${user.name}`))
            }
          >
            <ShieldOff className="size-3.5" /> Turn off two-factor
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem variant={user.active ? "destructive" : "default"} onClick={toggleActive}>
            <Power className="size-3.5" /> {user.active ? "Deactivate" : "Reactivate"}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>

      <Dialog open={roleOpen} onOpenChange={setRoleOpen}>
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>Change {user.name}&apos;s role</DialogTitle>
            <DialogDescription>{user.email}</DialogDescription>
          </DialogHeader>
          <div className="space-y-1">
            <Label>Role</Label>
            <Select value={role} onValueChange={(v) => setRole(v as ConsoleRole)}>
              <SelectTrigger className="w-full">
                <SelectValue>{(v: ConsoleRole) => ROLE_LABELS[v]}</SelectValue>
              </SelectTrigger>
              <SelectContent>
                {CONSOLE_ROLES.map((r) => (
                  <SelectItem key={r} value={r}>
                    {ROLE_LABELS[r]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <Button
            className="w-full"
            loading={pending}
            disabled={role === user.role}
            onClick={() =>
              run(
                () => updateWorkspaceUserFromPlatform(orgId, user.id, { role }),
                () => {
                  toast.success(`${user.name}'s role is now ${ROLE_LABELS[role]}`);
                  setRoleOpen(false);
                }
              )
            }
          >
            Save
          </Button>
        </DialogContent>
      </Dialog>
    </>
  );
}
