import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { inflateSync } from "node:zlib";
import { systemPrisma as prisma } from "@/lib/prisma";
import { runAsTenant, tenantDb } from "@/lib/db";
import { forgetOrg } from "@/lib/tenant";
import { handledByName, ownerNamesLabel } from "@/lib/invoice-format";
import { renderInvoicePdf } from "@/lib/pdf-templates";
import { generateCareRecipientInvoicePdf } from "@/lib/care-recipient-invoice-pdf";

// "Owner's Name" and "Invoice Handled By" on every invoice PDF we generate,
// and the invoice page's Handled by picker (setInvoiceHandledBy).

const ORG = { id: "org_handledby", slug: "handledby-co" };
let creatorId = "";
let otherId = "";

vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
// Not importOriginal — the real module pulls in next-auth, which doesn't load
// outside Next.
vi.mock("@/lib/rbac", () => ({
  requireRole: vi.fn(async () => ({ user: { id: creatorId, role: "ACCOUNTANT" } })),
  requireSession: vi.fn(async () => ({ user: { id: creatorId, role: "ACCOUNTANT" } })),
  ForbiddenError: class extends Error {},
  UnauthorizedError: class extends Error {},
}));

const { setInvoiceHandledBy } = await import("@/lib/actions/invoices");

/** Every string drawn on the PDF's pages. pdf-lib writes the standard
 * fonts' text as hex strings inside Flate-compressed content streams. */
function pdfText(bytes: Uint8Array): string {
  const raw = Buffer.from(bytes).toString("latin1");
  let out = "";
  for (const match of raw.matchAll(/stream\r?\n([\s\S]*?)endstream/g)) {
    let content: string;
    try {
      content = inflateSync(Buffer.from(match[1], "latin1")).toString("latin1");
    } catch {
      continue;
    }
    for (const hex of content.matchAll(/<([0-9A-Fa-f]+)>\s*Tj/g)) out += Buffer.from(hex[1], "hex").toString("latin1") + "\n";
  }
  return out;
}

beforeAll(async () => {
  await prisma.organization.deleteMany({ where: { id: ORG.id } });
  await prisma.organization.create({ data: { ...ORG, name: "Handled By Co" } });
  forgetOrg(ORG.slug);
  const creator = await prisma.user.create({
    data: { organizationId: ORG.id, name: "Ava Creator", email: "ava@handledby.test", passwordHash: "x", role: "ACCOUNTANT" },
  });
  const other = await prisma.user.create({
    data: { organizationId: ORG.id, name: "Ben Handler", email: "ben@handledby.test", passwordHash: "x", role: "STAFF" },
  });
  creatorId = creator.id;
  otherId = other.id;
});

afterAll(async () => {
  await prisma.$disconnect();
});

const baseInput = {
  seq: 1,
  stripeInvoiceNumber: null,
  invoiceNumber: "2026-100",
  stripeInvoiceId: null,
  issueDate: new Date("2026-12-01"),
  dueDate: null,
  periodStart: null,
  periodEnd: null,
  notes: null,
  total: 300,
  taxAmount: 0,
  amountPaid: 0,
  paidAt: null,
  status: "SENT",
  client: {
    name: "Client",
    businessName: "Client LLC",
    businessEmail: "office@client.test",
    billingAddressLine1: null,
    billingCity: null,
    billingState: null,
    billingPostalCode: null,
    projects: [],
    contacts: [],
    owners: [{ name: "Jane Doe" }, { name: "John Smith" }],
  },
  lineItems: [{ id: "l1", description: "Consulting", quantity: 1, unitPrice: 300 }],
  createdBy: { name: "Ava Creator" },
  handledBy: { name: "Ben Handler" },
};

describe("invoice owner and handled by", () => {
  it("lists every owner and falls back to the creator", () => {
    expect(ownerNamesLabel({ owners: [{ name: "Jane Doe" }, { name: " John Smith " }] })).toBe("Jane Doe, John Smith");
    expect(ownerNamesLabel({ owners: [] })).toBeNull();
    expect(ownerNamesLabel({})).toBeNull();
    expect(handledByName({ createdBy: { name: "Ava" }, handledBy: { name: "Ben" } })).toBe("Ben");
    expect(handledByName({ createdBy: { name: "Ava" }, handledBy: null })).toBe("Ava");
  });

  it("prints both on the Classic, Modern and Care Recipient layouts", async () => {
    for (const template of ["CLASSIC", "MODERN"] as const) {
      const text = pdfText(await runAsTenant(ORG, () => renderInvoicePdf(baseInput, template)));
      expect(text, template).toContain("Jane Doe, John Smith");
      expect(text, template).toContain("Ben Handler");
      expect(text, template).toMatch(/Owner's Name/);
      expect(text, template).toMatch(/Handled By/);
    }

    const care = pdfText(
      await runAsTenant(ORG, () =>
        generateCareRecipientInvoicePdf({
          ...baseInput,
          careRecipient: { name: "Pat Recipient", address: null, billingContactName: null, dateOfBirth: null, socialSecurityNumber: null },
          lineItems: [
            { description: "Visit", quantity: 2, unitPrice: 30, kind: "VISIT_HOURLY", visitDate: null, visitStart: null, visitEnd: null, workerName: null },
          ],
          outstandingAccountBalance: 60,
        })
      )
    );
    expect(care).toContain("Owner's Name: Jane Doe, John Smith");
    expect(care).toContain("Handled By: Ben Handler");
  });

  it("leaves the owner line off when the client has none", async () => {
    const text = pdfText(
      await runAsTenant(ORG, () => renderInvoicePdf({ ...baseInput, client: { ...baseInput.client, owners: [] } }, "CLASSIC"))
    );
    expect(text).not.toMatch(/Owner's Name/);
    expect(text).toContain("Handled By: Ben Handler");
  });

  it("sets who handles an invoice, and picking the creator clears it", async () => {
    const tdb = tenantDb(ORG.id);
    const client = await tdb.client.create({ data: { name: "Client", createdById: creatorId } });
    const invoice = await tdb.invoice.create({
      data: { clientId: client.id, createdById: creatorId, status: "SENT", total: 100, lastSentAt: new Date() },
    });

    expect((await runAsTenant(ORG, () => setInvoiceHandledBy(invoice.id, otherId))).ok).toBe(true);
    let row = await prisma.invoice.findUniqueOrThrow({ where: { id: invoice.id } });
    expect(row.handledById).toBe(otherId);
    // A copy was already emailed, so it's now flagged as out of date.
    expect(row.editedAfterSendAt).not.toBeNull();

    expect((await runAsTenant(ORG, () => setInvoiceHandledBy(invoice.id, creatorId))).ok).toBe(true);
    row = await prisma.invoice.findUniqueOrThrow({ where: { id: invoice.id } });
    expect(row.handledById).toBeNull();

    const audit = await prisma.auditLog.findMany({ where: { entityId: invoice.id, field: "handledBy" }, orderBy: { createdAt: "asc" } });
    expect(audit.map((a) => [a.oldValue, a.newValue])).toEqual([
      ["Ava Creator", "Ben Handler"],
      ["Ben Handler", "Ava Creator"],
    ]);

    const missing = await runAsTenant(ORG, () => setInvoiceHandledBy(invoice.id, "no-such-user"));
    expect(missing.ok).toBe(false);
  });
});
