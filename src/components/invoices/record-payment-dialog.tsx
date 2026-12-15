"use client";

import { useEffect, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { HandCoins } from "lucide-react";
import { createManualInvoice, getOnlyThisInvoiceDefault } from "@/lib/actions/invoices";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Checkbox } from "@/components/ui/checkbox";
import { Textarea } from "@/components/ui/textarea";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { SearchableSelect } from "@/components/ui/searchable-select";
import { InvoiceLineItemsEditor, emptyLineItem, type LineItem } from "./invoice-line-items-editor";
import { PaidItemsEditor, paidItemInput, paidItemProblem, type PaidItem } from "./paid-items-editor";
import { UnbilledTaskTimeSection } from "./unbilled-task-time-section";
import { ServiceSelect, NO_SERVICE, type ServiceOption } from "@/components/clients/service-select";
import { formatMoney } from "@/lib/money";
import { unexpectedErrorMessage } from "@/lib/action-result";

// One combobox covers "just a client, no case" and "this specific case" —
// prefixing the key is simpler than a parallel id/type pair to carry
// through state. Billing a Care Recipient is a separate flow entirely —
// see CareRecipientInvoiceForm/NewCareRecipientInvoiceDialog, the other
// option on NewInvoiceMenu — this dialog is purely the licensing-Client
// manual invoice flow.
const CLIENT_PREFIX = "client:";
const CASE_PREFIX = "case:";

type ClientOption = { id: string; name: string };
type ApplicationOption = { id: string; name: string; clientId: string };
type ProfileOption = { id: string; name: string };
type TaskTimeBilling = { lineItems: LineItem[]; taskTimeEntryIds: string[] };

const EMPTY_TASK_TIME_BILLING: TaskTimeBilling = { lineItems: [], taskTimeEntryIds: [] };

function todayInputValue() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

// The main way to bill a client without an online payment link — no draft,
// no Send step. Creates the invoice unpaid (awaiting
// payment); recording money against it is a separate step from the
// invoice's own page (Record payment / Record additional payment), same
// action whether that happens today or weeks from now.
export function RecordPaymentDialog({
  clients,
  applications,
  profiles,
  services = [],
  defaultClientId,
  defaultServiceId,
  open: controlledOpen,
  onOpenChange: setControlledOpen,
}: {
  clients: ClientOption[];
  applications: ApplicationOption[];
  profiles: ProfileOption[];
  services?: ServiceOption[];
  /** Pre-picks the client/service — the service page's "Add invoice". */
  defaultClientId?: string;
  defaultServiceId?: string;
  /** Omit both for a self-contained dialog with its own trigger button
   * (the default). Pass both to drive it from elsewhere instead — see
   * NewInvoiceMenu. */
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
}) {
  const router = useRouter();
  const [uncontrolledOpen, setUncontrolledOpen] = useState(false);
  const isControlled = controlledOpen !== undefined;
  const open = isControlled ? controlledOpen : uncontrolledOpen;
  const setOpen = isControlled ? setControlledOpen! : setUncontrolledOpen;
  const [isPending, startTransition] = useTransition();
  const initialSelection = () => {
    const id = defaultClientId ?? clients[0]?.id;
    return id ? `${CLIENT_PREFIX}${id}` : "";
  };
  const [selection, setSelection] = useState(initialSelection);
  const [taskTimeBilling, setTaskTimeBilling] = useState<TaskTimeBilling>(EMPTY_TASK_TIME_BILLING);
  const [serviceId, setServiceId] = useState(defaultServiceId ?? NO_SERVICE);
  // profiles[0] is always the default — see listInvoiceProfiles' ordering
  // (isDefault desc) in src/lib/invoice-profiles.ts.
  const [profileId, setProfileId] = useState(profiles[0]?.id ?? "");
  const [invoiceNumber, setInvoiceNumber] = useState("");
  const [issueDate, setIssueDate] = useState(todayInputValue());
  const [dueDate, setDueDate] = useState("");
  const [lineItems, setLineItems] = useState([emptyLineItem()]);
  const [notes, setNotes] = useState("");
  const [internalTag, setInternalTag] = useState("");
  const [paidItems, setPaidItems] = useState<PaidItem[]>([]);
  const [onlyThisInvoice, setOnlyThisInvoice] = useState(false);

  const selectedCase = selection.startsWith(CASE_PREFIX)
    ? applications.find((a) => a.id === selection.slice(CASE_PREFIX.length))
    : undefined;
  const clientId = selectedCase ? selectedCase.clientId : selection.slice(CLIENT_PREFIX.length);
  const applicationId = selectedCase?.id;

  const clientNameById = new Map(clients.map((c) => [c.id, c.name]));
  const selectionItems: Record<string, string> = {
    ...Object.fromEntries(clients.map((c) => [`${CLIENT_PREFIX}${c.id}`, c.name])),
    ...Object.fromEntries(
      applications.map((a) => [`${CASE_PREFIX}${a.id}`, `${a.name} — ${clientNameById.get(a.clientId) ?? "Unknown client"}`])
    ),
  };

  // Starts as the client's last choice; ticking it here overrides that.
  useEffect(() => {
    if (!clientId) return;
    let cancelled = false;
    getOnlyThisInvoiceDefault(clientId, profileId || undefined)
      .then((v) => !cancelled && setOnlyThisInvoice(v))
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [clientId, profileId]);

  const taskTimeSubtotal = taskTimeBilling.lineItems.reduce((sum, li) => sum + li.quantity * li.unitPrice, 0);
  const manualSubtotal = lineItems.reduce((sum, li) => sum + li.quantity * li.unitPrice, 0);
  const paidSubtotal = paidItems.reduce((sum, p) => sum + (Number(p.amount) || 0), 0);
  const subtotal = taskTimeSubtotal + manualSubtotal + paidSubtotal;

  function reset() {
    setSelection(initialSelection());
    setServiceId(defaultServiceId ?? NO_SERVICE);
    setTaskTimeBilling(EMPTY_TASK_TIME_BILLING);
    setProfileId(profiles[0]?.id ?? "");
    setInvoiceNumber("");
    setIssueDate(todayInputValue());
    setDueDate("");
    setLineItems([emptyLineItem()]);
    setNotes("");
    setInternalTag("");
    setPaidItems([]);
    setOnlyThisInvoice(false);
  }

  function handleSubmit() {
    if (!clientId) {
      toast.error("Pick a client or case");
      return;
    }
    const manualItems = lineItems.filter((li) => li.description.trim().length > 0);
    const allItems = [...taskTimeBilling.lineItems, ...manualItems];
    if (allItems.length === 0 && paidItems.length === 0) {
      toast.error("Add at least one line item");
      return;
    }
    const paidProblem = paidItems.map(paidItemProblem).find(Boolean);
    if (paidProblem) {
      toast.error(paidProblem);
      return;
    }

    startTransition(async () => {
      try {
        const result = await createManualInvoice({
          clientId,
          applicationId,
          taskTimeEntryIds: taskTimeBilling.taskTimeEntryIds.length ? taskTimeBilling.taskTimeEntryIds : undefined,
          clientServiceId: serviceId === NO_SERVICE ? undefined : serviceId,
          invoiceProfileId: profileId || undefined,
          invoiceNumber: invoiceNumber.trim() || undefined,
          issueDate: issueDate || undefined,
          dueDate: dueDate || undefined,
          notes: notes || undefined,
          internalTag: internalTag || undefined,
          onlyThisInvoice,
          lineItems: allItems,
          paidItems: paidItems.length ? paidItems.map(paidItemInput) : undefined,
        });
        if (!result.ok) {
          toast.error(result.error);
          return;
        }
        toast.success("Invoice created");
        setOpen(false);
        reset();
        router.refresh();
      } catch (error) {
        toast.error(unexpectedErrorMessage(error, "Couldn't create the invoice. Please try again."));
      }
    });
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (!next) reset();
      }}
    >
      {!isControlled && (
        <DialogTrigger render={<Button variant="outline"><HandCoins className="size-3.5" /> New Manual Invoice</Button>} />
      )}
      <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>New invoice</DialogTitle>
        </DialogHeader>
        <div className="space-y-4">
          <p className="text-xs text-muted-foreground">
            For billing without an online payment link — no draft, no Send step. Created as awaiting payment;
            record what the client actually pays from the invoice&apos;s own page, whenever it comes in. Billing a
            Care Recipient? Pick &quot;Care Recipient&quot; from the New invoice menu instead — it prices by logged
            visits or a day-rate range rather than a plain description/hours line.
          </p>

          <div className="space-y-1">
            <Label>Client / case</Label>
            <SearchableSelect
              items={selectionItems}
              value={selection || null}
              onValueChange={(v) => {
                setSelection(v ?? selection);
                setServiceId(NO_SERVICE);
              }}
              searchPlaceholder="Search clients or cases..."
            />
          </div>

          {selectedCase && (
            <UnbilledTaskTimeSection
              key={selectedCase.id}
              applicationId={selectedCase.id}
              onSelectionChange={setTaskTimeBilling}
            />
          )}
          <ServiceSelect services={services} clientId={clientId} value={serviceId} onValueChange={setServiceId} />

          {profiles.length > 1 && (
            <div className="space-y-1">
              <Label>Bill as</Label>
              <SearchableSelect
                items={Object.fromEntries(profiles.map((p) => [p.id, p.name]))}
                value={profileId || null}
                onValueChange={(v) => setProfileId(v ?? profileId)}
                searchPlaceholder="Search profiles..."
              />
            </div>
          )}

          <div className="grid sm:grid-cols-3 gap-4">
            <div className="space-y-1">
              <Label htmlFor="invoiceNumber">Invoice number (optional)</Label>
              <Input
                id="invoiceNumber"
                value={invoiceNumber}
                onChange={(e) => setInvoiceNumber(e.target.value)}
                placeholder="Leave blank for DRAFT-00007"
              />
            </div>
            <div className="space-y-1">
              <Label htmlFor="issueDate">Issue date</Label>
              <Input id="issueDate" type="date" value={issueDate} onChange={(e) => setIssueDate(e.target.value)} />
            </div>
            <div className="space-y-1">
              <Label htmlFor="dueDate">Due date (optional)</Label>
              <Input id="dueDate" type="date" value={dueDate} onChange={(e) => setDueDate(e.target.value)} />
            </div>
          </div>

          <InvoiceLineItemsEditor lineItems={lineItems} onChange={setLineItems} amountOnly showDate />

          <PaidItemsEditor items={paidItems} onChange={setPaidItems} />

          <div className="space-y-1">
            <Label htmlFor="notes">Notes</Label>
            <Textarea id="notes" value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Optional note printed on the invoice" />
          </div>

          <label className="flex cursor-pointer items-start gap-2 text-sm">
            <Checkbox className="mt-0.5" checked={onlyThisInvoice} onCheckedChange={(c) => setOnlyThisInvoice(c === true)} />
            <span>
              Only show this invoice on PDF
              <span className="block text-xs text-muted-foreground">
                Leaves the client&apos;s other unpaid invoices (the &quot;To be paid&quot; list) off the PDF.
              </span>
            </span>
          </label>

          <div className="space-y-1">
            <Label htmlFor="internalTag">Internal Tag <span className="font-normal text-muted-foreground">(staff only — never shown to the client)</span></Label>
            <Input
              id="internalTag"
              value={internalTag}
              onChange={(e) => setInternalTag(e.target.value)}
              placeholder="e.g. referred by Sarah, rush job"
            />
          </div>

          <div className="space-y-1 rounded-lg bg-muted/50 px-3 py-2 text-sm">
            <div className="flex items-center justify-between">
              <span className="text-muted-foreground">Total (tax not calculated)</span>
              <span className="tabular-nums">{formatMoney(subtotal)}</span>
            </div>
            {paidSubtotal > 0 && (
              <div className="flex items-center justify-between">
                <span className="text-muted-foreground">Already paid</span>
                <span className="tabular-nums">{formatMoney(paidSubtotal)}</span>
              </div>
            )}
            <div className="flex items-center justify-between font-medium">
              <span>Total amount due</span>
              <span className="tabular-nums">{formatMoney(Math.max(0, subtotal - paidSubtotal))}</span>
            </div>
          </div>

          <Button onClick={handleSubmit} className="w-full" loading={isPending}>
            {isPending ? "Creating..." : "Create invoice"}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
