"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { updateManualInvoiceDraft } from "@/lib/actions/invoices";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { InvoiceLineItemsEditor, emptyLineItem, todayDateInput, type LineItem } from "./invoice-line-items-editor";
import { dueNowAndUpcoming, formatCalendarDate, dayToDate } from "@/lib/invoice-format";
import { formatMoney } from "@/lib/money";

function toDateInputValue(date: Date | null) {
  if (!date) return "";
  return new Date(date).toISOString().slice(0, 10);
}

// Inline replacement for the read-only "Line items" card content — shown
// in place of it (not in a dialog) whenever the invoice still qualifies
// for editing, so there's no click-to-open step between landing on the
// page and changing something. See updateManualInvoiceDraft in
// src/lib/actions/invoices.ts for the exact gate/guard.
export function ManualInvoiceEditor({
  invoiceId,
  notes,
  internalTag,
  issueDate,
  dueDate,
  periodStart,
  periodEnd,
  lineItems,
  amountPaid = 0,
  payments = [],
  isCareRecipientInvoice = false,
}: {
  invoiceId: string;
  notes: string | null;
  internalTag: string | null;
  issueDate: Date;
  dueDate: Date | null;
  periodStart: Date | null;
  periodEnd: Date | null;
  lineItems: LineItem[];
  /** Already paid on this invoice — the balance shown is the total less this. */
  amountPaid?: number;
  /** Recorded payments, so each line's paid/due matches the PDF. */
  payments?: { amount: number; lineItemId: string | null }[];
  /** Shows the Service period fields — see Invoice.periodStart in
   * prisma/schema.prisma. */
  isCareRecipientInvoice?: boolean;
}) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [notesValue, setNotesValue] = useState(notes ?? "");
  const [internalTagValue, setInternalTagValue] = useState(internalTag ?? "");
  const [issueDateValue, setIssueDateValue] = useState(toDateInputValue(issueDate));
  const [dueDateValue, setDueDateValue] = useState(toDateInputValue(dueDate));
  const [periodStartValue, setPeriodStartValue] = useState(toDateInputValue(periodStart));
  const [periodEndValue, setPeriodEndValue] = useState(toDateInputValue(periodEnd));
  const [items, setItems] = useState<LineItem[]>(lineItems.length ? lineItems : [emptyLineItem()]);

  const subtotal = items.reduce((sum, li) => sum + li.quantity * li.unitPrice, 0);
  // A line dated after the due date (next month's retainer) is upcoming, not
  // owed now — same split as the PDF and the Upcoming payments view.
  const split = dueNowAndUpcoming(
    {
      status: "SENT",
      total: subtotal,
      amountPaid,
      issueDate: issueDateValue || todayDateInput(),
      dueDate: dueDateValue || null,
      lineItems: items.map((li) => ({ ...li, lineDate: li.lineDate || null })),
      payments,
    },
    todayDateInput()
  );

  function handleSave() {
    const cleanItems = items.filter((li) => li.description.trim().length > 0);
    if (cleanItems.length === 0) {
      toast.error("Add at least one line item");
      return;
    }
    startTransition(async () => {
      try {
        await updateManualInvoiceDraft(invoiceId, {
          notes: notesValue || undefined,
          internalTag: internalTagValue || undefined,
          issueDate: issueDateValue || undefined,
          dueDate: dueDateValue || undefined,
          periodStart: periodStartValue || undefined,
          periodEnd: periodEndValue || undefined,
          lineItems: cleanItems,
        });
        toast.success("Invoice updated");
        router.refresh();
      } catch (error) {
        toast.error(error instanceof Error ? error.message : "Failed to update invoice");
      }
    });
  }

  return (
    <div className="space-y-4">
      <InvoiceLineItemsEditor
        lineItems={items}
        onChange={setItems}
        quantityLabel="Hours"
        rateLabel="Rate"
        amountOnly={!isCareRecipientInvoice}
        showDate={!isCareRecipientInvoice}
      />
      {!isCareRecipientInvoice && (
        <p className="text-xs text-muted-foreground">
          A line dated after the due date (e.g. next month&apos;s retainer) is an upcoming payment, due on its own date.
        </p>
      )}

      <div className="grid sm:grid-cols-2 gap-4">
        <div className="space-y-1">
          <Label htmlFor="editIssueDate">Issue date</Label>
          <Input id="editIssueDate" type="date" value={issueDateValue} onChange={(e) => setIssueDateValue(e.target.value)} />
        </div>
        <div className="space-y-1">
          <Label htmlFor="editDueDate">Due date</Label>
          <Input id="editDueDate" type="date" value={dueDateValue} onChange={(e) => setDueDateValue(e.target.value)} />
        </div>
      </div>

      {isCareRecipientInvoice && (
        <div className="grid sm:grid-cols-2 gap-4">
          <div className="space-y-1">
            <Label htmlFor="editPeriodStart">Service period from</Label>
            <Input
              id="editPeriodStart"
              type="date"
              value={periodStartValue}
              onChange={(e) => setPeriodStartValue(e.target.value)}
            />
          </div>
          <div className="space-y-1">
            <Label htmlFor="editPeriodEnd">Service period to</Label>
            <Input id="editPeriodEnd" type="date" value={periodEndValue} onChange={(e) => setPeriodEndValue(e.target.value)} />
          </div>
        </div>
      )}

      <div className="space-y-1">
        <Label htmlFor="editNotes">Notes</Label>
        <Textarea
          id="editNotes"
          value={notesValue}
          onChange={(e) => setNotesValue(e.target.value)}
          placeholder="Optional note printed on the invoice"
        />
      </div>

      <div className="space-y-1">
        <Label htmlFor="editInternalTag">Internal Tag <span className="font-normal text-muted-foreground">(staff only — never shown to the client)</span></Label>
        <Input
          id="editInternalTag"
          value={internalTagValue}
          onChange={(e) => setInternalTagValue(e.target.value)}
          placeholder="e.g. referred by Sarah, rush job"
        />
      </div>

      <div className="space-y-1 rounded-lg bg-muted/50 px-3 py-2 text-sm">
        <div className="flex items-center justify-between">
          <span className="text-muted-foreground">Total (tax not calculated)</span>
          <span className="tabular-nums">{formatMoney(subtotal)}</span>
        </div>
        {amountPaid > 0 && (
          <div className="flex items-center justify-between">
            <span className="text-muted-foreground">Amount paid</span>
            <span className="tabular-nums">{formatMoney(amountPaid)}</span>
          </div>
        )}
        {split.upcoming > 0 && (
          <div className="flex items-center justify-between">
            <span className="text-muted-foreground">
              Upcoming (not yet due){split.nextUpcomingDay && <> · next {formatCalendarDate(dayToDate(split.nextUpcomingDay))}</>}
            </span>
            <span className="tabular-nums">{formatMoney(split.upcoming)}</span>
          </div>
        )}
        <div className="flex items-center justify-between font-medium">
          <span>{split.upcoming > 0 ? "Total amount due now" : "Total amount due"}</span>
          <span className="tabular-nums">{formatMoney(split.upcoming > 0 ? split.dueNow : Math.max(0, subtotal - amountPaid))}</span>
        </div>
      </div>

      <Button onClick={handleSave} loading={isPending}>
        {isPending ? "Saving..." : "Save changes"}
      </Button>
    </div>
  );
}
