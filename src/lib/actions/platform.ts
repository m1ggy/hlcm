"use server";

import { revalidatePath } from "next/cache";
import { ForbiddenError, requireSession } from "@/lib/rbac";
import { db } from "@/lib/db";
import { UserFacingError } from "@/lib/user-facing-error";
import { recordAudit } from "@/lib/audit";
import { toActionResult, type ActionResult } from "@/lib/action-result";
import { isPlatformAdmin, orgAppUrl } from "@/lib/tenant-host";
import {
  createOrganization,
  getOrganizationDetail,
  getTenantOrganization,
  inviteOwner,
  listOrganizations,
  listStaffOf,
  resendOwnerInvites,
  resetWorkspaceUserMfa,
  sendWorkspaceUserPasswordLink,
  setOrganizationStatus,
  updateWorkspaceDetails,
  updateWorkspaceUser,
  type WorkspaceDetailsInput,
  type CreateOrganizationInput,
  type OwnerPasswordMode,
  type PlatformOrganization,
  type PlatformOrganizationDetail,
} from "@/lib/platform";
import { startSupportSession } from "@/lib/support-access";
import type { ConsoleRole } from "@/lib/platform-roles";
import { setWorkspaceSetup } from "@/lib/workspace-assignments";

// The platform console (admin.<ROOT_DOMAIN>): only DEVELOPER users (superadmins) of
// the platform organization. Audit rows land in the platform org's own log.

// Platform admins can create and suspend every workspace, so two-factor
// authentication is required, not optional (set up at /platform/account).
async function requirePlatformAdmin() {
  const session = await requireSession();
  if (!isPlatformAdmin(session.user)) throw new ForbiddenError();
  const me = await db.user.findUnique({ where: { id: session.user.id }, select: { mfaEnabled: true } });
  if (!me?.mfaEnabled) throw new ForbiddenError("Turn on two-factor authentication (Account) before using the platform console");
  return session;
}

/** Whether the signed-in platform admin has two-factor authentication on. */
export async function platformAdminHasMfa(): Promise<boolean> {
  const session = await requireSession();
  const me = await db.user.findUnique({ where: { id: session.user.id }, select: { mfaEnabled: true } });
  return Boolean(me?.mfaEnabled);
}

export async function listOrganizationsForPlatform(): Promise<(PlatformOrganization & { url: string })[]> {
  await requirePlatformAdmin();
  return (await listOrganizations()).map((org) => ({ ...org, url: orgAppUrl(org.slug) }));
}

/** One workspace's details page on the console. */
export async function getOrganizationDetailForPlatform(orgId: string): Promise<(PlatformOrganizationDetail & { url: string }) | null> {
  await requirePlatformAdmin();
  const org = await getOrganizationDetail(orgId).catch((error) => {
    if (error instanceof UserFacingError) return null;
    throw error;
  });
  return org && { ...org, url: orgAppUrl(org.slug) };
}

export async function createOrganizationFromPlatform(
  input: CreateOrganizationInput
): Promise<ActionResult<{ slug: string; url: string; inviteSent: boolean; ownerPassword?: string; assigned: number; assignErrors: string[] }>> {
  return toActionResult(async () => {
    const session = await requirePlatformAdmin();
    const { org, inviteSent, assignErrors, ownerPassword } = await createOrganization(input, { id: session.user.id, name: session.user.name ?? session.user.email });
    // Never the password itself — only that one was made up.
    await recordAudit({
      entityType: "Organization",
      entityId: org.id,
      action: "create",
      actorId: session.user.id,
      newValue: `${org.slug}:${org.name}${ownerPassword ? " (owner password made up)" : ""}`,
    });
    revalidatePath("/platform");
    return {
      slug: org.slug,
      url: orgAppUrl(org.slug),
      inviteSent,
      ...(ownerPassword && { ownerPassword }),
      assigned: (input.assign?.length ?? 0) - assignErrors.length,
      assignErrors,
    };
  });
}

/** The create wizard's "Assign staff" step: who works at the managing company. */
export async function listStaffForPlatform(managingOrgId: string): Promise<ActionResult<{ id: string; name: string; email: string | null; role: string }[]>> {
  return toActionResult(async () => {
    await requirePlatformAdmin();
    return listStaffOf(managingOrgId);
  });
}

/** A workspace's type (full CRM / tasks only), managing company, and (tasks only) clients and caregivers. */
export async function setWorkspaceSetupFromPlatform(
  orgId: string,
  input: { kind: "FULL" | "TASKS"; managedByOrgId: string | null; careEnabled?: boolean; activityMonitoringAddon?: boolean }
): Promise<ActionResult<void>> {
  return toActionResult(async () => {
    const session = await requirePlatformAdmin();
    const org = await getTenantOrganization(orgId);
    await setWorkspaceSetup(org.id, input);
    await recordAudit({ entityType: "Organization", entityId: org.id, action: "workspace_setup", actorId: session.user.id, newValue: input });
    revalidatePath("/platform");
  });
}

export async function setOrganizationStatusFromPlatform(orgId: string, status: "ACTIVE" | "SUSPENDED"): Promise<ActionResult<void>> {
  return toActionResult(async () => {
    const session = await requirePlatformAdmin();
    await setOrganizationStatus(orgId, status);
    await recordAudit({ entityType: "Organization", entityId: orgId, action: status === "SUSPENDED" ? "suspend" : "reactivate", actorId: session.user.id });
    revalidatePath("/platform");
  });
}

export async function resendOwnerInvitesFromPlatform(orgId: string): Promise<ActionResult<number>> {
  return toActionResult(async () => {
    const session = await requirePlatformAdmin();
    const count = await resendOwnerInvites(orgId, session.user.name ?? undefined);
    await recordAudit({ entityType: "Organization", entityId: orgId, action: "resend_owner_invites", actorId: session.user.id, newValue: String(count) });
    return count;
  });
}

export async function inviteOwnerFromPlatform(
  orgId: string,
  input: { name: string; email: string; promoteExisting?: boolean; password?: OwnerPasswordMode }
): Promise<ActionResult<{ inviteSent: boolean; ownerPassword?: string; url: string }>> {
  return toActionResult(async () => {
    const session = await requirePlatformAdmin();
    const result = await inviteOwner(orgId, input, session.user.name ?? undefined);
    const email = input.email.trim().toLowerCase();
    await recordAudit({
      entityType: "Organization",
      entityId: orgId,
      action: result.ownerPassword ? "add_owner_with_password" : "invite_owner",
      actorId: session.user.id,
      newValue: email,
    });
    revalidatePath("/platform");
    const org = await getTenantOrganization(orgId);
    return { inviteSent: result.inviteSent, url: orgAppUrl(org.slug), ...(result.ownerPassword && { ownerPassword: result.ownerPassword }) };
  });
}

/**
 * A one-time link that opens the workspace as the signed-in platform admin's
 * hidden account in it (src/lib/support-access.ts). No owner grant needed;
 * the entry is logged here and in the workspace's own audit log.
 */
export async function openSupportSessionFromPlatform(orgId: string): Promise<ActionResult<string>> {
  return toActionResult(async () => {
    const session = await requirePlatformAdmin();
    const org = await getTenantOrganization(orgId);
    if (org.status !== "ACTIVE") throw new UserFacingError(`${org.name} is suspended — reactivate it to open it`);
    const url = await startSupportSession(org, {
      id: session.user.id,
      name: session.user.name ?? session.user.email ?? "Platform admin",
      email: session.user.email ?? session.user.id,
    });
    await recordAudit({ entityType: "Organization", entityId: orgId, action: "support_session_started", actorId: session.user.id, newValue: org.slug });
    return url;
  });
}

/** Renames a workspace and sets its timezone and reply-to email (its address stays). */
export async function updateWorkspaceDetailsFromPlatform(orgId: string, input: WorkspaceDetailsInput): Promise<ActionResult<void>> {
  return toActionResult(async () => {
    const session = await requirePlatformAdmin();
    const org = await getTenantOrganization(orgId);
    const changes = await updateWorkspaceDetails(org.id, input);
    if (changes.length) {
      await recordAudit({ entityType: "Organization", entityId: org.id, action: "edit_details", actorId: session.user.id, newValue: changes.join("; ") });
    }
    revalidatePath("/platform");
  });
}

/** Someone in a workspace: change their role, or deactivate / reactivate them. */
export async function updateWorkspaceUserFromPlatform(orgId: string, userId: string, input: { role?: ConsoleRole; active?: boolean }): Promise<ActionResult<void>> {
  return toActionResult(async () => {
    const session = await requirePlatformAdmin();
    const { user, changes } = await updateWorkspaceUser(orgId, userId, input);
    if (changes.length) {
      await recordAudit({ entityType: "Organization", entityId: orgId, action: "edit_user", actorId: session.user.id, newValue: `${user.email ?? user.name}: ${changes.join(", ")}` });
    }
    revalidatePath("/platform");
  });
}

export async function sendWorkspaceUserPasswordLinkFromPlatform(orgId: string, userId: string): Promise<ActionResult<"invite" | "reset">> {
  return toActionResult(async () => {
    const session = await requirePlatformAdmin();
    const { user, kind } = await sendWorkspaceUserPasswordLink(orgId, userId, session.user.name ?? undefined);
    await recordAudit({ entityType: "Organization", entityId: orgId, action: kind === "invite" ? "resend_invite" : "send_password_reset", actorId: session.user.id, newValue: user.email ?? user.name });
    return kind;
  });
}

export async function resetWorkspaceUserMfaFromPlatform(orgId: string, userId: string): Promise<ActionResult<void>> {
  return toActionResult(async () => {
    const session = await requirePlatformAdmin();
    const { user } = await resetWorkspaceUserMfa(orgId, userId);
    await recordAudit({ entityType: "Organization", entityId: orgId, action: "turn_off_two_factor", actorId: session.user.id, newValue: user.email ?? user.name });
    revalidatePath("/platform");
  });
}
