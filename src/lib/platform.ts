import { randomBytes } from "crypto";
import bcrypt from "bcryptjs";
import { systemPrisma as prisma } from "@/lib/prisma";
import { runAsTenant, tenantDb } from "@/lib/db";
import { forgetOrg } from "@/lib/tenant";
import { isValidOrgSlug, PLATFORM_SLUG } from "@/lib/tenant-host";
import { seedOrganization } from "@/lib/org-seed";
import { sendInviteEmail, sendPasswordResetEmail } from "@/lib/auth-emails";
import { UserFacingError } from "@/lib/user-facing-error";
import { assignToWorkspace, endAssignmentsForHomeUser, setWorkspaceSetup, type AssignableRole } from "@/lib/workspace-assignments";
import { createStarterProject } from "@/lib/work-starter";
import { generatePassword } from "@/lib/generated-password";
import { CONSOLE_ROLES, type ConsoleRole } from "@/lib/platform-roles";

/**
 * How a new owner gets in: an emailed invite to choose their own password,
 * or one we make up now (src/lib/generated-password.ts) and hand over
 * ourselves — for clients who won't follow an invite link
 * (docs/client-care-plan.md). Shown once to the platform admin; only the hash
 * is stored.
 */
export type OwnerPasswordMode = "invite" | "generate";

// Operator-side management of tenant workspaces — the only app code that
// works *across* organizations (hence the raw client; see the ESLint
// allowlist). Callers gate on being a platform admin (src/lib/actions/
// platform.ts). Nothing here reads or writes a tenant's business data:
// creating an org hands its setup to seedOrganization() and its first
// owner to the ordinary invite flow, scoped to the new org.

export type PlatformOrganization = {
  id: string;
  slug: string;
  name: string;
  status: "ACTIVE" | "SUSPENDED";
  createdAt: Date;
  userCount: number;
  clientCount: number;
  applicationCount: number;
  /** Bytes of uploaded files (every stored file version, invoice attachments, form uploads). */
  storageBytes: number;
  /** The newest audit-log entry — someone changed something. */
  lastActivityAt: Date | null;
  termsVersion: string | null;
  termsAcceptedAt: Date | null;
  /** FULL = licensing CRM; TASKS = a client company's tasks-only workspace. */
  kind: "FULL" | "TASKS";
  /** The managing company whose people work here (docs/workspace-tasks-plan.md). */
  managedByOrgId: string | null;
  managedByName: string | null;
  /** A tasks-only workspace with clients and caregivers (docs/client-care-plan.md). */
  careEnabled: boolean;
  /** Activity monitoring add-on granted (docs/activity-monitoring-plan.md); the owner switches it on. */
  activityMonitoringAddon: boolean;
  activityMonitoringEnabled: boolean;
  timezone: string | null;
  replyToEmail: string | null;
};

type OrgGroup<T> = { organizationId: string } & T;

// Per-org totals for the console. Counts and sums only — never the rows.
function byOrg<T>(rows: OrgGroup<T>[], pick: (row: OrgGroup<T>) => number) {
  return new Map(rows.map((row) => [row.organizationId, pick(row)]));
}

export async function listOrganizations(onlyOrgId?: string): Promise<PlatformOrganization[]> {
  // One workspace (its details page) or all of them.
  const scope = onlyOrgId ? { organizationId: onlyOrgId } : {};
  const orgs = await prisma.organization.findMany({
    where: { slug: { not: PLATFORM_SLUG }, ...(onlyOrgId && { id: onlyOrgId }) },
    orderBy: { createdAt: "asc" },
    select: {
      id: true,
      slug: true,
      name: true,
      status: true,
      createdAt: true,
      termsVersion: true,
      termsAcceptedAt: true,
      kind: true,
      managedByOrgId: true,
      careEnabled: true,
      activityMonitoringAddon: true,
      activityMonitoringEnabled: true,
      timezone: true,
      replyToEmail: true,
      managedBy: { select: { name: true } },
      // A managing company's assigned staff (linked accounts) aren't the workspace's own users.
      _count: { select: { users: { where: { isSupport: false, assignedFromUserId: null, active: true } } } },
    },
  });
  const [clients, applications, versions, attachments, formFiles, activity] = await Promise.all([
    prisma.client.groupBy({ by: ["organizationId"], where: { ...scope, active: true }, _count: { _all: true } }),
    prisma.application.groupBy({ by: ["organizationId"], where: { ...scope, active: true }, _count: { _all: true } }),
    prisma.fileVersion.groupBy({ by: ["organizationId"], where: scope, _sum: { sizeBytes: true } }),
    prisma.invoiceAttachment.groupBy({ by: ["organizationId"], where: scope, _sum: { sizeBytes: true } }),
    prisma.formSubmissionFile.groupBy({ by: ["organizationId"], where: scope, _sum: { sizeBytes: true } }),
    prisma.auditLog.groupBy({ by: ["organizationId"], where: scope, _max: { createdAt: true } }),
  ]);
  const clientCounts = byOrg(clients, (r) => r._count._all);
  const applicationCounts = byOrg(applications, (r) => r._count._all);
  const storage = [versions, attachments, formFiles].map((rows) => byOrg(rows, (r) => r._sum.sizeBytes ?? 0));
  const lastActivity = new Map(activity.map((r) => [r.organizationId, r._max.createdAt]));

  return orgs.map(({ _count, managedBy, ...org }) => ({
    ...org,
    managedByName: managedBy?.name ?? null,
    userCount: _count.users,
    clientCount: clientCounts.get(org.id) ?? 0,
    applicationCount: applicationCounts.get(org.id) ?? 0,
    storageBytes: storage.reduce((sum, m) => sum + (m.get(org.id) ?? 0), 0),
    lastActivityAt: lastActivity.get(org.id) ?? null,
  }));
}

export type PlatformUser = {
  id: string;
  name: string;
  email: string | null;
  role: string;
  active: boolean;
  mfaEnabled: boolean;
  createdAt: Date;
  /** PENDING = invited, link not used yet; ACCEPTED = set their password from an invite; NONE = created with a password. */
  invite: "PENDING" | "ACCEPTED" | "NONE";
  lastSignInAt: Date | null;
};

export type PlatformOrganizationDetail = PlatformOrganization & {
  timezone: string | null;
  replyToEmail: string | null;
  updatedAt: Date;
  termsAcceptedBy: string | null;
  setupChecklistDismissedAt: Date | null;
  managedBySlug: string | null;
  settings: { workShowHoursToClient: boolean; workAiSummaries: boolean; workWeeklyEmail: boolean; workDailyText: boolean };
  integrations: { provider: string; connectedAt: Date }[];
  managedWorkspaces: { id: string; name: string; slug: string; status: "ACTIVE" | "SUSPENDED"; assignedCount: number }[];
  users: PlatformUser[];
  /** The managing company's people working here through linked accounts. */
  assigned: { id: string; name: string; email: string | null; homeOrgName: string; role: string; canAssign: boolean; active: boolean; since: Date; lastSignInAt: Date | null }[];
  counts: Record<
    "clients" | "applications" | "leads" | "careRecipients" | "invoices" | "projects" | "workProjects" | "openWorkTasks" | "formSubmissions" | "eodReports",
    number
  >;
  storage: { files: number; invoiceAttachments: number; formUploads: number };
  recentSignIns: { userName: string; success: boolean; reason: string | null; deviceType: string; browser: string | null; os: string | null; ipAddress: string | null; at: Date }[];
  /** The workspace's own audit log — what kind of change, by whom, never the values. */
  recentActivity: { action: string; entityType: string; actorName: string; at: Date }[];
  /** What platform admins did to this workspace (the platform org's audit log). */
  consoleHistory: { action: string; actorName: string; newValue: string | null; at: Date }[];
};

/**
 * Everything the console shows about one workspace. Like listOrganizations,
 * it reads account metadata, counts and audit actions — never clients',
 * cases' or invoices' contents.
 */
export async function getOrganizationDetail(orgId: string): Promise<PlatformOrganizationDetail> {
  const [base] = await listOrganizations(orgId);
  if (!base) throw new UserFacingError("Workspace not found");
  const organizationId = orgId;
  const org = await prisma.organization.findUniqueOrThrow({
    where: { id: orgId },
    select: {
      timezone: true,
      replyToEmail: true,
      updatedAt: true,
      termsAcceptedBy: true,
      setupChecklistDismissedAt: true,
      workShowHoursToClient: true,
      workAiSummaries: true,
      workWeeklyEmail: true,
      workDailyText: true,
      managedBy: { select: { slug: true } },
      integrations: { select: { provider: true, createdAt: true }, orderBy: { provider: "asc" } },
      managedWorkspaces: {
        orderBy: { name: "asc" },
        select: { id: true, name: true, slug: true, status: true, _count: { select: { assignmentsIn: { where: { active: true } } } } },
      },
    },
  });

  const [users, assignments, logins, tokens, counts, storage, activity, history] = await Promise.all([
    prisma.user.findMany({
      where: { organizationId, isSupport: false, assignedFromUserId: null },
      orderBy: [{ active: "desc" }, { role: "asc" }, { name: "asc" }],
      select: { id: true, name: true, email: true, role: true, active: true, mfaEnabled: true, createdAt: true },
    }),
    prisma.workspaceAssignment.findMany({
      where: { orgId },
      orderBy: [{ active: "desc" }, { createdAt: "asc" }],
      select: {
        userId: true,
        role: true,
        canAssign: true,
        active: true,
        createdAt: true,
        homeUser: { select: { name: true, email: true } },
        homeOrg: { select: { name: true } },
      },
    }),
    prisma.loginEvent.groupBy({ by: ["userId"], where: { organizationId, success: true }, _max: { createdAt: true } }),
    prisma.authToken.findMany({ where: { organizationId, kind: "INVITE" }, select: { userId: true, usedAt: true } }),
    Promise.all([
      prisma.client.count({ where: { organizationId, active: true } }),
      prisma.application.count({ where: { organizationId, active: true } }),
      prisma.lead.count({ where: { organizationId } }),
      prisma.careRecipient.count({ where: { organizationId, active: true } }),
      prisma.invoice.count({ where: { organizationId } }),
      prisma.project.count({ where: { organizationId, active: true } }),
      prisma.workProject.count({ where: { organizationId } }),
      prisma.workTask.count({ where: { organizationId, status: { notIn: ["DONE", "CANCELLED"] } } }),
      prisma.formSubmission.count({ where: { organizationId } }),
      prisma.eodReport.count({ where: { organizationId } }),
    ]),
    Promise.all([
      prisma.fileVersion.aggregate({ where: { organizationId }, _sum: { sizeBytes: true } }),
      prisma.invoiceAttachment.aggregate({ where: { organizationId }, _sum: { sizeBytes: true } }),
      prisma.formSubmissionFile.aggregate({ where: { organizationId }, _sum: { sizeBytes: true } }),
    ]),
    prisma.auditLog.findMany({
      where: { organizationId },
      orderBy: { createdAt: "desc" },
      take: 20,
      select: { action: true, entityType: true, createdAt: true, actor: { select: { name: true } } },
    }),
    prisma.auditLog.findMany({
      where: { organization: { slug: PLATFORM_SLUG }, entityType: "Organization", entityId: orgId },
      orderBy: { createdAt: "desc" },
      take: 20,
      select: { action: true, newValue: true, createdAt: true, actor: { select: { name: true } } },
    }),
  ]);
  const recentSignIns = await prisma.loginEvent.findMany({
    where: { organizationId },
    orderBy: { createdAt: "desc" },
    take: 15,
    select: { success: true, reason: true, deviceType: true, browser: true, os: true, ipAddress: true, createdAt: true, user: { select: { name: true } } },
  });

  const lastSignIn = new Map(logins.map((l) => [l.userId, l._max.createdAt]));
  const inviteOf = (userId: string): PlatformUser["invite"] => {
    const mine = tokens.filter((t) => t.userId === userId);
    if (mine.some((t) => t.usedAt)) return "ACCEPTED";
    return mine.length ? "PENDING" : "NONE";
  };
  const [clients, applications, leads, careRecipients, invoices, projects, workProjects, openWorkTasks, formSubmissions, eodReports] = counts;
  const [files, invoiceAttachments, formUploads] = storage.map((s) => s._sum.sizeBytes ?? 0);

  return {
    ...base,
    timezone: org.timezone,
    replyToEmail: org.replyToEmail,
    updatedAt: org.updatedAt,
    termsAcceptedBy: org.termsAcceptedBy,
    setupChecklistDismissedAt: org.setupChecklistDismissedAt,
    managedBySlug: org.managedBy?.slug ?? null,
    settings: {
      workShowHoursToClient: org.workShowHoursToClient,
      workAiSummaries: org.workAiSummaries,
      workWeeklyEmail: org.workWeeklyEmail,
      workDailyText: org.workDailyText,
    },
    integrations: org.integrations.map((i) => ({ provider: i.provider, connectedAt: i.createdAt })),
    managedWorkspaces: org.managedWorkspaces.map(({ _count, ...w }) => ({ ...w, assignedCount: _count.assignmentsIn })),
    users: users.map((u) => ({ ...u, invite: inviteOf(u.id), lastSignInAt: lastSignIn.get(u.id) ?? null })),
    assigned: assignments.map((a) => ({
      id: a.userId,
      name: a.homeUser.name,
      email: a.homeUser.email,
      homeOrgName: a.homeOrg.name,
      role: a.role,
      canAssign: a.canAssign,
      active: a.active,
      since: a.createdAt,
      lastSignInAt: lastSignIn.get(a.userId) ?? null,
    })),
    counts: { clients, applications, leads, careRecipients, invoices, projects, workProjects, openWorkTasks, formSubmissions, eodReports },
    storage: { files, invoiceAttachments, formUploads },
    recentSignIns: recentSignIns.map(({ user, createdAt, ...e }) => ({ ...e, userName: user.name, at: createdAt })),
    recentActivity: activity.map((a) => ({ action: a.action, entityType: a.entityType, actorName: a.actor.name, at: a.createdAt })),
    consoleHistory: history.map((h) => ({ action: h.action, newValue: h.newValue, actorName: h.actor.name, at: h.createdAt })),
  };
}

/** A tenant workspace by id (never the platform org), for acting on it from the console. */
export async function getTenantOrganization(orgId: string) {
  const org = await prisma.organization.findUnique({ where: { id: orgId }, select: { id: true, slug: true, name: true, status: true } });
  if (!org || org.slug === PLATFORM_SLUG) throw new UserFacingError("Workspace not found");
  return org;
}

export type CreateOrganizationInput = {
  name: string;
  slug: string;
  ownerName: string;
  ownerEmail: string;
  kind?: "FULL" | "TASKS";
  managedByOrgId?: string | null;
  /** Tasks-only: also clients and caregivers (docs/client-care-plan.md). */
  careEnabled?: boolean;
  /** Default "invite". */
  ownerPassword?: OwnerPasswordMode;
  /** The managing company's people to put to work there straight away (needs managedByOrgId). */
  assign?: { homeUserId: string; role: AssignableRole; canAssign: boolean }[];
};

/** The platform admin creating the workspace, for the invite email and the assignment audit entries. */
export type PlatformActor = { id: string; name?: string | null };

/**
 * Creates a tenant: the organization, its first OWNER (no usable password —
 * they get an invite), and its starting setup (a copy of the template org's,
 * see seedOrganization). A tasks-only client workspace gets a "Getting
 * started" project instead of the licensing template, and the managing
 * company's people picked in the wizard. Returns whether the owner's invite
 * email went out, and any assignment that couldn't be made.
 */
export async function createOrganization(input: CreateOrganizationInput, by?: PlatformActor) {
  const invitedBy = by?.name ?? undefined;
  const name = input.name.trim();
  const slug = input.slug.trim().toLowerCase();
  const ownerName = input.ownerName.trim();
  const ownerEmail = input.ownerEmail.trim().toLowerCase();
  if (!name) throw new UserFacingError("Organization name is required");
  if (!isValidOrgSlug(slug)) {
    throw new UserFacingError("The address must be lowercase letters, numbers and dashes (no leading/trailing dash), and not a reserved word");
  }
  if (!ownerName) throw new UserFacingError("Owner name is required");
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(ownerEmail)) throw new UserFacingError("Enter a valid owner email");
  if (await prisma.organization.findUnique({ where: { slug }, select: { id: true } })) {
    throw new UserFacingError(`The address "${slug}" is already taken`);
  }
  // Checked before anything is created: the owner would otherwise get the
  // owner invite and that person's staff assignment would then fail.
  if (input.managedByOrgId && input.assign?.length) {
    const clash = await prisma.user.findFirst({
      where: { id: { in: input.assign.map((a) => a.homeUserId) }, organizationId: input.managedByOrgId, email: { equals: ownerEmail, mode: "insensitive" } },
      select: { name: true },
    });
    if (clash) {
      throw new UserFacingError(`${ownerEmail} is ${clash.name}, one of the staff you picked — use the client company's own owner email, or don't assign them`);
    }
  }

  const org = await prisma.organization.create({ data: { name, slug }, select: { id: true, slug: true, name: true } });
  // An invited owner's hash is of random bytes nobody knows until they use the link.
  const ownerPassword = input.ownerPassword === "generate" ? generatePassword() : undefined;
  const owner = await tenantDb(org.id).user.create({
    data: { name: ownerName, email: ownerEmail, role: "OWNER", passwordHash: await bcrypt.hash(ownerPassword ?? randomBytes(32).toString("hex"), 12) },
    select: { id: true, name: true, email: true },
  });
  const tasksOnly = input.kind === "TASKS";
  // Tasks-only: no licensing setup to copy (only the built-in defaults).
  await seedOrganization({ org, ownerId: owner.id, ...(tasksOnly && { templateOrgSlug: null }) });
  if (tasksOnly || input.managedByOrgId) {
    await setWorkspaceSetup(org.id, {
      kind: input.kind ?? "FULL",
      managedByOrgId: input.managedByOrgId || null,
      careEnabled: tasksOnly && Boolean(input.careEnabled),
    });
  }
  if (tasksOnly) await runAsTenant({ id: org.id, slug: org.slug }, () => createStarterProject(owner.id));

  // The workspace exists by now, so a failed pick is reported, not thrown.
  const assignErrors: string[] = [];
  if (input.managedByOrgId && by) {
    const actor = { userId: by.id, orgId: input.managedByOrgId, role: "DEVELOPER", name: by.name, viaPlatform: true };
    for (const pick of input.assign ?? []) {
      try {
        await assignToWorkspace(actor, { orgId: org.id, ...pick });
      } catch (error) {
        assignErrors.push(error instanceof UserFacingError ? error.message : "An assignment failed");
        if (!(error instanceof UserFacingError)) console.error(`Failed to assign ${pick.homeUserId} to new org ${org.slug}:`, error);
      }
    }
  }

  // A made-up password is handed over by the platform admin: no email.
  if (ownerPassword) return { org, inviteSent: false, assignErrors, ownerPassword };
  let inviteSent = true;
  try {
    await runAsTenant({ id: org.id, slug: org.slug }, () => sendInviteEmail({ ...owner, role: "OWNER" }, invitedBy));
  } catch (error) {
    console.error(`Failed to send the owner invite for new org ${org.slug}:`, error);
    inviteSent = false;
  }
  return { org, inviteSent, assignErrors, ownerPassword: undefined };
}

/** The people a managing company could put to work in a new workspace (the create wizard's "Assign staff" step). */
export async function listStaffOf(orgId: string) {
  const org = await prisma.organization.findUnique({ where: { id: orgId }, select: { slug: true, managedByOrgId: true } });
  if (!org || org.slug === PLATFORM_SLUG || org.managedByOrgId) throw new UserFacingError("Pick a workspace as the managing company");
  return prisma.user.findMany({
    where: { organizationId: orgId, active: true, isSupport: false, assignedFromUserId: null, role: { notIn: ["CLIENT", "CAREGIVER"] } },
    orderBy: { name: "asc" },
    select: { id: true, name: true, email: true, role: true },
  });
}

/**
 * Makes `email` an OWNER of an existing workspace and emails them an invite
 * (a set-password link) — the way back in when an owner's email was mistyped
 * at creation or the only owner deactivated themselves. An existing account
 * with that email is promoted and reactivated, but only with
 * `promoteExisting` (the console asks first); otherwise one is created.
 * A managing company's assigned staff and support accounts are never promoted.
 */
export async function inviteOwner(
  orgId: string,
  input: { name: string; email: string; promoteExisting?: boolean; password?: OwnerPasswordMode },
  invitedBy?: string
) {
  const name = input.name.trim();
  const email = input.email.trim().toLowerCase();
  if (!name) throw new UserFacingError("Name is required");
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new UserFacingError("Enter a valid email");
  const org = await prisma.organization.findUniqueOrThrow({ where: { id: orgId }, select: { id: true, slug: true } });
  if (org.slug === PLATFORM_SLUG) throw new UserFacingError("Add platform admins with scripts/create-platform-admin.ts");

  const t = tenantDb(org.id);
  const existing = await t.user.findFirst({
    where: { email: { equals: email, mode: "insensitive" } },
    select: { id: true, name: true, role: true, isSupport: true, assignedFromUserId: true },
  });
  if (existing?.assignedFromUserId) {
    throw new UserFacingError(`${email} is assigned staff from the managing company — they can't be made an owner here`);
  }
  if (existing?.isSupport) throw new UserFacingError(`${email} is a platform support account`);
  if (existing && existing.role !== "OWNER" && !input.promoteExisting) {
    throw new UserFacingError(
      `${existing.name} already has a ${existing.role.toLowerCase()} account with ${email} — tick "Make an existing account an owner" to promote them`
    );
  }
  // A made-up password replaces a promoted account's own one too — the
  // console says so before asking for it.
  const ownerPassword = input.password === "generate" ? generatePassword() : undefined;
  const ownerHash = ownerPassword ? await bcrypt.hash(ownerPassword, 12) : undefined;
  const owner = existing
    ? await t.user.update({
        where: { id: existing.id },
        data: { role: "OWNER", active: true, ...(ownerHash && { passwordHash: ownerHash }) },
        select: { id: true, name: true, email: true },
      })
    : await t.user.create({
        data: { name, email, role: "OWNER", passwordHash: ownerHash ?? (await bcrypt.hash(randomBytes(32).toString("hex"), 12)) },
        select: { id: true, name: true, email: true },
      });
  if (ownerPassword) return { userId: owner.id, created: !existing, inviteSent: false, ownerPassword };
  let inviteSent = true;
  try {
    await runAsTenant(org, () => sendInviteEmail({ ...owner, role: "OWNER" }, invitedBy));
  } catch (error) {
    console.error(`Failed to send owner invite for ${org.slug}:`, error);
    inviteSent = false;
  }
  return { userId: owner.id, created: !existing, inviteSent, ownerPassword: undefined };
}

/** Re-sends the invite to every owner of `orgId` who hasn't accepted theirs yet. */
export async function resendOwnerInvites(orgId: string, invitedBy?: string) {
  const org = await prisma.organization.findUniqueOrThrow({ where: { id: orgId }, select: { id: true, slug: true } });
  const t = tenantDb(org.id);
  const owners = await t.user.findMany({ where: { role: "OWNER", active: true, isSupport: false, assignedFromUserId: null }, select: { id: true, name: true, email: true } });
  const pending: typeof owners = [];
  for (const owner of owners) {
    const accepted = await t.authToken.count({ where: { userId: owner.id, kind: "INVITE", usedAt: { not: null } } });
    if (accepted === 0) pending.push(owner);
  }
  await runAsTenant(org, async () => {
    for (const owner of pending) await sendInviteEmail({ ...owner, role: "OWNER" }, invitedBy);
  });
  return pending.length;
}

export async function setOrganizationStatus(orgId: string, status: "ACTIVE" | "SUSPENDED") {
  const org = await prisma.organization.findUniqueOrThrow({ where: { id: orgId }, select: { slug: true } });
  if (org.slug === PLATFORM_SLUG) throw new UserFacingError("The platform organization can't be suspended");
  await prisma.organization.update({ where: { id: orgId }, data: { status } });
  forgetOrg(org.slug);
}

// --- Managing one workspace from the console ------------------------------

/** What the console may edit about a workspace (its address stays: links, sessions and storage use it). */
export type WorkspaceDetailsInput = { name: string; timezone: string | null; replyToEmail: string | null };

/** Renames a workspace and sets its timezone and reply-to email. Returns what changed, as before → after. */
export async function updateWorkspaceDetails(orgId: string, input: WorkspaceDetailsInput) {
  const name = input.name.trim();
  const timezone = input.timezone?.trim() || null;
  const replyToEmail = input.replyToEmail?.trim().toLowerCase() || null;
  if (!name) throw new UserFacingError("Name is required");
  if (name.length > 120) throw new UserFacingError("Name is too long");
  if (timezone && !Intl.supportedValuesOf("timeZone").includes(timezone)) throw new UserFacingError("Unrecognized timezone");
  if (replyToEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(replyToEmail)) throw new UserFacingError("Enter a valid reply-to email");
  const before = await prisma.organization.findUniqueOrThrow({ where: { id: orgId }, select: { slug: true, name: true, timezone: true, replyToEmail: true } });
  if (before.slug === PLATFORM_SLUG) throw new UserFacingError("The platform organization can't be edited here");
  await prisma.organization.update({ where: { id: orgId }, data: { name, timezone, replyToEmail } });
  forgetOrg(before.slug);
  const changes: string[] = [];
  if (before.name !== name) changes.push(`name: ${before.name} → ${name}`);
  if (before.timezone !== timezone) changes.push(`timezone: ${before.timezone ?? "default"} → ${timezone ?? "default"}`);
  if (before.replyToEmail !== replyToEmail) changes.push(`reply-to: ${before.replyToEmail ?? "none"} → ${replyToEmail ?? "none"}`);
  return changes;
}

/**
 * One of a workspace's own people (never a support or linked account, and
 * never a developer account), for acting on from the console.
 */
async function consoleUser(orgId: string, userId: string) {
  const org = await getTenantOrganization(orgId);
  const user = await prisma.user.findFirst({
    where: { id: userId, organizationId: org.id },
    select: { id: true, name: true, email: true, role: true, active: true, mfaEnabled: true, isSupport: true, assignedFromUserId: true },
  });
  if (!user) throw new UserFacingError("User not found");
  if (user.isSupport) throw new UserFacingError("That's a platform support account");
  if (user.assignedFromUserId) throw new UserFacingError("That's assigned staff from the managing company — change it from their assignment");
  if (user.role === "DEVELOPER") throw new UserFacingError("Developer accounts can only be changed directly in the database");
  return { org, user };
}

async function otherActiveOwners(orgId: string, userId: string) {
  return prisma.user.count({ where: { organizationId: orgId, role: "OWNER", active: true, isSupport: false, assignedFromUserId: null, id: { not: userId } } });
}

/** Changes someone's role or switches their account on or off. Keeps at least one active owner. */
export async function updateWorkspaceUser(orgId: string, userId: string, input: { role?: ConsoleRole; active?: boolean }) {
  const { org, user } = await consoleUser(orgId, userId);
  const role = input.role ?? user.role;
  const active = input.active ?? user.active;
  if (input.role && !CONSOLE_ROLES.includes(input.role)) throw new UserFacingError("That role can't be given from the console");
  if (input.role && input.role !== user.role && !(CONSOLE_ROLES as readonly string[]).includes(user.role)) {
    throw new UserFacingError(`${user.name} is a ${user.role.toLowerCase()} — change their role inside the workspace`);
  }
  const losesOwner = user.role === "OWNER" && user.active && (role !== "OWNER" || !active);
  if (losesOwner && (await otherActiveOwners(org.id, user.id)) === 0) {
    throw new UserFacingError(`${user.name} is the only active owner of ${org.name} — add another owner first`);
  }
  if (role === user.role && active === user.active) return { user, changes: [] as string[] };
  await tenantDb(org.id).user.update({ where: { id: user.id }, data: { role, active } });
  // Switched off here = no longer working in any client workspace either (same as Admin → Users).
  if (user.active && !active) await endAssignmentsForHomeUser(user.id);
  const changes: string[] = [];
  if (role !== user.role) changes.push(`role ${user.role} → ${role}`);
  if (active !== user.active) changes.push(active ? "reactivated" : "deactivated");
  return { user, changes };
}

/** Emails someone a set-password link: their invite again if it's still outstanding, otherwise a password reset. */
export async function sendWorkspaceUserPasswordLink(orgId: string, userId: string, invitedBy?: string) {
  const { org, user } = await consoleUser(orgId, userId);
  if (!user.active) throw new UserFacingError(`${user.name} is deactivated — reactivate them first`);
  if (!user.email) throw new UserFacingError(`${user.name} has no email address`);
  const pendingInvite = (await prisma.authToken.count({ where: { userId: user.id, kind: "INVITE", usedAt: null } })) > 0;
  const recipient = { id: user.id, name: user.name, email: user.email };
  await runAsTenant(org, () => (pendingInvite ? sendInviteEmail({ ...recipient, role: user.role }, invitedBy) : sendPasswordResetEmail(recipient)));
  return { user, kind: pendingInvite ? ("invite" as const) : ("reset" as const) };
}

/** Turns off someone's two-factor sign-in (lost phone). They can set it up again from their Account page. */
export async function resetWorkspaceUserMfa(orgId: string, userId: string) {
  const { org, user } = await consoleUser(orgId, userId);
  if (!user.mfaEnabled) throw new UserFacingError(`${user.name} doesn't have two-factor sign-in on`);
  await tenantDb(org.id).user.update({ where: { id: user.id }, data: { mfaEnabled: false, mfaSecret: null } });
  return { user };
}

/**
 * The active workspaces where `email` has an active account — for the
 * "find your workspace" email on the bare root domain. Cross-org by nature
 * (that's the question being asked), so it lives here; the caller emails the
 * result rather than showing it, so it can't be used to probe accounts.
 */
export async function findWorkspacesForEmail(email: string): Promise<{ name: string; slug: string }[]> {
  const users = await prisma.user.findMany({
    where: {
      email: { equals: email.trim(), mode: "insensitive" },
      active: true,
      isSupport: false,
      // Linked accounts are reached through the switcher, not signed into directly.
      assignedFromUserId: null,
      organization: { status: "ACTIVE", slug: { not: PLATFORM_SLUG } },
    },
    select: { organization: { select: { name: true, slug: true } } },
    orderBy: { organization: { name: "asc" } },
  });
  return users.map((u) => u.organization);
}

// --- Offboarding -----------------------------------------------------------
// Export and hard-delete one organization. Tables are discovered from the
// catalog (every table with an "organizationId" column, plus Prisma's
// implicit join tables), so new models are covered without touching this.

type TenantTables = { tables: string[]; joinTables: { table: string; aTable: string; bTable: string }[] };

async function tenantTables(): Promise<TenantTables> {
  const tables = await prisma.$queryRaw<{ table_name: string }[]>`
    SELECT c.table_name FROM information_schema.columns c
    JOIN information_schema.tables t ON t.table_name = c.table_name AND t.table_schema = c.table_schema
    WHERE c.table_schema = 'public' AND c.column_name = 'organizationId' AND t.table_type = 'BASE TABLE'
    ORDER BY c.table_name`;
  const joinTables = await prisma.$queryRaw<{ table: string; aTable: string; bTable: string }[]>`
    SELECT c.relname AS "table",
      (SELECT p.relname FROM pg_constraint k JOIN pg_class p ON p.oid = k.confrelid
         JOIN pg_attribute a ON a.attrelid = k.conrelid AND a.attnum = k.conkey[1]
       WHERE k.conrelid = c.oid AND k.contype = 'f' AND a.attname = 'A') AS "aTable",
      (SELECT p.relname FROM pg_constraint k JOIN pg_class p ON p.oid = k.confrelid
         JOIN pg_attribute a ON a.attrelid = k.conrelid AND a.attnum = k.conkey[1]
       WHERE k.conrelid = c.oid AND k.contype = 'f' AND a.attname = 'B') AS "bTable"
    FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' AND c.relkind = 'r' AND left(c.relname, 1) = '_' AND c.relname <> '_prisma_migrations'`;
  return { tables: tables.map((t) => t.table_name), joinTables: joinTables.filter((j) => j.aTable && j.bTable) };
}

// Identifiers come only from the catalog queries above, never from input.
const ident = (name: string) => `"${name.replace(/"/g, '""')}"`;

/**
 * Everything the organization owns, as plain rows per table, plus every
 * storage key those rows reference (for fetching the files from GCS).
 */
export async function exportOrganizationData(orgId: string) {
  const org = await prisma.organization.findUniqueOrThrow({ where: { id: orgId } });
  const { tables, joinTables } = await tenantTables();
  const data: Record<string, unknown[]> = {};
  for (const table of tables) {
    data[table] = await prisma.$queryRawUnsafe(`SELECT * FROM ${ident(table)} WHERE "organizationId" = $1 ORDER BY 1`, orgId);
  }
  for (const j of joinTables) {
    data[j.table] = await prisma.$queryRawUnsafe(
      `SELECT * FROM ${ident(j.table)} WHERE "A" IN (SELECT id FROM ${ident(j.aTable)} WHERE "organizationId" = $1)`,
      orgId
    );
  }
  const storageKeys = new Set<string>();
  for (const rows of Object.values(data)) {
    for (const row of rows as Record<string, unknown>[]) {
      for (const [column, value] of Object.entries(row)) {
        if (/storagekey$/i.test(column) && typeof value === "string" && value) storageKeys.add(value);
      }
    }
  }
  return { organization: org, exportedAt: new Date().toISOString(), data, storageKeys: [...storageKeys].sort() };
}

/**
 * Permanently deletes an organization and every row it owns, in one
 * transaction (all or nothing). Children go before parents: each pass
 * deletes what it can and retries tables still blocked by a foreign key.
 * Doesn't touch stored files — the caller deletes those (exportOrganizationData
 * lists their keys) after this succeeds.
 */
export async function deleteOrganization(orgId: string) {
  const org = await prisma.organization.findUniqueOrThrow({ where: { id: orgId }, select: { slug: true } });
  const template = process.env.TEMPLATE_ORG_SLUG ?? "ctk";
  if (org.slug === PLATFORM_SLUG) throw new UserFacingError("The platform organization can't be deleted");
  if (org.slug === template) throw new UserFacingError(`"${org.slug}" is the template organization new workspaces are copied from — change TEMPLATE_ORG_SLUG first`);

  const { tables, joinTables } = await tenantTables();
  const deleted: Record<string, number> = {};
  await prisma.$transaction(
    async (tx) => {
      // Its people's linked accounts in the workspaces it managed stay there
      // (their history does), switched off; the assignments go with the org.
      await tx.$executeRawUnsafe(
        `UPDATE users SET active = false WHERE id IN (SELECT "userId" FROM workspace_assignments WHERE "homeOrgId" = $1)`,
        orgId
      );
      for (const j of joinTables) {
        deleted[j.table] = await tx.$executeRawUnsafe(
          `DELETE FROM ${ident(j.table)} WHERE "A" IN (SELECT id FROM ${ident(j.aTable)} WHERE "organizationId" = $1)`,
          orgId
        );
      }
      let remaining = [...tables];
      for (let pass = 0; pass < tables.length && remaining.length > 0; pass++) {
        const blocked: string[] = [];
        for (const table of remaining) {
          await tx.$executeRawUnsafe("SAVEPOINT delete_table");
          try {
            deleted[table] = (deleted[table] ?? 0) + (await tx.$executeRawUnsafe(`DELETE FROM ${ident(table)} WHERE "organizationId" = $1`, orgId));
            await tx.$executeRawUnsafe("RELEASE SAVEPOINT delete_table");
          } catch {
            await tx.$executeRawUnsafe("ROLLBACK TO SAVEPOINT delete_table");
            blocked.push(table);
          }
        }
        remaining = blocked;
      }
      if (remaining.length > 0) throw new Error(`Couldn't delete rows from: ${remaining.join(", ")}`);
      await tx.organization.delete({ where: { id: orgId } });
    },
    { timeout: 120_000 }
  );
  forgetOrg(org.slug);
  return deleted;
}
