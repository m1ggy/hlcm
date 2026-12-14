"use server";

import { revalidatePath } from "next/cache";
import { runAsTenant } from "@/lib/db";
import { requireSession } from "@/lib/rbac";
import { toActionResult } from "@/lib/action-result";
import { notify } from "@/lib/notifications";
import * as checklists from "@/lib/service-checklists";
import type { TemplateFolderInput, TemplateItemInput } from "@/lib/service-checklists";
import { checklistAccess, listAssignableStaff, setWorkspaceClient, workspaceTeam } from "@/lib/workspace-assignments";

// Service checklists (docs/service-checklists-plan.md): the templates on
// Admin → Service checklists, and "Add checklist" on Client workspaces.

async function templateActor() {
  const session = await requireSession();
  return { userId: session.user.id, role: session.user.role };
}

async function assignmentActor() {
  const session = await requireSession();
  return { userId: session.user.id, orgId: session.user.organizationId, role: session.user.role, name: session.user.name };
}

function refreshTemplates() {
  revalidatePath("/admin/service-checklists", "layout");
}

export async function createChecklistTemplateAction(input: { name: string; description?: string | null; outline?: string; items?: TemplateItemInput[]; folders?: TemplateFolderInput[] }) {
  return toActionResult(async () => {
    const t = await checklists.createChecklistTemplate(await templateActor(), input);
    refreshTemplates();
    return { id: t.id };
  });
}

export async function updateChecklistTemplateAction(
  id: string,
  input: { name?: string; description?: string | null; outline?: string; items?: TemplateItemInput[]; folders?: TemplateFolderInput[]; active?: boolean }
) {
  return toActionResult(async () => {
    await checklists.updateChecklistTemplate(await templateActor(), id, input);
    refreshTemplates();
  });
}

export async function deleteChecklistTemplateAction(id: string) {
  return toActionResult(async () => {
    await checklists.deleteChecklistTemplate(await templateActor(), id);
    refreshTemplates();
  });
}

export async function addStarterChecklistsAction() {
  return toActionResult(async () => {
    const added = await checklists.addStarterChecklists(await templateActor());
    refreshTemplates();
    return added;
  });
}

/**
 * What the "Add checklist" dialog needs for one workspace: templates with
 * items, the people assigned there, and the rest of our people, who can be
 * added to the workspace from the dialog (as staff).
 */
export async function addChecklistOptionsAction(orgId: string) {
  return toActionResult(async () => {
    const actor = await assignmentActor();
    const { myLinkedUserId } = await checklistAccess(actor, orgId);
    const [templates, team, staff] = await Promise.all([checklists.listChecklistTemplates(), workspaceTeam(orgId), listAssignableStaff(actor)]);
    const onTeam = new Set(team.map((p) => p.homeUserId));
    return {
      assignedHere: Boolean(myLinkedUserId),
      me: actor.userId,
      templates: templates.map((t) => ({ id: t.id, name: t.name, description: t.description, items: t.items, folders: t.folders })),
      team: team.map((p) => ({ id: p.homeUserId, name: p.name })),
      others: staff.filter((u) => !onTeam.has(u.id)).map((u) => ({ id: u.id, name: u.name })),
    };
  });
}

/** Removes a checklist from a client workspace while nobody has started on it. */
export async function removeChecklistAction(orgId: string, projectId: string) {
  return toActionResult(async () => {
    const r = await checklists.removeWorkspaceChecklist(await assignmentActor(), orgId, projectId);
    revalidatePath("/client-workspaces", "layout");
    return r;
  });
}

export async function addChecklistAction(input: checklists.AddChecklistInput) {
  return toActionResult(async () => {
    const actor = await assignmentActor();
    const r = await checklists.addChecklistToWorkspace(actor, input);
    // Assignment notices belong to the client workspace's accounts.
    await runAsTenant(r.org, async () => {
      for (const n of r.notifications) await notify(n, r.creatorId);
    });
    revalidatePath("/client-workspaces", "layout");
    return { projectId: r.project.id, slug: r.org.slug, items: r.itemCount, folders: r.folderCount };
  });
}

/** Link a client workspace to our Client record (Phase 2b), or unlink with null. */
export async function setWorkspaceClientAction(orgId: string, clientId: string | null) {
  return toActionResult(async () => {
    await setWorkspaceClient(await assignmentActor(), orgId, clientId);
    revalidatePath("/client-workspaces", "layout");
    if (clientId) revalidatePath(`/clients/${clientId}`);
  });
}
