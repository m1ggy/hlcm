import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { systemPrisma as prisma } from "@/lib/prisma";
import { runAsTenant, tenantDb } from "@/lib/db";
import { forgetOrg } from "@/lib/tenant";

// Editing a client's owner or contact: a field emptied in the form is
// cleared, not silently kept.

const ORG = { id: "org_people_edit", slug: "people-edit-co" };
let userId = "";

vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/rbac", () => ({
  requireRole: vi.fn(async () => ({ user: { id: userId, role: "STAFF" } })),
  requireSession: vi.fn(async () => ({ user: { id: userId, role: "STAFF" } })),
  ForbiddenError: class extends Error {},
  UnauthorizedError: class extends Error {},
}));

const { updateClientOwner } = await import("@/lib/actions/client-owners");
const { updateClientContact } = await import("@/lib/actions/client-contacts");

function form(fields: Record<string, string>) {
  const fd = new FormData();
  for (const [k, v] of Object.entries(fields)) fd.set(k, v);
  return fd;
}

beforeAll(async () => {
  await prisma.organization.deleteMany({ where: { id: ORG.id } });
  await prisma.organization.create({ data: { ...ORG, name: "People Edit Co" } });
  forgetOrg(ORG.slug);
  const user = await prisma.user.create({
    data: { organizationId: ORG.id, name: "Staff", email: "staff@people-edit.test", passwordHash: "x", role: "STAFF" },
  });
  userId = user.id;
});

afterAll(async () => {
  await prisma.$disconnect();
});

describe("editing client owners and contacts", () => {
  it("renames an owner and clears the fields left blank", async () => {
    const tdb = tenantDb(ORG.id);
    const client = await tdb.client.create({ data: { name: "Sunrise", createdById: userId } });
    const owner = await tdb.clientOwner.create({
      data: { clientId: client.id, name: "Jane Doe", email: "jane@x.test", phone: "555", ownershipPercentage: 50, createdById: userId },
    });
    const updated = await runAsTenant(ORG, () =>
      updateClientOwner(owner.id, form({ name: "Jane Q. Doe", email: "", phone: "", ownershipPercentage: "" }))
    );
    expect(updated).toMatchObject({ name: "Jane Q. Doe", email: null, phone: null, ownershipPercentage: null });
  });

  it("clears a contact's blank fields", async () => {
    const tdb = tenantDb(ORG.id);
    const client = await tdb.client.create({ data: { name: "Sunset", createdById: userId } });
    const contact = await tdb.clientContact.create({
      data: { clientId: client.id, name: "Sam", role: "Office", email: "sam@x.test", phone: "555", createdById: userId },
    });
    const updated = await runAsTenant(ORG, () => updateClientContact(contact.id, form({ name: "Sam", role: "", email: "", phone: "" })));
    expect(updated).toMatchObject({ name: "Sam", role: null, email: null, phone: null });
  });
});
