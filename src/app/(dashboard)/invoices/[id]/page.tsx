import { notFound } from "next/navigation";
import Link from "next/link";
import { TriangleAlert, PenLine, Download } from "lucide-react";
import { getInvoice, getInvoiceAuditLog } from "@/lib/actions/invoices";
import { listInvoiceAttachments } from "@/lib/actions/invoice-attachments";
import { displayInvoiceNumber, displayReceiptNumber, formatCalendarDate, invoiceContact, lineBalances, ownerNamesLabel } from "@/lib/invoice-format";
import { listClients } from "@/lib/actions/clients";
import { listApplications } from "@/lib/actions/applications";
import { InvoiceStatusBadge, isInvoiceOverdue, isManualInvoice } from "@/components/invoices/invoice-status-badge";
import { InvoiceActions } from "@/components/invoices/invoice-actions";
import { ManualInvoiceEditor } from "@/components/invoices/manual-invoice-editor";
import { SendReceiptDialog } from "@/components/invoices/send-receipt-dialog";
import { PaymentRowActions } from "@/components/invoices/payment-row-actions";
import { InvoiceAttachments } from "@/components/invoices/invoice-attachments";
import { InvoiceTemplateSelect } from "@/components/invoices/invoice-template-select";
import { InvoiceOpenInvoicesToggle } from "@/components/invoices/invoice-open-invoices-toggle";
import { PdfPreviewDialog } from "@/components/invoices/pdf-preview-dialog";
import { DEFAULT_PDF_TEMPLATE } from "@/lib/pdf-templates/options";
import { AuditLogPanel } from "@/components/applications/audit-log-panel";
import { InvoiceServicePicker } from "@/components/invoices/invoice-service-picker";
import { InvoiceHandledByPicker } from "@/components/invoices/invoice-handled-by-picker";
import { listAssignableUsers } from "@/lib/actions/applications";
import { listClientServices } from "@/lib/actions/client-services";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Breadcrumb,
  BreadcrumbItem,
  BreadcrumbLink,
  BreadcrumbList,
  BreadcrumbPage,
  BreadcrumbSeparator,
} from "@/components/ui/breadcrumb";
import { ForbiddenError, blockCaregiverRoute } from "@/lib/rbac";
import { formatMoney } from "@/lib/money";

export default async function InvoiceDetailPage({ params }: { params: Promise<{ id: string }> }) {
  await blockCaregiverRoute();
  const { id } = await params;

  let invoice;
  try {
    invoice = await getInvoice(id);
  } catch (error) {
    if (error instanceof ForbiddenError) notFound();
    throw error;
  }

  const [auditLog, clients, applications, attachments, clientServices, staff] = await Promise.all([
    getInvoiceAuditLog(id),
    listClients({ filter: "all" }),
    listApplications(),
    listInvoiceAttachments(id),
    listClientServices(invoice.client.id, { includeArchived: true }),
    listAssignableUsers(),
  ]);
  // "Handled By" on the PDF: the picked user, else the creator. Whoever it
  // is stays in the list even if they've since been deactivated.
  const handledBy = invoice.handledBy ?? invoice.createdBy;
  const handlerChoices = staff.some((u) => u.id === handledBy.id) ? staff : [handledBy, ...staff];
  const owners = ownerNamesLabel(invoice.client);
  // Archived services stay pickable only if this invoice is already on one.
  const serviceChoices = clientServices.filter((s) => s.active || s.id === invoice.clientServiceId);

  const number = displayInvoiceNumber(invoice);
  const subtotal = invoice.lineItems.reduce((sum, li) => sum + li.quantity * li.unitPrice, 0);
  // Line items, notes, and dates stay editable inline right on this page
  // through SENT, PARTIALLY_PAID and PAID (a running invoice gets a new
  // line each month) — including after the client's already been emailed
  // a copy — and lock once VOID. See updateManualInvoiceDraft in
  // src/lib/actions/invoices.ts.
  const canEditManual =
    isManualInvoice(invoice) && (invoice.status === "SENT" || invoice.status === "PARTIALLY_PAID" || invoice.status === "PAID");
  const balances = lineBalances(invoice.lineItems, invoice.amountPaid, invoice.payments);
  const isVoid = invoice.status === "VOID";
  // Once VOID (whether from the plain Void or voidInvoiceWithPayments —
  // see invoice-actions.tsx), a payment is history, not something left to
  // correct — updatePayment/deletePayment both refuse it server-side too.
  const canEditPayments = invoice.status !== "VOID";

  return (
    <div className="space-y-6">
      <Breadcrumb>
        <BreadcrumbList>
          <BreadcrumbItem>
            <BreadcrumbLink render={<Link href="/invoices" />}>Invoices</BreadcrumbLink>
          </BreadcrumbItem>
          <BreadcrumbSeparator />
          <BreadcrumbItem>
            <BreadcrumbPage>{number}</BreadcrumbPage>
          </BreadcrumbItem>
        </BreadcrumbList>
      </Breadcrumb>

      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
          <h1 className="min-w-0 text-2xl font-semibold [overflow-wrap:anywhere]">{number}</h1>
          <InvoiceStatusBadge status={isInvoiceOverdue(invoice) ? "OVERDUE" : invoice.status} />
          {isManualInvoice(invoice) && (
            <span className="text-xs text-muted-foreground" title="Recorded manually — not billed through an online payment link">
              Recorded manually{invoice.invoiceProfile ? ` — billed as ${invoice.invoiceProfile.name}` : ""}
              {invoice.careRecipient ? ` — for ${invoice.careRecipient.name}` : ""}
            </span>
          )}
          {invoice.importedAt && (
            <span className="text-xs text-muted-foreground" title="Created directly in Stripe, then imported into this app">
              Imported from Stripe — {invoice.importedAt.toLocaleDateString()}
            </span>
          )}
        </div>
        <InvoiceActions
          invoice={{
            ...invoice,
            businessEmail: invoice.client.businessEmail,
            ownerEmail: invoice.client.owners[0]?.email ?? null,
            contactName: invoiceContact(invoice.client)?.name || null,
          }}
          clients={clients.map((c) => ({ id: c.id, name: c.name }))}
          applications={applications.map((a) => ({ id: a.id, name: a.name, clientId: a.client.id }))}
          paymentsCount={invoice.payments.length}
        />
      </div>

      {invoice.editedAfterSendAt && (
        <div className="flex items-center gap-2 rounded-lg border border-sky-500/50 bg-sky-500/10 px-4 py-3 text-sm text-sky-700 dark:text-sky-400">
          <PenLine className="size-4 shrink-0" />
          <span>
            Edited after sending — {invoice.editedAfterSendAt.toLocaleString()}. The client&apos;s last copy may not
            match; use &quot;Send invoice PDF&quot; to send them the current version.
          </span>
        </div>
      )}

      {!invoice.client.businessEmail && !invoice.client.owners[0]?.email && (
        <div className="flex items-center gap-2 rounded-lg border border-amber-500/50 bg-amber-500/10 px-4 py-3 text-sm text-amber-700 dark:text-amber-400">
          <TriangleAlert className="size-4 shrink-0" />
          <span>
            This client has no email on file — you can still type one when sending, but it&apos;s worth{" "}
            <Link href={`/clients/${invoice.client.id}`} className="underline">
              adding one on the client&apos;s page
            </Link>{" "}
            so it&apos;s there by default next time.
          </span>
        </div>
      )}

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
        <div className="space-y-6 lg:col-span-2">
          <Card>
            <CardHeader>
              <CardTitle>Line items</CardTitle>
            </CardHeader>
            <CardContent>
              {canEditManual ? (
                <ManualInvoiceEditor
                  // Remounts after a change made elsewhere on the page (a paid
                  // item added), so a later Save doesn't send stale lines.
                  key={invoice.updatedAt.toISOString()}
                  invoiceId={invoice.id}
                  notes={invoice.notes}
                  internalTag={invoice.internalTag}
                  issueDate={invoice.issueDate}
                  dueDate={invoice.dueDate}
                  periodStart={invoice.periodStart}
                  periodEnd={invoice.periodEnd}
                  lineItems={invoice.lineItems}
                  amountPaid={invoice.amountPaid ?? 0}
                  payments={invoice.payments}
                  isCareRecipientInvoice={!!invoice.careRecipient}
                />
              ) : (
                <>
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="border-b text-left text-muted-foreground">
                        <th className="pb-2 font-normal">Description</th>
                        <th className="pb-2 text-right font-normal">Amount</th>
                        <th className="pb-2 text-right font-normal">Amount Due</th>
                        <th className="pb-2 text-right font-normal">Amount Paid</th>
                      </tr>
                    </thead>
                    <tbody>
                      {invoice.lineItems.map((li, i) => (
                        <tr key={li.id} className="border-b last:border-0">
                          <td className="py-2 pr-3 [overflow-wrap:anywhere]">
                            {li.description}
                            {li.quantity !== 1 && (
                              <span className="text-muted-foreground">
                                {" "}
                                ({li.quantity} × {formatMoney(li.unitPrice)})
                              </span>
                            )}
                          </td>
                          <td className="py-2 pl-3 text-right whitespace-nowrap tabular-nums">{formatMoney(balances[i].amount)}</td>
                          <td className="py-2 pl-3 text-right font-medium whitespace-nowrap tabular-nums">{isVoid ? "—" : formatMoney(balances[i].due)}</td>
                          <td className="py-2 pl-3 text-right whitespace-nowrap tabular-nums">{formatMoney(balances[i].paid)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  <div className="mt-4 flex flex-col items-end gap-1 text-sm">
                    <div className="flex w-48 justify-between text-muted-foreground">
                      <span>Subtotal</span>
                      <span className="tabular-nums">{formatMoney(subtotal)}</span>
                    </div>
                    {invoice.taxAmount != null && (
                      <div className="flex w-48 justify-between text-muted-foreground">
                        <span>Tax</span>
                        <span className="tabular-nums">{formatMoney(invoice.taxAmount)}</span>
                      </div>
                    )}
                    <div className="flex w-48 justify-between text-muted-foreground">
                      <span>Total</span>
                      <span className="tabular-nums">
                        {invoice.total != null ? `${formatMoney(invoice.total)}` : `~${formatMoney(subtotal)} (tax not yet calculated)`}
                      </span>
                    </div>
                    <div className="flex w-48 justify-between text-muted-foreground">
                      <span>Amount paid</span>
                      <span className="tabular-nums">{formatMoney(invoice.amountPaid ?? 0)}</span>
                    </div>
                    <div className="flex w-48 justify-between font-medium">
                      <span>Total amount due</span>
                      <span className="tabular-nums">
                        {isVoid ? "Void" : formatMoney(Math.max(0, (invoice.total ?? subtotal) - (invoice.amountPaid ?? 0)))}
                      </span>
                    </div>
                  </div>
                  {invoice.notes && (
                    <p className="mt-4 text-sm text-muted-foreground">
                      <span className="font-medium text-foreground">Notes: </span>
                      {invoice.notes}
                    </p>
                  )}
                </>
              )}
            </CardContent>
          </Card>

          {isManualInvoice(invoice) && invoice.payments.length > 0 && (
            <Card>
              <CardHeader>
                <CardTitle>Payments</CardTitle>
              </CardHeader>
              <CardContent>
                <div className="overflow-x-auto">
                <table className="w-full min-w-[36rem] text-sm">
                  <thead>
                    <tr className="border-b text-left text-muted-foreground">
                      <th className="pb-2 font-normal">Date</th>
                      <th className="pb-2 font-normal">Method</th>
                      <th className="pb-2 font-normal">Paid by</th>
                      <th className="pb-2 font-normal">Applies to</th>
                      <th className="pb-2 text-right font-normal">Amount</th>
                      <th className="pb-2 text-right font-normal">Receipt</th>
                      {canEditPayments && <th className="pb-2" />}
                    </tr>
                  </thead>
                  <tbody>
                    {invoice.payments.map((payment) => (
                      <tr key={payment.id} className="border-b last:border-0">
                        <td className="py-2 pr-3 whitespace-nowrap">{formatCalendarDate(payment.paidAt)}</td>
                        <td className="py-2 pr-3 text-muted-foreground [overflow-wrap:anywhere]">
                          {payment.paymentMethod}
                          {payment.reference && <span className="block text-xs">{payment.reference}</span>}
                        </td>
                        <td className="py-2 pr-3 text-muted-foreground [overflow-wrap:anywhere]">{payment.payerName ?? "—"}</td>
                        <td className="py-2 pr-3 text-muted-foreground [overflow-wrap:anywhere]">{payment.lineItem?.description ?? "Whole invoice"}</td>
                        <td className="py-2 pr-3 text-right whitespace-nowrap tabular-nums">{formatMoney(payment.amount)}</td>
                        <td className="py-2">
                          {payment.receipt && !payment.receipt.storageKey ? (
                            <span className="text-xs text-destructive" title="The receipt PDF failed to generate — record the payment again">
                              Receipt failed
                            </span>
                          ) : payment.receipt ? (
                            <div className="flex flex-col items-end gap-1">
                              <div className="flex items-center gap-1.5">
                                <PdfPreviewDialog
                                  href={`/api/receipts/${payment.receipt.id}/pdf`}
                                  title={`Receipt ${displayReceiptNumber(payment.receipt)}`}
                                  size="xs"
                                  label="Preview"
                                />
                                <Button
                                  size="xs"
                                  variant="ghost"
                                  nativeButton={false}
                                  render={<a href={`/api/receipts/${payment.receipt.id}/pdf`} target="_blank" rel="noopener noreferrer" />}
                                >
                                  <Download className="size-3" /> {displayReceiptNumber(payment.receipt)}
                                </Button>
                                <SendReceiptDialog
                                  receiptId={payment.receipt.id}
                                  alreadySent={!!payment.receipt.sentAt}
                                  businessEmail={invoice.client.businessEmail}
                                  ownerEmail={invoice.client.owners[0]?.email ?? null}
                                />
                              </div>
                              {payment.receipt.sentAt && (
                                <span className="text-xs text-muted-foreground">
                                  Sent to {payment.receipt.sentTo} on {payment.receipt.sentAt.toLocaleDateString()}
                                </span>
                              )}
                            </div>
                          ) : (
                            <span className="block text-right text-xs whitespace-nowrap text-muted-foreground">No receipt</span>
                          )}
                        </td>
                        {canEditPayments && (
                          <td className="py-2 text-right">
                            <PaymentRowActions
                              paymentId={payment.id}
                              amount={payment.amount}
                              paidAt={payment.paidAt}
                              paymentMethod={payment.paymentMethod}
                              reference={payment.reference}
                              payerName={payment.payerName}
                              lineItemId={payment.lineItemId}
                              lineItems={invoice.lineItems.map((li) => ({ id: li.id, description: li.description }))}
                            />
                          </td>
                        )}
                      </tr>
                    ))}
                  </tbody>
                </table>
                </div>
              </CardContent>
            </Card>
          )}

          <Card>
            <CardHeader>
              <CardTitle>Attachments</CardTitle>
            </CardHeader>
            <CardContent className="space-y-3">
              {!isManualInvoice(invoice) && (
                <p className="text-xs text-muted-foreground">
                  This is an online invoice — Stripe sends its own email for it, which can&apos;t include these.
                  They&apos;re only ever emailed out if you use &quot;Send invoice PDF&quot;/&quot;Send receipt&quot;
                  on a manually-recorded invoice.
                </p>
              )}
              <InvoiceAttachments invoiceId={invoice.id} attachments={attachments} canEdit />
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>History</CardTitle>
            </CardHeader>
            <CardContent>
              <AuditLogPanel auditLog={auditLog} services={Object.fromEntries(clientServices.map((s) => [s.id, s.name]))} />
            </CardContent>
          </Card>
        </div>

        <div className="space-y-6">
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center justify-between gap-2">
                Details
                {invoice.careRecipient && (
                  <Badge
                    variant="secondary"
                    title="Bills a Care Recipient for their care — not the licensing Client directly"
                  >
                    Care Recipient Invoice
                  </Badge>
                )}
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-2 text-sm">
              {invoice.careRecipient && (
                <div className="flex justify-between gap-3">
                  <span className="shrink-0 text-muted-foreground">Care Recipient</span>
                  <Link href={`/clients/${invoice.client.id}`} className="min-w-0 text-right [overflow-wrap:anywhere] hover:underline">
                    {invoice.careRecipient.name}
                  </Link>
                </div>
              )}
              <div className="flex justify-between gap-3">
                <span className="shrink-0 text-muted-foreground">Client</span>
                <Link href={`/clients/${invoice.client.id}`} className="min-w-0 text-right [overflow-wrap:anywhere] hover:underline">
                  {invoice.client.businessName ?? invoice.client.name}
                </Link>
              </div>
              {owners && (
                <div className="flex justify-between gap-3">
                  <span className="shrink-0 text-muted-foreground" title="Printed on the invoice PDF">
                    Owner&apos;s Name
                  </span>
                  <span className="min-w-0 text-right [overflow-wrap:anywhere]">{owners}</span>
                </div>
              )}
              {serviceChoices.length > 0 && (
                <div className="flex items-center justify-between gap-3">
                  <span className="text-muted-foreground" title="Which of the client's services this counts toward">
                    Service
                  </span>
                  <InvoiceServicePicker
                    invoiceId={invoice.id}
                    services={serviceChoices.map((s) => ({ id: s.id, name: s.name }))}
                    value={invoice.clientServiceId}
                  />
                </div>
              )}
              {invoice.internalTag && (
                <div className="flex justify-between gap-3">
                  <span className="shrink-0 text-muted-foreground" title="Staff only — never shown to the client">
                    Internal Tag
                  </span>
                  <span className="min-w-0 text-right [overflow-wrap:anywhere]">{invoice.internalTag}</span>
                </div>
              )}
              <div className="flex justify-between gap-3">
                <span className="shrink-0 text-muted-foreground">Issued</span>
                <span>{formatCalendarDate(invoice.issueDate)}</span>
              </div>
              {invoice.careRecipient && (invoice.periodStart || invoice.periodEnd) && (
                <div className="flex justify-between gap-3">
                  <span className="shrink-0 text-muted-foreground">Service period</span>
                  <span className="min-w-0 text-right [overflow-wrap:anywhere]">
                    {invoice.periodStart ? formatCalendarDate(invoice.periodStart) : "—"} –{" "}
                    {invoice.periodEnd ? formatCalendarDate(invoice.periodEnd) : "—"}
                  </span>
                </div>
              )}
              <div className="flex justify-between gap-3">
                <span className="shrink-0 text-muted-foreground">Due</span>
                <span>{invoice.dueDate ? formatCalendarDate(invoice.dueDate) : "—"}</span>
              </div>
              {invoice.sentAt && (
                <div className="flex justify-between gap-3">
                  <span className="shrink-0 text-muted-foreground">Sent</span>
                  <span>{invoice.sentAt.toLocaleDateString()}</span>
                </div>
              )}
              {invoice.paidAt && (
                <div className="flex justify-between gap-3">
                  <span className="shrink-0 text-muted-foreground">{invoice.status === "PARTIALLY_PAID" ? "Last payment" : "Paid"}</span>
                  <span>{formatCalendarDate(invoice.paidAt)}</span>
                </div>
              )}
              {invoice.paymentMethod && (
                <div className="flex justify-between gap-3">
                  <span className="shrink-0 text-muted-foreground">Payment method</span>
                  <span className="min-w-0 text-right [overflow-wrap:anywhere]">{invoice.paymentMethod}</span>
                </div>
              )}
              {isManualInvoice(invoice) && (
                <div className="flex justify-between gap-3">
                  <span className="shrink-0 text-muted-foreground">Amount received</span>
                  <span className="min-w-0 text-right [overflow-wrap:anywhere]">
                    {formatMoney((invoice.amountPaid ?? 0))}
                    {invoice.status !== "PAID" && ` of ${formatMoney((invoice.total ?? 0))}`}
                  </span>
                </div>
              )}
              {isManualInvoice(invoice) && !invoice.careRecipient && (
                <div className="flex items-center justify-between gap-3">
                  <span className="shrink-0 text-muted-foreground">PDF layout</span>
                  <InvoiceTemplateSelect
                    invoiceId={invoice.id}
                    value={invoice.pdfTemplate}
                    profileTemplate={invoice.invoiceProfile?.invoiceTemplate ?? DEFAULT_PDF_TEMPLATE}
                  />
                </div>
              )}
              {isManualInvoice(invoice) && !invoice.careRecipient && (
                <label className="flex cursor-pointer items-center justify-between gap-3">
                  <span
                    className="shrink-0 text-muted-foreground"
                    title="Leaves the client's other unpaid invoices (the &quot;To be paid&quot; list) off the PDF, so it shows only what's on this invoice. New invoices for this client keep the last choice."
                  >
                    Only show this invoice on PDF
                  </span>
                  <InvoiceOpenInvoicesToggle invoiceId={invoice.id} value={invoice.showOpenInvoices} />
                </label>
              )}
              <div className="flex items-center justify-between gap-3">
                <span className="shrink-0 text-muted-foreground" title="Printed as &quot;Handled By&quot; on the invoice PDF">
                  Handled by
                </span>
                <InvoiceHandledByPicker
                  invoiceId={invoice.id}
                  users={handlerChoices.map((u) => ({ id: u.id, name: u.name }))}
                  value={handledBy.id}
                />
              </div>
              <div className="flex justify-between gap-3">
                <span className="shrink-0 text-muted-foreground">Created by</span>
                <span className="min-w-0 text-right [overflow-wrap:anywhere]">{invoice.createdBy.name}</span>
              </div>
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  );
}
