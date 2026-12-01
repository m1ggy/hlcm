import { randomBytes } from "crypto";
import bcrypt from "bcryptjs";
import { systemPrisma as prisma } from "@/lib/prisma";
import { runAsTenant } from "@/lib/db";
import { recordAudit } from "@/lib/audit";
import { forgetOrg } from "@/lib/tenant";
import { UserFacingError } from "@/lib/user-facing-error";
import { normalizePhone } from "@/lib/form-logic";

// A managing company (e.g. CTK) putting its own people to work in its client
// companies' workspaces (docs/workspace-tasks-plan.md, Phase 1).
//
// Each assigned person gets a linked account in the client workspace
// (User.assignedFromUserId = their home user id) and a WorkspaceAssignment
// row tying the two together. The linked account is a normal user there —
// tasks, comments and audit entries carry it — but it can't sign in with a
// password (only through the switcher, src/lib/workspace-switch.ts), and the
// client's own admins can't edit or remove it.
//
// Who may assign: the managing workspace's OWNER / ADMIN / DEVELOPER, for
// every workspace it manages, and account managers (an assignment with
// canAssign) for the workspaces they manage — staff only.
//
// Cross-org by nature, so this uses the system client (see the ESLint
// allowlist). Callers pass the signed-in actor from their own session.

export type AssignmentActor = {
  userId: string;
  orgId: string;
  role: string;
  name?: string | null;
  /**
   * A platform admin acting for the managing company (the create wizard in
   * the platform console). They have no account in it, so `userId` is theirs
   * from the platform org and the managing side's audit entry is recorded on
   * the assigned person instead.
   */
  viaPlatform?: boolean;
};

export type AssignableRole = "STAFF" | "MANAGER";
const ASSIGNABLE_ROLES: AssignableRole[] = ["STAFF", "MANAGER"];

/** OWNER / ADMIN / DEVELOPER of the managing workspace — may assign anyone, name account managers. */
// (Same as rbac's isSuperuser() || ADMIN — not imported from there, since
// rbac pulls in next-auth and this module is also used outside requests.)
export function isWorkspaceAdmin(role: string | null | undefined) {
  return role === "OWNER" || role === "DEVELOPER" || role === "ADMIN";
}

type Access = { org: { id: string; slug: string; name: string }; level: "admin" | "accountManager" };

async function accessTo(actor: AssignmentActor, orgId: string): Promise<Access> {
  const org = await prisma.organization.findUnique({
    where: { id: orgId },
    select: { id: true, slug: true, name: true, status: true, managedByOrgId: true },
  });
  if (!org || org.managedByOrgId !== actor.orgId) throw new UserFacingError("That workspace isn't managed by yours");
  if (actor.viaPlatform || isWorkspaceAdmin(actor.role)) return { org, level: "admin" };
  const mine = await prisma.workspaceAssignment.findFirst({
    where: { homeUserId: actor.userId, orgId, active: true, canAssign: true },
    select: { id: true },
  });
  if (!mine) throw new UserFacingError("Only admins and that workspace's account managers can assign people to it");
  return { org, level: "accountManager" };
}

export type ManagedWorkspace = {
  id: string;
  slug: string;
  name: string;
  kind: "FULL" | "TASKS";
  status: "ACTIVE" | "SUSPENDED";
  /** "admin": every action; "accountManager": staff only. */
  level: "admin" | "accountManager";
  assignedCount: number;
};

/** The workspaces `actor` may assign people to: all of their org's for admins, else the ones they're account manager of. */
export async function listManagedWorkspaces(actor: AssignmentActor): Promise<ManagedWorkspace[]> {
  const admin = isWorkspaceAdmin(actor.role);
  const orgs = await prisma.organization.findMany({
    where: {
      managedByOrgId: actor.orgId,
      ...(admin ? {} : { assignmentsIn: { some: { homeUserId: actor.userId, active: true, canAssign: true } } }),
    },
    orderBy: { name: "asc" },
    select: {
      id: true,
      slug: true,
      name: true,
      kind: true,
      status: true,
      _count: { select: { assignmentsIn: { where: { active: true } } } },
    },
  });
  return orgs.map(({ _count, ...org }) => ({ ...org, level: admin ? "admin" : "accountManager", assignedCount: _count.assignmentsIn }));
}

/** Whether `actor` should see the Client workspaces page at all. */
export async function canManageAnyWorkspace(actor: AssignmentActor): Promise<boolean> {
  const where = isWorkspaceAdmin(actor.role)
    ? { managedByOrgId: actor.orgId }
    : { managedByOrgId: actor.orgId, assignmentsIn: { some: { homeUserId: actor.userId, active: true, canAssign: true } } };
  return (await prisma.organization.count({ where })) > 0;
}

export type AssignmentRow = {
  id: string;
  homeUserId: string;
  name: string;
  email: string | null;
  role: string;
  canAssign: boolean;
  active: boolean;
  createdAt: Date;
  endedAt: Date | null;
};

/** People assigned to `orgId` (current first, then ended). */
export async function listAssignments(actor: AssignmentActor, orgId: string): Promise<AssignmentRow[]> {
  await accessTo(actor, orgId);
  const rows = await prisma.workspaceAssignment.findMany({
    where: { orgId, homeOrgId: actor.orgId },
    orderBy: [{ active: "desc" }, { homeUser: { name: "asc" } }],
    select: {
      id: true,
      homeUserId: true,
      role: true,
      canAssign: true,
      active: true,
      createdAt: true,
      endedAt: true,
      homeUser: { select: { name: true, email: true } },
    },
  });
  return rows.map(({ homeUser, ...row }) => ({ ...row, name: homeUser.name, email: homeUser.email }));
}

/** The managing workspace's people who could be assigned (active, real accounts; not clients or caregivers). */
export async function listAssignableStaff(actor: AssignmentActor) {
  return prisma.user.findMany({
    where: {
      organizationId: actor.orgId,
      active: true,
      isSupport: false,
      assignedFromUserId: null,
      role: { notIn: ["CLIENT", "CAREGIVER"] },
    },
    orderBy: { name: "asc" },
    select: { id: true, name: true, email: true, role: true },
  });
}

export type AssignInput = { orgId: string; homeUserId: string; role: AssignableRole; canAssign: boolean };

/**
 * Assigns a managing-company user to a workspace: creates (or reactivates
 * and refreshes) their linked account there and the assignment. Returns the
 * assignment id.
 */
export async function assignToWorkspace(actor: AssignmentActor, input: AssignInput): Promise<string> {
  const { org, level } = await accessTo(actor, input.orgId);
  if (!ASSIGNABLE_ROLES.includes(input.role)) throw new UserFacingError("Pick Staff or Manager");
  if (level !== "admin" && (input.role !== "STAFF" || input.canAssign)) {
    throw new UserFacingError("Account managers can only assign staff — ask an admin to add a manager");
  }

  const home = await prisma.user.findFirst({
    where: { id: input.homeUserId, organizationId: actor.orgId, active: true, isSupport: false, assignedFromUserId: null },
    select: { id: true, name: true, email: true, role: true },
  });
  if (!home || home.role === "CLIENT" || home.role === "CAREGIVER") throw new UserFacingError("That person can't be assigned");

  const existing = await prisma.workspaceAssignment.findUnique({
    where: { homeUserId_orgId: { homeUserId: home.id, orgId: org.id } },
    select: { id: true, userId: true, canAssign: true, role: true },
  });
  // An account manager can't change what an admin set up for someone.
  if (existing && level !== "admin" && (existing.canAssign || existing.role !== "STAFF")) {
    throw new UserFacingError("Only an admin can change a manager's assignment");
  }

  if (!existing) {
    const clash = await prisma.user.findFirst({
      where: { organizationId: org.id, email: { equals: home.email, mode: "insensitive" } },
      select: { id: true },
    });
    if (clash) throw new UserFacingError(`${org.name} already has its own account with ${home.email}`);
  }

  const assignmentId = await prisma.$transaction(async (tx) => {
    let linkedUserId = existing?.userId;
    if (linkedUserId) {
      await tx.user.update({ where: { id: linkedUserId }, data: { name: home.name, email: home.email, role: input.role, active: true } });
    } else {
      const linked = await tx.user.create({
        data: {
          organizationId: org.id,
          name: home.name,
          email: home.email,
          role: input.role,
          assignedFromUserId: home.id,
          // Never used: linked accounts only sign in through the switcher.
          passwordHash: await bcrypt.hash(randomBytes(32).toString("hex"), 12),
        },
        select: { id: true },
      });
      linkedUserId = linked.id;
    }
    const row = await tx.workspaceAssignment.upsert({
      where: { homeUserId_orgId: { homeUserId: home.id, orgId: org.id } },
      create: {
        homeOrgId: actor.orgId,
        homeUserId: home.id,
        orgId: org.id,
        userId: linkedUserId,
        role: input.role,
        canAssign: input.canAssign,
        assignedById: actor.userId,
      },
      update: { role: input.role, canAssign: input.canAssign, active: true, endedAt: null, assignedById: actor.userId },
      select: { id: true, userId: true },
    });
    return row;
  });

  const detail = { workspace: org.slug, person: home.email, role: input.role, accountManager: input.canAssign };
  await auditBoth(actor, org, assignmentId.userId, existing ? "workspace_assignment_updated" : "workspace_assigned", detail, home.id);
  return assignmentId.id;
}

// ---- The client's own people: mobile numbers and the evening text ---------
//
// The client's people normally sign up for the evening text on their own
// Settings page (src/lib/work-summary-notes.ts sends it). The managing
// company can also add their number and sign them up from Client workspaces,
// after confirming they agreed — recorded in both workspaces' audit logs.
// Never over a STOP reply: that person has to opt back in themselves.

export type ClientPerson = {
  id: string;
  name: string;
  email: string | null;
  role: string;
  phone: string | null;
  smsDailyUpdates: boolean;
  optedOut: boolean;
};

/** The client's own active people (not our assigned staff, not caregivers), and whether the workspace sends the evening text. */
export async function listClientPeople(actor: AssignmentActor, orgId: string) {
  await accessTo(actor, orgId);
  const [org, people] = await Promise.all([
    prisma.organization.findUniqueOrThrow({ where: { id: orgId }, select: { kind: true, workDailyText: true } }),
    prisma.user.findMany({
      where: { organizationId: orgId, active: true, isSupport: false, assignedFromUserId: null, role: { not: "CAREGIVER" } },
      orderBy: { name: "asc" },
      select: { id: true, name: true, email: true, role: true, phone: true, smsDailyUpdates: true, smsOptedOutAt: true },
    }),
  ]);
  return {
    dailyTextOn: org.kind === "TASKS" && org.workDailyText,
    people: people.map(({ smsOptedOutAt, ...p }): ClientPerson => ({ ...p, optedOut: Boolean(smsOptedOutAt) })),
  };
}

export type EveningTextRecipient = { name: string | null; toNumber: string; ok: boolean; error: string | null };

export type EveningText = {
  /** The client's day the text was about (YYYY-MM-DD). */
  day: string;
  sentAt: Date;
  /** The day's note as it stood; empty when the text used the day's headline instead. */
  note: string;
  sentCount: number;
  recipients: EveningTextRecipient[];
};

/** The evening texts that went out to a client's people, newest first, with who got each one. */
export async function listEveningTexts(actor: AssignmentActor, orgId: string, limit = 60): Promise<{ timeZone: string | null; texts: EveningText[] }> {
  await accessTo(actor, orgId);
  const { timezone } = await prisma.organization.findUniqueOrThrow({ where: { id: orgId }, select: { timezone: true } });
  const notes = await prisma.workSummaryNote.findMany({
    where: { organizationId: orgId, period: "DAY", textedAt: { not: null } },
    orderBy: { date: "desc" },
    take: limit,
    select: { id: true, date: true, body: true, textedAt: true, textedCount: true },
  });
  const logs = notes.length
    ? await prisma.smsLog.findMany({
        where: { organizationId: orgId, purpose: "WORK_DAY_TEXT", entityId: { in: notes.map((n) => n.id) } },
        orderBy: { createdAt: "asc" },
        select: { entityId: true, toNumber: true, ok: true, error: true, user: { select: { name: true } } },
      })
    : [];
  const texts = notes.map((n) => ({
    day: n.date.toISOString().slice(0, 10),
    sentAt: n.textedAt!,
    note: n.body.trim(),
    sentCount: n.textedCount ?? 0,
    recipients: logs
      .filter((l) => l.entityId === n.id)
      .map((l) => ({ name: l.user?.name ?? null, toNumber: l.toNumber, ok: l.ok, error: l.error })),
  }));
  return { timeZone: timezone, texts };
}

export type ClientTextInput ={ orgId: string; userId: string; phone: string; enabled: boolean; consent: boolean };

/** Saves a client person's mobile number and evening-text sign-up. */
export async function saveClientTextSignup(actor: AssignmentActor, input: ClientTextInput) {
  const { org } = await accessTo(actor, input.orgId);
  const person = await prisma.user.findFirst({
    where: { id: input.userId, organizationId: org.id, active: true, isSupport: false, assignedFromUserId: null, role: { not: "CAREGIVER" } },
    select: { id: true, phone: true, smsDailyUpdates: true, smsOptedOutAt: true },
  });
  if (!person) throw new UserFacingError("That person isn't one of the client's people");

  const raw = input.phone.trim();
  const phone = raw ? normalizePhone(raw) : null;
  if (raw && !phone) throw new UserFacingError("Enter a valid mobile number, like (555) 123-4567");

  const signingUp = input.enabled && !person.smsDailyUpdates;
  if (input.enabled) {
    if (!phone) throw new UserFacingError("Add their mobile number to send the evening text");
    if (signingUp) {
      const settings = await prisma.organization.findUniqueOrThrow({ where: { id: org.id }, select: { kind: true, workDailyText: true } });
      if (settings.kind !== "TASKS" || !settings.workDailyText) {
        throw new UserFacingError("Turn on the evening text in the workspace's This week settings first");
      }
      if (person.smsOptedOutAt) {
        throw new UserFacingError("They replied STOP to our texts. Only they can turn texts back on, from their Settings page");
      }
      if (!input.consent) throw new UserFacingError("Confirm they agreed to get the evening text");
    }
  }

  if (phone === person.phone && input.enabled === person.smsDailyUpdates) return;
  await prisma.user.update({ where: { id: person.id }, data: { phone, smsDailyUpdates: input.enabled } });

  const detail = {
    workspace: org.slug,
    phone,
    eveningText: input.enabled,
    ...(signingUp && { consent: "Confirmed by the managing company that this person agreed to the evening text" }),
  };
  await auditBoth(actor, org, person.id, signingUp ? "sms_consent" : "client_contact_updated", detail);
}

/** Ends an assignment: the linked account is deactivated (its history stays). */
export async function endAssignment(actor: AssignmentActor, assignmentId: string) {
  const row = await prisma.workspaceAssignment.findUnique({
    where: { id: assignmentId },
    select: { id: true, orgId: true, homeOrgId: true, userId: true, role: true, canAssign: true, active: true, homeUser: { select: { email: true } } },
  });
  if (!row || row.homeOrgId !== actor.orgId) throw new UserFacingError("Assignment not found");
  const { org, level } = await accessTo(actor, row.orgId);
  if (level !== "admin" && (row.canAssign || row.role !== "STAFF")) {
    throw new UserFacingError("Only an admin can remove a manager");
  }
  if (!row.active) return;
  await prisma.$transaction([
    prisma.workspaceAssignment.update({ where: { id: row.id }, data: { active: false, endedAt: new Date() } }),
    prisma.user.update({ where: { id: row.userId }, data: { active: false } }),
  ]);
  await auditBoth(actor, org, row.userId, "workspace_unassigned", { workspace: org.slug, person: row.homeUser.email });
}

/** Ends every assignment of a home user — when they're deactivated in their own workspace. */
export async function endAssignmentsForHomeUser(homeUserId: string) {
  const rows = await prisma.workspaceAssignment.findMany({ where: { homeUserId, active: true }, select: { id: true, userId: true } });
  if (rows.length === 0) return 0;
  await prisma.$transaction([
    prisma.workspaceAssignment.updateMany({ where: { id: { in: rows.map((r) => r.id) } }, data: { active: false, endedAt: new Date() } }),
    prisma.user.updateMany({ where: { id: { in: rows.map((r) => r.userId) } }, data: { active: false } }),
  ]);
  return rows.length;
}

/** Who manages the current workspace, for the client side's "from <company>" labels. */
export type LinkedWorkspace = { orgId: string; slug: string; name: string; linkedUserId: string; role: string };

/**
 * The client workspaces `homeUserId` is actively assigned to, with their
 * linked account in each — for reading their work there from home
 * (src/lib/work-everywhere.ts, workspace tasks Phase 5).
 */
export async function listLinkedWorkspaces(homeUserId: string): Promise<LinkedWorkspace[]> {
  const rows = await prisma.workspaceAssignment.findMany({
    where: { homeUserId, active: true, org: { status: "ACTIVE" }, user: { active: true }, homeUser: { active: true } },
    orderBy: { org: { name: "asc" } },
    select: { userId: true, role: true, org: { select: { id: true, slug: true, name: true } } },
  });
  return rows.map((r) => ({ orgId: r.org.id, slug: r.org.slug, name: r.org.name, linkedUserId: r.userId, role: r.role }));
}

/**
 * Every workspace where a person's task timer can run: their home workspace
 * (as themselves) and each client workspace they're assigned to (as their
 * linked account there). `userId` may be either account. Used to keep one
 * timer running at a time across all of them.
 */
export type TimerPlace = { orgId: string; slug: string; name: string; userId: string };

export async function timerPlaces(userId: string): Promise<TimerPlace[]> {
  const me = await prisma.user.findUnique({ where: { id: userId }, select: { assignedFromUserId: true } });
  if (!me) return [];
  const homeId = me.assignedFromUserId ?? userId;
  const home = await prisma.user.findUnique({ where: { id: homeId }, select: { organization: { select: { id: true, slug: true, name: true } } } });
  if (!home) return [];
  const linked = await listLinkedWorkspaces(homeId);
  return [
    { orgId: home.organization.id, slug: home.organization.slug, name: home.organization.name, userId: homeId },
    ...linked.map((l) => ({ orgId: l.orgId, slug: l.slug, name: l.name, userId: l.linkedUserId })),
  ];
}

/**
 * Where a person's end-of-day report lives (docs/task-updates-plan.md): their
 * home account and workspace, whether they're signed in there or through a
 * linked account in a client workspace. Null for people who don't write one
 * (support accounts, or someone whose home is itself a tasks-only workspace).
 */
export type EodHome = { userId: string; role: string; timeZone: string | null; org: { id: string; slug: string; name: string; timezone: string | null } };

export async function eodHomeOf(userId: string): Promise<EodHome | null> {
  const me = await prisma.user.findUnique({ where: { id: userId }, select: { assignedFromUserId: true } });
  if (!me) return null;
  const home = await prisma.user.findUnique({
    where: { id: me.assignedFromUserId ?? userId },
    select: { id: true, role: true, active: true, isSupport: true, timezone: true, organization: { select: { id: true, slug: true, name: true, kind: true, timezone: true, status: true } } },
  });
  if (!home?.active || home.isSupport || home.organization.kind !== "FULL" || home.organization.status !== "ACTIVE") return null;
  const o = home.organization;
  return { userId: home.id, role: home.role, timeZone: home.timezone, org: { id: o.id, slug: o.slug, name: o.name, timezone: o.timezone } };
}

/**
 * The person's own workspace as one more place their tasks live, alongside
 * listLinkedWorkspaces — for end-of-day lines on the home workspace's own
 * Projects & tasks. Null unless it's a full workspace.
 */
export async function ownWorkspace(homeUserId: string): Promise<(LinkedWorkspace & { own: true }) | null> {
  const home = await prisma.user.findUnique({
    where: { id: homeUserId },
    select: { role: true, active: true, organization: { select: { id: true, slug: true, name: true, kind: true, status: true } } },
  });
  if (!home?.active || home.organization.kind !== "FULL" || home.organization.status !== "ACTIVE") return null;
  const o = home.organization;
  return { orgId: o.id, slug: o.slug, name: o.name, linkedUserId: homeUserId, role: home.role, own: true };
}

export async function managingOrgName(orgId: string): Promise<string | null> {
  const org = await prisma.organization.findUnique({ where: { id: orgId }, select: { managedBy: { select: { name: true } } } });
  return org?.managedBy?.name ?? null;
}

// Logged in both workspaces: the managing one under the actor, the client
// one on the linked account (the actor has no account there), naming who did it.
async function auditBoth(
  actor: AssignmentActor,
  org: { id: string; slug: string },
  linkedUserId: string,
  action: string,
  detail: Record<string, unknown>,
  homeUserId?: string
) {
  const home = await prisma.organization.findUniqueOrThrow({ where: { id: actor.orgId }, select: { id: true, slug: true, name: true } });
  const homeActorId = actor.viaPlatform && homeUserId ? homeUserId : actor.userId;
  const by = actor.viaPlatform ? `${actor.name ?? "A platform admin"} (platform console)` : `${actor.name ?? "An admin"} (${home.name})`;
  await runAsTenant({ id: home.id, slug: home.slug }, () =>
    recordAudit({
      entityType: "WorkspaceAssignment",
      entityId: org.id,
      action,
      actorId: homeActorId,
      newValue: actor.viaPlatform ? { ...detail, by } : detail,
    })
  );
  await runAsTenant({ id: org.id, slug: org.slug }, () =>
    recordAudit({
      entityType: "User",
      entityId: linkedUserId,
      action,
      actorId: linkedUserId,
      newValue: { ...detail, by },
    })
  );
}

/** Platform console: a workspace's kind, managing company and add-ons. */
export async function setWorkspaceSetup(
  orgId: string,
  input: { kind: "FULL" | "TASKS"; managedByOrgId: string | null; careEnabled?: boolean; activityMonitoringAddon?: boolean }
) {
  if (input.managedByOrgId === orgId) throw new UserFacingError("A workspace can't manage itself");
  if (input.managedByOrgId) {
    const manager = await prisma.organization.findUnique({ where: { id: input.managedByOrgId }, select: { slug: true, managedByOrgId: true } });
    if (!manager || manager.slug === "platform") throw new UserFacingError("Pick a workspace as the managing company");
    if (manager.managedByOrgId) throw new UserFacingError("A managed workspace can't manage others");
  }
  // Clients and caregivers are a tasks-only workspace's add-on; a full one always has them.
  const data = { ...input, ...(input.careEnabled !== undefined && { careEnabled: input.kind === "TASKS" && input.careEnabled }) };
  const org = await prisma.organization.update({ where: { id: orgId }, data, select: { slug: true } });
  forgetOrg(org.slug);
}

/**
 * The texting details on the home accounts behind linked accounts (their
 * number and urgent-alert setting live there — src/lib/work-urgent.ts). Read
 * across workspaces, so it's here with the other cross-workspace reads.
 */
export async function homeTextSettings(homeUserIds: string[]) {
  if (homeUserIds.length === 0) return [];
  return prisma.user.findMany({
    where: { id: { in: homeUserIds }, active: true },
    select: { id: true, phone: true, smsUrgentAlerts: true, smsUnreadAlerts: true, smsOptedOutAt: true },
  });
}
