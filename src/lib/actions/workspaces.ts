"use server";

import { redirect, RedirectType } from "next/navigation";
import { revalidatePath } from "next/cache";
import { AuthError, CredentialsSignin } from "next-auth";
import { auth, signIn } from "@/auth";
import { getHostOrg } from "@/lib/tenant";
import { homePathFor } from "@/lib/workspace-kind";
import { requireSession } from "@/lib/rbac";
import { toActionResult } from "@/lib/action-result";
import { inspectSwitchToken, safeSwitchPath, startWorkspaceSwitch, switchBackPath } from "@/lib/workspace-switch";
import { orgAppUrl } from "@/lib/tenant-host";
import { forgetLinkedHome, rememberLinkedHome } from "@/lib/linked-home";
import {
  assignToWorkspace,
  endAssignment,
  saveClientTextSignup,
  type AssignableRole,
  type AssignmentActor,
  type ClientTextInput,
} from "@/lib/workspace-assignments";

// Switching workspaces and assigning a managing company's people to client
// workspaces (docs/workspace-tasks-plan.md, Phase 1). The rules live in
// src/lib/workspace-switch.ts and src/lib/workspace-assignments.ts.

async function actor(): Promise<AssignmentActor> {
  const session = await requireSession();
  return { userId: session.user.id, orgId: session.user.organizationId, role: session.user.role, name: session.user.name };
}

/** The switcher: a one-time link into `slug` for the browser to open. */
export async function switchWorkspace(slug: string, next?: string) {
  return toActionResult(async () => {
    const session = await requireSession();
    return { url: await startWorkspaceSwitch({ id: session.user.id, organizationId: session.user.organizationId }, slug, next) };
  });
}

/** /switch/enter: trades the one-time link for a session in this workspace. */
export async function enterSwitchedWorkspace(formData: FormData) {
  const token = String(formData.get("token") ?? "");
  const org = await getHostOrg();
  const next = safeSwitchPath(String(formData.get("next") ?? "")) ?? homePathFor(org?.kind);
  // Read before the token is used up below.
  const { usable, homeSlug } = await inspectSwitchToken(token);
  if (usable) {
    try {
      await signIn("credentials", { switchToken: token, redirect: false });
      // A linked account has no password here: remember its home workspace so
      // signing in again after a timeout goes through there (src/lib/linked-home.ts).
      if (homeSlug) await rememberLinkedHome(homeSlug);
      else await forgetLinkedHome();
      // Replace, not the Server Action default of push: the one-time link
      // must not stay in the history for Back to land on.
      redirect(next, RedirectType.replace);
    } catch (error) {
      if (!(error instanceof AuthError)) throw error;
      // The one refusal worth a screen of its own; anything else (the link
      // used up by a second submit a moment earlier) is a stale link below.
      if (error instanceof CredentialsSignin && error.code === "mobile_blocked") redirect("/switch/enter?error=mobile", RedirectType.replace);
    }
  }
  // A stale link — Back to this page, a second click, an old tab. No dead
  // end: someone already signed in here goes on in; a linked account goes
  // home for a fresh link (which brings them straight back, /switch/to);
  // anyone else signs in here.
  const session = await auth();
  if (org && session?.user?.orgSlug === org.slug) redirect(next, RedirectType.replace);
  if (org && homeSlug && homeSlug !== org.slug) redirect(`${orgAppUrl(homeSlug)}${switchBackPath(org.slug, next)}`, RedirectType.replace);
  redirect("/login", RedirectType.replace);
}

export async function assignStaff(input: { orgId: string; homeUserId: string; role: AssignableRole; canAssign: boolean }) {
  return toActionResult(async () => {
    await assignToWorkspace(await actor(), input);
    revalidatePath("/client-workspaces");
  });
}

/** A client person's mobile number and evening-text sign-up, from Client workspaces. */
export async function saveClientText(input: ClientTextInput) {
  return toActionResult(async () => {
    await saveClientTextSignup(await actor(), input);
    revalidatePath("/client-workspaces");
  });
}

export async function removeAssignment(assignmentId: string) {
  return toActionResult(async () => {
    await endAssignment(await actor(), assignmentId);
    revalidatePath("/client-workspaces");
  });
}
