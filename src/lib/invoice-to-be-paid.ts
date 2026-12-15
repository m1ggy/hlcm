// The "To be paid" section of the Classic and Modern invoice PDFs: every
// open invoice billed to the same client under the same invoice profile
// (another profile can be another letterhead, so its invoices stay off this
// one). Care Recipient invoices bill someone else and are left out; their
// own PDF already shows the recipient's account-wide balance. An invoice with
// showOpenInvoices off gets no section at all.
import { db } from "@/lib/db";
import { toBePaidRows, type ToBePaidRow } from "@/lib/invoice-format";

export async function loadToBePaid(invoice: {
  id: string;
  clientId: string;
  invoiceProfileId: string | null;
  status: string;
  showOpenInvoices: boolean;
}): Promise<ToBePaidRow[]> {
  if (!invoice.showOpenInvoices) return [];
  if (invoice.status === "VOID" || invoice.status === "DRAFT") return [];
  const open = await db.invoice.findMany({
    where: {
      clientId: invoice.clientId,
      invoiceProfileId: invoice.invoiceProfileId,
      careRecipientId: null,
      status: { in: ["SENT", "PARTIALLY_PAID"] },
    },
    select: {
      id: true,
      seq: true,
      stripeInvoiceNumber: true,
      invoiceNumber: true,
      status: true,
      total: true,
      amountPaid: true,
      issueDate: true,
      dueDate: true,
      lineItems: { select: { id: true, quantity: true, unitPrice: true, lineDate: true }, orderBy: { sortOrder: "asc" } },
      payments: { select: { amount: true, lineItemId: true } },
    },
    take: 100,
  });
  return toBePaidRows(invoice.id, open);
}
