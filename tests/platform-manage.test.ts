import { afterAll, describe, expect, it } from "vitest";
import { systemPrisma as prisma } from "@/lib/prisma";
import { tenantDb } from "@/lib/db";
import { getOrgBySlug } from "@/lib/tenant";
import { createOrganization, resetWorkspaceUserMfa, updateWorkspaceDetails, updateWorkspaceUser } from "@/lib/platform";

// Managing one workspace from the platform console: editing its details and
// acting on its people.

afterAll(async () => {
  await prisma.$disconnect();
});

const input = (slug: string) => ({ name: `Org ${slug}`, slug, ownerName: "Olive Owner", ownerEmail: `owner@${slug}.test` });

describe("updateWorkspaceDetails", () => {
  it("renames the workspace, keeps its address, and reports what changed", async () => {
    const { org } = await createOrganization(input("rename-me"));
    await getOrgBySlug("rename-me"); // warm the cache
    const changes = await updateWorkspaceDetails(org.id, { name: "  Renamed LLC ", timezone: "America/Chicago", replyToEmail: " Hi@Renamed.TEST " });
    expect(changes).toEqual(["name: Org rename-me → Renamed LLC", "timezone: default → America/Chicago", "reply-to: none → hi@renamed.test"]);
    const after = await prisma.organization.findUniqueOrThrow({ where: { id: org.id } });
    expect(after).toMatchObject({ slug: "rename-me", name: "Renamed LLC", timezone: "America/Chicago", replyToEmail: "hi@renamed.test" });
    expect((await getOrgBySlug("rename-me"))?.name).toBe("Renamed LLC"); // cache dropped
    expect(await updateWorkspaceDetails(org.id, { name: "Renamed LLC", timezone: "America/Chicago", replyToEmail: "hi@renamed.test" })).toEqual([]);
  });

  it("refuses a blank name, an unknown timezone and a bad email", async () => {
    const { org } = await createOrganization(input("rename-bad"));
    await expect(updateWorkspaceDetails(org.id, { name: " ", timezone: null, replyToEmail: null })).rejects.toThrow(/Name is required/);
    await expect(updateWorkspaceDetails(org.id, { name: "X", timezone: "Mars/Base", replyToEmail: null })).rejects.toThrow(/timezone/);
    await expect(updateWorkspaceDetails(org.id, { name: "X", timezone: null, replyToEmail: "nope" })).rejects.toThrow(/reply-to/);
  });
});

describe("updateWorkspaceUser", () => {
  it("changes roles and switches accounts off and on, but never leaves the workspace without an owner", async () => {
    const { org } = await createOrganization(input("people"));
    const t = tenantDb(org.id);
    const owner = await t.user.findFirstOrThrow({ where: { role: "OWNER" } });
    const staff = await t.user.create({ data: { name: "Sam Staff", email: "sam@people.test", role: "STAFF", passwordHash: "x" } });

    await expect(updateWorkspaceUser(org.id, owner.id, { role: "ADMIN" })).rejects.toThrow(/only active owner/);
    await expect(updateWorkspaceUser(org.id, owner.id, { active: false })).rejects.toThrow(/only active owner/);

    expect((await updateWorkspaceUser(org.id, staff.id, { role: "OWNER" })).changes).toEqual(["role STAFF → OWNER"]);
    expect((await updateWorkspaceUser(org.id, owner.id, { active: false })).changes).toEqual(["deactivated"]);
    expect((await t.user.findUniqueOrThrow({ where: { id: owner.id } })).active).toBe(false);
    expect((await updateWorkspaceUser(org.id, owner.id, { active: true })).changes).toEqual(["reactivated"]);
  });

  it("leaves caregivers' roles, support and other workspaces' accounts alone", async () => {
    const { org } = await createOrganization(input("people-guard"));
    const { org: other } = await createOrganization(input("people-other"));
    const t = tenantDb(org.id);
    const caregiver = await t.user.create({ data: { name: "Cara Giver", email: "cara@guard.test", role: "CAREGIVER", passwordHash: "x" } });
    const support = await t.user.create({ data: { name: "Support", email: "support@guard.test", role: "ADMIN", passwordHash: "x", isSupport: true } });
    const outsider = await tenantDb(other.id).user.findFirstOrThrow({ where: { role: "OWNER" } });

    await expect(updateWorkspaceUser(org.id, caregiver.id, { role: "STAFF" })).rejects.toThrow(/inside the workspace/);
    expect((await updateWorkspaceUser(org.id, caregiver.id, { active: false })).changes).toEqual(["deactivated"]);
    await expect(updateWorkspaceUser(org.id, support.id, { active: false })).rejects.toThrow(/support account/);
    await expect(updateWorkspaceUser(org.id, outsider.id, { active: false })).rejects.toThrow(/User not found/);
  });
});

describe("resetWorkspaceUserMfa", () => {
  it("turns two-factor off and clears the secret", async () => {
    const { org } = await createOrganization(input("mfa-reset"));
    const t = tenantDb(org.id);
    const owner = await t.user.findFirstOrThrow({ where: { role: "OWNER" } });
    await expect(resetWorkspaceUserMfa(org.id, owner.id)).rejects.toThrow(/doesn't have two-factor/);
    await t.user.update({ where: { id: owner.id }, data: { mfaEnabled: true, mfaSecret: "secret" } });
    await resetWorkspaceUserMfa(org.id, owner.id);
    expect(await t.user.findUniqueOrThrow({ where: { id: owner.id }, select: { mfaEnabled: true, mfaSecret: true } })).toEqual({ mfaEnabled: false, mfaSecret: null });
  });
});
