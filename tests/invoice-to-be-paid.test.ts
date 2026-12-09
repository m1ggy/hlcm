import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { systemPrisma as prisma } from "@/lib/prisma";
import { runAsTenant, tenantDb } from "@/lib/db";
import { forgetOrg } from "@/lib/tenant";
import { daysUntilDue, dueBucket, dueInLabel, toBePaidRows } from "@/lib/invoice-format";
import { loadToBePaid } from "@/lib/invoice-to-be-paid";
import { renderInvoicePdf } from "@/lib/pdf-templates";
import { pdfText } from "./pdf-text";

// The invoice PDF's "To be paid" section (the client's open invoices) and
// the due-date helpers behind the Invoices page's "Upcoming payments" view.

const ORG = { id: "org_tobepaid", slug: "tobepaid-co" };

beforeAll(async () => {
  await prisma.organization.deleteMany({ where: { id: ORG.id } });
  await prisma.organization.create({ data: { ...ORG, name: "Balance Co" } });
  forgetOrg(ORG.slug);
});

afterAll(async () => {
  await prisma.$disconnect();
});

const inv = (id: string, over: Partial<Parameters<typeof toBePaidRows>[1][number]> = {}) => ({
  id,
  seq: 1,
  stripeInvoiceNumber: null,
  invoiceNumber: id.toUpperCase(),
  status: "SENT",
  total: 100,
  amountPaid: 0,
  issueDate: new Date("2026-11-01"),
  dueDate: new Date("2026-12-15"),
  ...over,
});

describe("due dates", () => {
  it("buckets by days until due", () => {
    const today = "2026-12-09";
    expect(daysUntilDue(new Date("2026-12-09"), today)).toBe(0);
    expect(dueBucket(new Date("2026-12-08"), today)).toBe("overdue");
    expect(dueBucket(new Date("2026-12-09"), today)).toBe("week");
    expect(dueBucket(new Date("2026-12-16"), today)).toBe("week");
    expect(dueBucket(new Date("2026-12-17"), today)).toBe("month");
    expect(dueBucket(new Date("2027-01-08"), today)).toBe("month");
    expect(dueBucket(new Date("2027-01-09"), today)).toBe("later");
    expect(dueBucket(null, today)).toBe("none");
    expect(dueInLabel(0)).toBe("Due today");
    expect(dueInLabel(3)).toBe("Due in 3 days");
    expect(dueInLabel(-1)).toBe("1 day overdue");
    expect(dueInLabel(-5)).toBe("5 days overdue");
  });
});

describe("to be paid", () => {
  it("lists open invoices earliest due first, only when another one is open", () => {
    expect(toBePaidRows("a", [inv("a")])).toEqual([]);
    expect(toBePaidRows("a", [inv("a"), inv("b", { status: "PAID", amountPaid: 100 })])).toEqual([]);

    const rows = toBePaidRows("a", [
      inv("a"),
      inv("b", { dueDate: null }),
      inv("c", { dueDate: new Date("2026-11-15"), status: "PARTIALLY_PAID", amountPaid: 40 }),
    ]);
    expect(rows.map((r) => [r.number, r.balance, r.current])).toEqual([
      ["C", 60, false],
      ["A", 100, true],
      ["B", 100, false],
    ]);
  });

  it("loads the same client's open invoices under the same profile, not care recipient ones", async () => {
    const tdb = tenantDb(ORG.id);
    const user = await tdb.user.create({ data: { name: "Acct", email: "acct@tobepaid.test", passwordHash: "x", role: "ACCOUNTANT" } });
    const client = await tdb.client.create({ data: { name: "Sunrise", createdById: user.id } });
    const other = await tdb.client.create({ data: { name: "Other", createdById: user.id } });
    const recipient = await tdb.careRecipient.create({ data: { name: "Pat", clientId: client.id, createdById: user.id } });
    const base = { clientId: client.id, createdById: user.id, total: 100, dueDate: new Date("2026-12-20") };
    const current = await tdb.invoice.create({ data: { ...base, status: "SENT", invoiceNumber: "TBP-1" } });
    await tdb.invoice.create({ data: { ...base, status: "PARTIALLY_PAID", amountPaid: 25, invoiceNumber: "TBP-2" } });
    await tdb.invoice.create({ data: { ...base, status: "PAID", amountPaid: 100, invoiceNumber: "TBP-3" } });
    await tdb.invoice.create({ data: { ...base, status: "DRAFT", invoiceNumber: "TBP-4" } });
    await tdb.invoice.create({ data: { ...base, status: "SENT", careRecipientId: recipient.id, invoiceNumber: "TBP-5" } });
    await tdb.invoice.create({ data: { ...base, status: "SENT", clientId: other.id, invoiceNumber: "TBP-6" } });

    const rows = await runAsTenant(ORG, () => loadToBePaid(current));
    expect(rows.map((r) => r.number).sort()).toEqual(["TBP-1", "TBP-2"]);
    expect(await runAsTenant(ORG, () => loadToBePaid({ ...current, status: "VOID" }))).toEqual([]);
  });

  it("prints the section on the Classic and Modern layouts", async () => {
    const toBePaid = toBePaidRows("a", [
      inv("a", { invoiceNumber: "2026-200", total: 300 }),
      inv("b", { invoiceNumber: "2026-150", dueDate: new Date("2026-11-15"), total: 500, amountPaid: 100, status: "PARTIALLY_PAID" }),
    ]);
    const input = {
      seq: 1,
      stripeInvoiceNumber: null,
      invoiceNumber: "2026-200",
      stripeInvoiceId: null,
      issueDate: new Date("2026-12-01"),
      dueDate: new Date("2026-12-15"),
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
        businessName: null,
        billingAddressLine1: null,
        billingCity: null,
        billingState: null,
        billingPostalCode: null,
        projects: [],
      },
      lineItems: [{ id: "l1", description: "Consulting", quantity: 1, unitPrice: 300 }],
      toBePaid,
    };
    for (const template of ["CLASSIC", "MODERN"] as const) {
      const text = pdfText(await runAsTenant(ORG, () => renderInvoicePdf(input, template)));
      expect(text, template).toMatch(/to be paid/i);
      expect(text, template).toContain("2026-200 (this invoice)");
      expect(text, template).toContain("2026-150");
      expect(text, template).toMatch(/overdue/i);
      expect(text, template).toContain("$700.00");

      const without = pdfText(await runAsTenant(ORG, () => renderInvoicePdf({ ...input, toBePaid: [] }, template)));
      expect(without, template).not.toMatch(/to be paid/i);
    }
  });
});
