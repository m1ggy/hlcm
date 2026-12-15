import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { systemPrisma as prisma } from "@/lib/prisma";
import { runAsTenant, tenantDb } from "@/lib/db";
import { forgetOrg } from "@/lib/tenant";
import { daysUntilDue, dueBucket, dueInLabel, dueNowAndUpcoming, invoiceInstallments, toBePaidRows } from "@/lib/invoice-format";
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

// A running invoice due Dec 15 with this month's charge and two retainers
// added ahead of time, for Jan 1 and Feb 1.
const retainerInvoice = (over: Partial<Parameters<typeof invoiceInstallments>[0]> = {}) => ({
  status: "SENT",
  total: 1500,
  amountPaid: 0,
  issueDate: new Date("2026-12-01"),
  dueDate: new Date("2026-12-15"),
  lineItems: [
    { id: "dec", quantity: 1, unitPrice: 500, lineDate: new Date("2026-12-01") },
    { id: "jan", quantity: 1, unitPrice: 500, lineDate: new Date("2027-01-01") },
    { id: "feb", quantity: 1, unitPrice: 500, lineDate: new Date("2027-02-01") },
  ],
  payments: [],
  ...over,
});

describe("retainers added ahead of time", () => {
  it("are due on their own dates, not right away", () => {
    expect(invoiceInstallments(retainerInvoice())).toEqual([
      { day: "2026-12-15", amount: 500 },
      { day: "2027-01-01", amount: 500 },
      { day: "2027-02-01", amount: 500 },
    ]);
    expect(dueNowAndUpcoming(retainerInvoice(), "2026-12-20")).toMatchObject({
      dueNow: 500,
      upcoming: 1000,
      nextUpcomingDay: "2027-01-01",
      overdueSince: "2026-12-15",
    });
    // Before the invoice's own due date: nothing overdue.
    expect(dueNowAndUpcoming(retainerInvoice(), "2026-12-10").overdueSince).toBeNull();
    // Before the due date, this month's bill is still "due now"; only the
    // retainers are upcoming.
    expect(dueNowAndUpcoming(retainerInvoice(), "2026-12-10")).toMatchObject({ dueNow: 500, upcoming: 1000 });
    // Once January 1 has come, January is due now too.
    expect(dueNowAndUpcoming(retainerInvoice(), "2027-01-02")).toMatchObject({ dueNow: 1000, upcoming: 500 });
  });

  it("drops what's been paid, oldest line first", () => {
    expect(invoiceInstallments(retainerInvoice({ status: "PARTIALLY_PAID", amountPaid: 700 }))).toEqual([
      { day: "2027-01-01", amount: 300 },
      { day: "2027-02-01", amount: 500 },
    ]);
    // Paid toward February specifically: January is still open.
    expect(
      invoiceInstallments(
        retainerInvoice({ status: "PARTIALLY_PAID", amountPaid: 500, payments: [{ amount: 500, lineItemId: "feb" }] })
      )
    ).toEqual([
      { day: "2026-12-15", amount: 500 },
      { day: "2027-01-01", amount: 500 },
    ]);
  });

  it("keeps an older line dated before the due date on the due date", () => {
    expect(invoiceInstallments(retainerInvoice({ total: 500, lineItems: [{ quantity: 1, unitPrice: 500, lineDate: new Date("2026-11-01") }] }))).toEqual([
      { day: "2026-12-15", amount: 500 },
    ]);
  });

  it("is nothing on a paid, draft or void invoice", () => {
    for (const status of ["PAID", "DRAFT", "VOID"]) expect(invoiceInstallments(retainerInvoice({ status }))).toEqual([]);
  });

  it("gives each retainer its own To be paid row, even with no other invoice", () => {
    const rows = toBePaidRows("r", [{ ...retainerInvoice(), issueDate: new Date("2026-12-01"), id: "r", seq: 1, stripeInvoiceNumber: null, invoiceNumber: "R-1" }]);
    expect(rows.map((r) => [r.dueDate?.toISOString().slice(0, 10), r.balance, r.upcoming])).toEqual([
      ["2026-12-15", 500, false],
      ["2027-01-01", 500, true],
      ["2027-02-01", 500, true],
    ]);
  });
});

describe("to be paid", () => {
  it("lists open invoices earliest due first, only when another one is open", () => {
    expect(toBePaidRows("a", [inv("a")])).toEqual([]);
    expect(toBePaidRows("a", [inv("a"), inv("b", { status: "PAID", amountPaid: 100 })])).toEqual([]);

    // No due date = due on the issue date (Nov 1).
    const rows = toBePaidRows("a", [
      inv("a"),
      inv("b", { dueDate: null }),
      inv("c", { dueDate: new Date("2026-11-15"), status: "PARTIALLY_PAID", amountPaid: 40 }),
    ]);
    expect(rows.map((r) => [r.number, r.balance, r.current])).toEqual([
      ["B", 100, false],
      ["C", 60, false],
      ["A", 100, true],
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
    expect(await runAsTenant(ORG, () => loadToBePaid({ ...current, showOpenInvoices: false }))).toEqual([]);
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
      expect(text, template).toMatch(/status/i);
      expect(text, template).toContain("$700.00");

      const without = pdfText(await runAsTenant(ORG, () => renderInvoicePdf({ ...input, toBePaid: [] }, template)));
      expect(without, template).not.toMatch(/to be paid/i);
    }
  });
});

describe("retainer PDF", () => {
  it("shows what's due now and what's upcoming", async () => {
    const future = (days: number) => new Date(Date.now() + days * 86_400_000);
    const input = {
      seq: 1,
      stripeInvoiceNumber: null,
      invoiceNumber: "R-9",
      stripeInvoiceId: null,
      issueDate: new Date("2026-12-01"),
      dueDate: new Date("2026-12-01"),
      periodStart: null,
      periodEnd: null,
      notes: null,
      total: 1000,
      taxAmount: 0,
      amountPaid: 0,
      paidAt: null,
      status: "SENT",
      client: { name: "Client", businessName: null, billingAddressLine1: null, billingCity: null, billingState: null, billingPostalCode: null, projects: [] },
      lineItems: [
        { id: "now", description: "December retainer", quantity: 1, unitPrice: 400, lineDate: new Date("2026-12-01") },
        { id: "next", description: "Next month retainer", quantity: 1, unitPrice: 600, lineDate: future(40) },
      ],
    };
    for (const template of ["CLASSIC", "MODERN"] as const) {
      const text = pdfText(await runAsTenant(ORG, () => renderInvoicePdf(input, template)));
      expect(text, template).toMatch(/Upcoming \(not yet due\)/);
      expect(text, template).toContain("$600.00");
      expect(text, template).toContain("$400.00");
    }
  });
});
