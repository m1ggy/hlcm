"use client";

import { useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { setInvoiceShowOpenInvoices } from "@/lib/actions/invoices";
import { Checkbox } from "@/components/ui/checkbox";

// "Only show this invoice on PDF": ticked = the PDF leaves out the client's
// other open invoices (the "To be paid" list) and shows just this one.
// Stored inverted, as showOpenInvoices.
export function InvoiceOpenInvoicesToggle({ invoiceId, value }: { invoiceId: string; value: boolean }) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();

  function handleChange(next: boolean) {
    if (next === value) return;
    startTransition(async () => {
      try {
        await setInvoiceShowOpenInvoices(invoiceId, next);
        toast.success(next ? "The PDF lists the other open invoices again" : "The PDF now shows only this invoice");
        router.refresh();
      } catch (error) {
        toast.error(error instanceof Error ? error.message : "Failed to change the setting");
      }
    });
  }

  return (
    <Checkbox
      checked={!value}
      onCheckedChange={(checked) => handleChange(checked !== true)}
      disabled={isPending}
      aria-label="Only show this invoice on the PDF"
    />
  );
}
