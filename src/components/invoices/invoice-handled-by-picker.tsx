"use client";

import { useState, useTransition } from "react";
import { toast } from "sonner";
import { setInvoiceHandledBy } from "@/lib/actions/invoices";
import { unexpectedErrorMessage } from "@/lib/action-result";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";

// The invoice page's "Handled by" row — printed as "Handled By" on the
// invoice PDF. Defaults to whoever created the invoice (see
// setInvoiceHandledBy).
export function InvoiceHandledByPicker({
  invoiceId,
  users,
  value,
}: {
  invoiceId: string;
  users: { id: string; name: string }[];
  value: string;
}) {
  const [current, setCurrent] = useState(value);
  const [isPending, startTransition] = useTransition();

  function change(next: string) {
    const previous = current;
    setCurrent(next);
    startTransition(async () => {
      try {
        const result = await setInvoiceHandledBy(invoiceId, next);
        if (!result.ok) {
          setCurrent(previous);
          toast.error(result.error);
        }
      } catch (error) {
        setCurrent(previous);
        toast.error(unexpectedErrorMessage(error, "Failed to change who handles this invoice"));
      }
    });
  }

  return (
    <Select
      items={Object.fromEntries(users.map((u) => [u.id, u.name]))}
      value={current}
      onValueChange={(v) => v && change(v)}
    >
      <SelectTrigger size="sm" className="h-7 max-w-[12rem]" disabled={isPending}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent align="end">
        {users.map((u) => (
          <SelectItem key={u.id} value={u.id}>
            {u.name}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
