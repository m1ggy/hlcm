"use server";

import { z } from "zod";
import { revalidatePath } from "next/cache";
import { db, type TenantTx } from "@/lib/db";
import { requireRole } from "@/lib/rbac";
import { recordAudit } from "@/lib/audit";
import { friendlyPrismaError } from "@/lib/prisma-errors";
import { sendEmail, renderEmailLayout, getEmailBranding } from "@/lib/email";
import { generateCareRecipientInvoicePdf } from "@/lib/care-recipient-invoice-pdf";
import { loadToBePaid } from "@/lib/invoice-to-be-paid";
import { renderInvoicePdf, renderReceiptPdf, profilePdfFields } from "@/lib/pdf-templates";
import { resolvePdfTemplate } from "@/lib/pdf-templates/options";
import { saveBuffer, readStoredFile, deleteStoredFile } from "@/lib/storage";
import { getInvoiceProfile, getDefaultInvoiceProfile, getInvoiceLogo, parseCcEmails } from "@/lib/invoice-profiles";
import { displayInvoiceNumber, displayReceiptNumber, dueNowAndUpcoming, formatCalendarDate } from "@/lib/invoice-format";
import { DEFAULT_TIMEZONE, toDateInputValue } from "@/lib/time-entries";
import {
  MANAGE_ROLES,
  invoiceInclude,
  lineItemSchema,
  structuredLineItemSchema,
  toStructuredLineItemData,
  subtotalOf,
  friendlyInvoiceNumberError,
  isManual,
  paidItemSchema,
  type PaidItemInput,
} from "@/lib/invoice-shared";
import { computeOutstandingAccountBalance } from "@/lib/actions/care-recipient-invoices";
import {
  createCustomer,
  createDraftInvoice,
  createInvoiceItem,
  finalizeInvoice,
  sendInvoice as sendInvoiceRemote,
  voidInvoiceRemote,
  payInvoiceOutOfBand,
  retrieveInvoice,
  listInvoiceLines,
  retrieveCustomer,
  updateCustomerEmail,
  findCustomersByEmail,
  listCustomerInvoices,
} from "@/lib/stripe";
import type { $Enums, Prisma } from "@/generated/prisma/client";
import { summarizeByService, type ServiceMoney } from "@/lib/service-financials";
import { NO_PROFILE, type ClientMoney } from "@/lib/client-list-filters";
import { resolveClientServiceId } from "@/lib/client-services";
import { toActionResult } from "@/lib/action-result";
import { formatMoney } from "@/lib/money";
import { UserFacingError } from "@/lib/user-facing-error";
import { findInvalidEmail, invalidEmailMessage, splitEmailList } from "@/lib/email-list";

export async function listInvoices(filters?: {
  status?: $Enums.InvoiceStatus;
  clientId?: string;
  careRecipientId?: string;
  clientServiceId?: string;
}) {
  await requireRole(MANAGE_ROLES);

  return db.invoice.findMany({
    where: {
      status: filters?.status,
      clientId: filters?.clientId || undefined,
      careRecipientId: filters?.careRecipientId || undefined,
      clientServiceId: filters?.clientServiceId || undefined,
    },
    include: invoiceInclude,
    orderBy: { createdAt: "desc" },
  });
}

// Invoiced / received / outstanding per client id for the Clients list —
// the same math as the client page's totals (summarizeByService in
// src/lib/service-financials.ts), including service adjustments — plus the
// invoices split by invoice profile, behind the list's profile filter.
export async function listMoneyByClient(): Promise<Record<string, ClientMoney>> {
  await requireRole(MANAGE_ROLES);
  const [invoices, adjustments] = await Promise.all([
    db.invoice.findMany({
      where: { status: { in: ["SENT", "PARTIALLY_PAID", "PAID", "OVERDUE"] } },
      select: { clientId: true, clientServiceId: true, invoiceProfileId: true, status: true, total: true, amountPaid: true },
    }),
    db.serviceAdjustment.findMany({
      select: { amount: true, clientServiceId: true, clientService: { select: { clientId: true } } },
    }),
  ]);
  const clientIds = new Set([...invoices.map((i) => i.clientId), ...adjustments.map((a) => a.clientService.clientId)]);
  const byClient: Record<string, ClientMoney> = {};
  for (const clientId of clientIds) {
    const ownInvoices = invoices.filter((i) => i.clientId === clientId);
    const own = adjustments.filter((a) => a.clientService.clientId === clientId);
    const byProfile: Record<string, ServiceMoney> = {};
    for (const profileId of new Set(ownInvoices.map((i) => i.invoiceProfileId ?? NO_PROFILE))) {
      byProfile[profileId] = summarizeByService(
        ownInvoices.filter((i) => (i.invoiceProfileId ?? NO_PROFILE) === profileId),
        []
      ).total;
    }
    byClient[clientId] = {
      total: summarizeByService(ownInvoices, [...new Set(own.map((a) => a.clientServiceId))], own).total,
      byProfile,
    };
  }
  return byClient;
}

// Files an invoice under one of its client's services (or back to General
// with ""). Allowed at any status, Stripe-bound or manual: it's an internal
// label for the client's per-service totals — never printed on the PDF,
// emailed, or sent to Stripe.
export async function setInvoiceService(id: string, clientServiceId: string) {
  return toActionResult(async () => {
    const session = await requireRole(MANAGE_ROLES);
    const before = await db.invoice.findUniqueOrThrow({ where: { id } });
    const next = await resolveClientServiceId(clientServiceId, before.clientId);
    if (next === before.clientServiceId) return;

    const invoice = await db.invoice.update({ where: { id }, data: { clientServiceId: next } });
    await recordAudit({
      entityType: "Invoice",
      entityId: id,
      action: "update",
      actorId: session.user.id,
      field: "clientServiceId",
      oldValue: before.clientServiceId,
      newValue: next,
    });

    revalidatePath("/invoices");
    revalidatePath(`/invoices/${id}`);
    revalidatePath(`/clients/${invoice.clientId}`);
  });
}

// The invoice page's "Handled by" row — who prints as "Handled By" on the
// PDF. Editable at any status; picking the creator again stores null (the
// default), so the field only ever holds a real override.
export async function setInvoiceHandledBy(id: string, userId: string) {
  return toActionResult(async () => {
    const session = await requireRole(MANAGE_ROLES);
    const before = await db.invoice.findUniqueOrThrow({
      where: { id },
      include: { createdBy: { select: { name: true } }, handledBy: { select: { name: true } } },
    });
    const user = await db.user.findFirst({ where: { id: userId, active: true }, select: { id: true, name: true } });
    if (!user) throw new UserFacingError("That user isn't available");
    const next = user.id === before.createdById ? null : user.id;
    if (next === before.handledById) return;

    const invoice = await db.invoice.update({
      where: { id },
      // The PDF changes, so a copy already emailed is now out of date.
      data: { handledById: next, editedAfterSendAt: before.lastSentAt ? new Date() : undefined },
    });
    await recordAudit({
      entityType: "Invoice",
      entityId: id,
      action: "update",
      actorId: session.user.id,
      field: "handledBy",
      oldValue: (before.handledBy ?? before.createdBy).name,
      newValue: user.name,
    });

    revalidatePath("/invoices");
    revalidatePath(`/invoices/${id}`);
    revalidatePath(`/clients/${invoice.clientId}`);
  });
}

export async function getInvoice(id: string) {
  await requireRole(MANAGE_ROLES);
  return db.invoice.findUniqueOrThrow({ where: { id }, include: invoiceInclude });
}

// A receipt's own PDF is generated once, at payment time, and its bytes
// never change afterward (see addManualPayment) — so unlike getInvoice's
// PDF, which is regenerated live from the invoice's current state every
// time, the download route for this just streams the stored file back.
export async function getReceipt(id: string) {
  await requireRole(MANAGE_ROLES);
  return db.receipt.findUniqueOrThrow({
    where: { id },
    include: { payment: true, invoice: { include: invoiceInclude } },
  });
}

export async function getInvoiceAuditLog(invoiceId: string) {
  await requireRole(MANAGE_ROLES);
  return db.auditLog.findMany({
    where: { entityType: "Invoice", entityId: invoiceId },
    include: { actor: { select: { name: true } } },
    orderBy: { createdAt: "desc" },
  });
}

const invoiceInputSchema = z.object({
  clientId: z.string().min(1),
  applicationId: z.string().optional(),
  // Omitted = General on create, "leave as is" on update (the invoice page's
  // own Service picker is how it's changed later — see setInvoiceService).
  clientServiceId: z.string().optional(),
  dueDate: z.string().optional(),
  notes: z.string().optional(),
  internalTag: z.string().optional(),
  lineItems: z.array(lineItemSchema).min(1, "At least one line item is required"),
});

export async function createInvoice(input: z.input<typeof invoiceInputSchema>) {
  const session = await requireRole(MANAGE_ROLES);
  const parsed = invoiceInputSchema.parse(input);
  const clientServiceId = await resolveClientServiceId(parsed.clientServiceId, parsed.clientId);

  const invoice = await db.invoice.create({
    data: {
      clientId: parsed.clientId,
      applicationId: parsed.applicationId || undefined,
      clientServiceId,
      dueDate: parsed.dueDate ? new Date(parsed.dueDate) : undefined,
      notes: parsed.notes,
      internalTag: parsed.internalTag,
      total: subtotalOf(parsed.lineItems),
      createdById: session.user.id,
      lineItems: {
        create: parsed.lineItems.map((li, index) => ({ ...li, sortOrder: index })),
      },
    },
    include: invoiceInclude,
  });

  await recordAudit({ entityType: "Invoice", entityId: invoice.id, action: "create", actorId: session.user.id });

  revalidatePath("/invoices");
  return invoice;
}

export async function updateInvoice(id: string, input: z.input<typeof invoiceInputSchema>) {
  const session = await requireRole(MANAGE_ROLES);
  const parsed = invoiceInputSchema.parse(input);

  const before = await db.invoice.findUniqueOrThrow({ where: { id } });
  if (before.status !== "DRAFT") throw new Error("Only draft invoices can be edited");
  // A service belongs to one client — moving the invoice to another client
  // drops a service link that no longer applies.
  const clientServiceId =
    parsed.clientServiceId !== undefined
      ? await resolveClientServiceId(parsed.clientServiceId, parsed.clientId)
      : before.clientId === parsed.clientId
        ? undefined
        : null;

  const invoice = await db.$transaction(async (tx) => {
    await tx.invoiceLineItem.deleteMany({ where: { invoiceId: id } });
    return tx.invoice.update({
      where: { id },
      data: {
        clientId: parsed.clientId,
        applicationId: parsed.applicationId || null,
        clientServiceId,
        dueDate: parsed.dueDate ? new Date(parsed.dueDate) : null,
        notes: parsed.notes,
        internalTag: parsed.internalTag,
        total: subtotalOf(parsed.lineItems),
        lineItems: {
          create: parsed.lineItems.map((li, index) => ({ ...li, sortOrder: index })),
        },
      },
      include: invoiceInclude,
    });
  });

  await recordAudit({ entityType: "Invoice", entityId: id, action: "update", actorId: session.user.id });

  revalidatePath("/invoices");
  revalidatePath(`/invoices/${id}`);
  return invoice;
}

export async function deleteInvoice(id: string) {
  const session = await requireRole(MANAGE_ROLES);
  const invoice = await db.invoice.findUniqueOrThrow({ where: { id } });
  // An imported row is deletable regardless of status — it's just a local
  // mirror of an invoice that already fully exists in Stripe (see
  // importStripeInvoice below), so removing it never touches Stripe itself
  // and just clears the way to re-import if the wrong one got picked.
  if (invoice.status !== "DRAFT" && !invoice.importedAt) {
    throw new Error("Only draft invoices can be deleted");
  }

  await db.invoice
    .delete({ where: { id } })
    .catch((e) => friendlyPrismaError(e, { notFoundMessage: "That invoice is already gone — someone else may have just deleted it" }));
  await recordAudit({ entityType: "Invoice", entityId: id, action: "delete", actorId: session.user.id });

  revalidatePath("/invoices");
}

export async function voidInvoice(id: string) {
  const session = await requireRole(MANAGE_ROLES);
  const before = await db.invoice.findUniqueOrThrow({ where: { id } });
  if (before.status === "PAID") throw new Error("A paid invoice can't be voided");

  if (before.stripeInvoiceId) await voidInvoiceRemote(before.stripeInvoiceId);
  // A typed invoiceNumber is @unique regardless of status — clearing it here
  // frees it up for reuse on a future invoice instead of silently sitting on
  // a voided one forever (see friendlyInvoiceNumberError below for what
  // happens when it isn't freed and someone types the same number again).
  await db.invoice.update({ where: { id }, data: { status: "VOID", invoiceNumber: null } });
  // No `field` here — see the "void" case in formatEventDescription
  // (src/lib/audit-format.ts): this used to conditionally set
  // field: "invoiceNumber", which routed it through the generic "X changed
  // from A to B" template with an unlabeled raw field name instead of a
  // proper sentence.
  await recordAudit({
    entityType: "Invoice",
    entityId: id,
    action: "void",
    actorId: session.user.id,
    oldValue: before.invoiceNumber || undefined,
  });

  revalidatePath("/invoices");
  revalidatePath(`/invoices/${id}`);
}

/**
 * Voids a manually-recorded invoice that already has money against it —
 * PAID or PARTIALLY_PAID, the two statuses voidInvoice itself refuses.
 * Meant for a test/sample invoice that shouldn't have counted at all.
 * Resets the invoice back to a clean VOID/zero state, but deliberately
 * leaves its Payment/Receipt rows alone — they keep showing on the
 * invoice's Payments card afterward, as history, even though the invoice
 * itself no longer counts them. Refuses a Stripe-bound invoice: real money
 * moved there needs an actual refund, not a status flip.
 */
export async function voidInvoiceWithPayments(id: string) {
  const session = await requireRole(MANAGE_ROLES);
  const before = await db.invoice.findUniqueOrThrow({ where: { id } });
  if (!isManual(before)) {
    throw new Error("Only manually-recorded invoices can be voided this way — a Stripe-paid invoice needs a refund instead");
  }
  if (before.status !== "PAID" && before.status !== "PARTIALLY_PAID") {
    throw new Error("This invoice has no payments recorded — use the regular Void instead");
  }

  // Same reasoning as voidInvoice above — invoiceNumber is @unique
  // regardless of status, so it's freed up for reuse here too.
  await db.invoice.update({
    where: { id },
    data: { status: "VOID", amountPaid: 0, paidAt: null, paymentMethod: null, invoiceNumber: null },
  });

  await recordAudit({
    entityType: "Invoice",
    entityId: id,
    action: "void_with_payments",
    actorId: session.user.id,
    oldValue: `${before.status}, ${formatMoney((before.amountPaid ?? 0))} recorded${before.invoiceNumber ? `, #${before.invoiceNumber}` : ""}`,
  });

  revalidatePath("/invoices");
  revalidatePath(`/invoices/${id}`);
}

// Manual override for a payment collected outside Stripe (check/cash).
// Still tells Stripe about it (paid_out_of_band) so Stripe's own invoice
// stays accurate — the webhook's invoice.paid handler will also fire and
// no-op since we update here first.
export async function markInvoicePaid(id: string) {
  const session = await requireRole(MANAGE_ROLES);
  const before = await db.invoice.findUniqueOrThrow({ where: { id } });
  if (before.status === "PAID") return;
  if (isManual(before)) throw new Error("Use 'Record payment' for a manually-recorded invoice");

  if (before.stripeInvoiceId) await payInvoiceOutOfBand(before.stripeInvoiceId);
  await db.invoice.update({ where: { id }, data: { status: "PAID", paidAt: new Date() } });
  await recordAudit({ entityType: "Invoice", entityId: id, action: "mark_paid", actorId: session.user.id });

  revalidatePath("/invoices");
  revalidatePath(`/invoices/${id}`);
}

const createManualInvoiceSchema = z.object({
  clientId: z.string().min(1),
  applicationId: z.string().optional(),
  clientServiceId: z.string().optional(),
  invoiceProfileId: z.string().optional(),
  invoiceNumber: z.string().optional(),
  issueDate: z.string().optional(),
  dueDate: z.string().optional(),
  notes: z.string().optional(),
  internalTag: z.string().optional(),
  // "Only show this invoice on PDF" (Invoice.showOpenInvoices, inverted).
  // Omitted = the client's latest invoice's choice.
  onlyThisInvoice: z.boolean().optional(),
  // May be empty when the invoice starts with only paid items (below).
  lineItems: z.array(lineItemSchema),
  // Items already paid when the invoice is made (a downpayment): each adds
  // a line plus a payment for its full amount — see addPaidLineItem.
  paidItems: z.array(paidItemSchema).optional(),
  // Case-work hours tracked on the Application's own Tasks (see
  // TaskTimeEntry, src/lib/actions/task-time-entries.ts), billed through
  // this invoice's applicationId — see UnbilledTaskTimeSection. Orthogonal
  // to Care Recipient billing (that's createCareRecipientInvoice's own
  // flow, in src/lib/actions/care-recipient-invoices.ts), since tracked
  // task time bills a case, not a recipient.
  taskTimeEntryIds: z.array(z.string()).optional(),
});

// The main way to bill a licensing Client outside Stripe entirely — no
// draft, no Send, no card payment page. Always created unpaid (status
// SENT, exactly like a Stripe invoice right after Send — nothing left to
// do but wait for payment); recording money against it is a separate step
// (addManualPayment below), whether that happens the same day or weeks
// later. Care Recipient billing is a separate flow — see
// createCareRecipientInvoice in src/lib/actions/care-recipient-invoices.ts
// — this action never tags a careRecipientId.
// Returns a result rather than throwing, so a duplicate invoice number or a
// visit someone else just billed reaches the user as a readable message.
export async function createManualInvoice(input: z.input<typeof createManualInvoiceSchema>) {
  return toActionResult(async () => {
    const invoice = await createManualInvoiceImpl(input);
    return { id: invoice.id };
  });
}

async function createManualInvoiceImpl(input: z.input<typeof createManualInvoiceSchema>) {
  const session = await requireRole(MANAGE_ROLES);
  const parsed = createManualInvoiceSchema.parse(input);
  const paidItems = parsed.paidItems ?? [];
  if (parsed.lineItems.length + paidItems.length === 0) throw new UserFacingError("Add at least one line item");
  const paidTotal = paidItems.reduce((sum, p) => sum + p.amount, 0);
  const total = subtotalOf(parsed.lineItems) + paidTotal;

  // Resolved server-side rather than left null — every manual invoice
  // should have a definite billing identity, even if the dialog somehow
  // submitted without picking one.
  const profileId = parsed.invoiceProfileId || (await getDefaultInvoiceProfile())?.id;
  const clientServiceId = await resolveClientServiceId(parsed.clientServiceId, parsed.clientId);

  // Race-safety against double-billing the same tracked time (e.g. two
  // staff opening the same case's invoice dialog at once), not just a
  // client-side check — scoped through the Application's own Tasks. See
  // listUnbilledTaskTime in src/lib/actions/task-time-entries.ts.
  if (parsed.taskTimeEntryIds?.length) {
    if (!parsed.applicationId) throw new UserFacingError("Tracked time can only be billed alongside a case");
    const billableCount = await db.taskTimeEntry.count({
      where: { id: { in: parsed.taskTimeEntryIds }, task: { applicationId: parsed.applicationId }, billedInvoiceId: null },
    });
    if (billableCount !== parsed.taskTimeEntryIds.length) {
      throw new UserFacingError("One or more of those time entries is no longer available to bill — someone else may have just billed it");
    }
  }

  const showOpenInvoices =
    parsed.onlyThisInvoice !== undefined ? !parsed.onlyThisInvoice : await clientShowsOpenInvoices(parsed.clientId, profileId ?? null);

  const { invoice, paid } = await db
    .$transaction(async (tx) => {
      let created = await tx.invoice.create({
        data: {
          showOpenInvoices,
          clientId: parsed.clientId,
          applicationId: parsed.applicationId || undefined,
          clientServiceId,
          invoiceProfileId: profileId,
          invoiceNumber: parsed.invoiceNumber || undefined,
          issueDate: parsed.issueDate ? new Date(parsed.issueDate) : undefined,
          dueDate: parsed.dueDate ? new Date(parsed.dueDate) : undefined,
          notes: parsed.notes,
          internalTag: parsed.internalTag,
          status: "SENT",
          total,
          taxAmount: 0,
          createdById: session.user.id,
          lineItems: {
            // A line typed without a date takes the invoice's issue date.
            create: parsed.lineItems.map((li, index) => ({
              ...li,
              lineDate: li.lineDate ?? (parsed.issueDate ? new Date(parsed.issueDate) : new Date()),
              sortOrder: index,
            })),
          },
        },
        include: invoiceInclude,
      });

      if (parsed.taskTimeEntryIds?.length) {
        await tx.taskTimeEntry.updateMany({
          where: { id: { in: parsed.taskTimeEntryIds } },
          data: { billedInvoiceId: created.id },
        });
      }

      const paid = [];
      for (const [index, item] of paidItems.entries()) {
        paid.push(await createPaidItemRows(tx, created.id, item, parsed.lineItems.length + index, session.user.id));
      }
      if (paid.length) {
        const latest = [...paid].sort((a, b) => b.payment.paidAt.getTime() - a.payment.paidAt.getTime())[0].payment;
        created = await tx.invoice.update({
          where: { id: created.id },
          data: {
            amountPaid: paidTotal,
            status: paidTotal >= total ? "PAID" : "PARTIALLY_PAID",
            paidAt: latest.paidAt,
            paymentMethod: latest.paymentMethod,
          },
          include: invoiceInclude,
        });
      }

      return { invoice: created, paid };
    })
    .catch(friendlyInvoiceNumberError);

  await recordAudit({ entityType: "Invoice", entityId: invoice.id, action: "create_manual", actorId: session.user.id });
  for (const p of paid) {
    await recordAudit({
      entityType: "Invoice",
      entityId: invoice.id,
      action: "add_paid_item",
      actorId: session.user.id,
      newValue: `"${p.line.description}" ${formatMoney(p.payment.amount)}, paid ${p.payment.paymentMethod}`,
    });
    await storeReceiptPdf(invoice, p.payment, p.receipt, p.line.description);
  }

  revalidatePath("/invoices");
  return invoice;
}

const updateManualInvoiceDraftSchema = z.object({
  notes: z.string().optional(),
  internalTag: z.string().optional(),
  issueDate: z.string().optional(),
  dueDate: z.string().optional(),
  // Care Recipient invoices only (see Invoice.periodStart in
  // prisma/schema.prisma) — harmless no-op for a plain manual invoice,
  // whose editor never shows these fields.
  periodStart: z.string().optional(),
  periodEnd: z.string().optional(),
  // structuredLineItemSchema, not the plain lineItemSchema — this action
  // is also how a Care Recipient invoice's line items get edited (see
  // ManualInvoiceEditor's isCareRecipientInvoice prop), and those carry
  // kind/visitDate/visitStart/visitEnd/workerName that a plain manual
  // invoice's editor simply never sends. Using the plain schema here used
  // to silently strip those fields on every save (Zod drops unrecognized
  // keys by default), permanently downgrading a recipient's structured
  // hourly/day-rate lines to plain MANUAL ones — see
  // toStructuredLineItemData's own comment in src/lib/invoice-shared.ts.
  lineItems: z.array(structuredLineItemSchema).min(1, "At least one line item is required"),
});

// A manual invoice is created straight to "awaiting payment" — there's no
// Draft state to hide it behind while it's being put together. Line items,
// notes, and dates stay editable right through SENT, PARTIALLY_PAID and
// PAID — including after the client's already been emailed a copy
// (lastSentAt set) — so a mistake spotted after the fact doesn't have to
// become a voided invoice and a new one. PAID stays open because a manual
// invoice is a running invoice: next month's charge is a new line on the
// same invoice, which takes it from PAID back to PARTIALLY_PAID. The total
// can never drop below what's already been paid. Only VOID locks it. Editing after lastSentAt is already
// set stamps editedAfterSendAt, which drives the "edited after sending"
// indicator on the invoice list/detail pages — see sendManualInvoicePdf,
// which clears it again once a fresh copy actually goes out.
// z.input, not z.infer (== z.output) — structuredLineItemSchema's `kind`
// has a Zod .default(), which z.output treats as required (a parsed value
// always has *something* there) even though a caller is free to omit it.
// A plain manual invoice's editor never sends kind/visitDate/etc. at all.
export async function updateManualInvoiceDraft(id: string, input: z.input<typeof updateManualInvoiceDraftSchema>) {
  const session = await requireRole(MANAGE_ROLES);
  const parsed = updateManualInvoiceDraftSchema.parse(input);

  const before = await db.invoice.findUniqueOrThrow({ where: { id } });
  if (!isManual(before)) throw new Error("This invoice isn't a manually-recorded one");
  if (before.status !== "SENT" && before.status !== "PARTIALLY_PAID" && before.status !== "PAID") {
    throw new Error("This invoice can no longer be edited — it's been voided");
  }

  const total = subtotalOf(parsed.lineItems);
  const paidSoFar = before.amountPaid ?? 0;
  const status = paidSoFar <= 0 ? before.status : paidSoFar >= total ? "PAID" : "PARTIALLY_PAID";
  if (total < (before.amountPaid ?? 0)) {
    throw new Error(
      `The new total (${formatMoney(total)}) can't be less than the ${formatMoney((before.amountPaid ?? 0))} already recorded as paid`
    );
  }

  // Line items are diffed by id rather than deleted and recreated, so a
  // Payment recorded against one (Payment.lineItemId) stays attached
  // through an edit. An id that isn't this invoice's is treated as new.
  const invoice = await db.$transaction(async (tx) => {
    const existing = await tx.invoiceLineItem.findMany({
      where: { invoiceId: id },
      select: { id: true, description: true, _count: { select: { payments: true } } },
    });
    const existingIds = new Set(existing.map((li) => li.id));
    const keptIds = new Set(parsed.lineItems.flatMap((li) => (li.id && existingIds.has(li.id) ? [li.id] : [])));
    const removed = existing.filter((li) => !keptIds.has(li.id));
    const withPayments = removed.find((li) => li._count.payments > 0);
    if (withPayments) {
      throw new Error(
        `"${withPayments.description}" has payments recorded against it — change those payments to another line first`
      );
    }

    if (removed.length) {
      await tx.invoiceLineItem.deleteMany({ where: { id: { in: removed.map((li) => li.id) } } });
    }
    for (const [index, li] of parsed.lineItems.entries()) {
      const data = toStructuredLineItemData(li, index);
      if (li.id && keptIds.has(li.id)) {
        await tx.invoiceLineItem.update({ where: { id: li.id }, data });
      } else {
        // A new plain line with no date is dated today — it's next month's
        // charge on a running invoice.
        await tx.invoiceLineItem.create({
          data: { ...data, lineDate: data.lineDate ?? (data.kind === "MANUAL" ? new Date() : null), invoiceId: id },
        });
      }
    }

    return tx.invoice.update({
      where: { id },
      data: {
        notes: parsed.notes,
        internalTag: parsed.internalTag,
        issueDate: parsed.issueDate ? new Date(parsed.issueDate) : undefined,
        dueDate: parsed.dueDate ? new Date(parsed.dueDate) : null,
        periodStart: parsed.periodStart ? new Date(parsed.periodStart) : null,
        periodEnd: parsed.periodEnd ? new Date(parsed.periodEnd) : null,
        total,
        status,
        editedAfterSendAt: before.lastSentAt ? new Date() : undefined,
      },
      include: invoiceInclude,
    });
  });

  await recordAudit({ entityType: "Invoice", entityId: id, action: "update_manual_draft", actorId: session.user.id });

  revalidatePath("/invoices");
  revalidatePath(`/invoices/${id}`);
  return invoice;
}

const additionalPaymentInputSchema = z.object({
  amount: z.coerce.number().positive("Amount must be greater than 0"),
  paidAt: z.string().min(1, "Payment date is required"),
  paymentMethod: z.string().min(1, "Payment method is required"),
  // Check number, Zelle confirmation, etc. Empty = none.
  reference: z.string().trim().nullish().transform((v) => v || null),
  // Who sent it ("Paid by"). Empty = not recorded.
  payerName: z.string().trim().max(200).nullish().transform((v) => v || null),
  // Optional — one of this same invoice's line items (see
  // Payment.lineItemId). Empty string/null = the invoice as a whole.
  lineItemId: z.string().nullish().transform((v) => v || null),
});

// Refuses a lineItemId from some other invoice — the same-org trigger only
// guards the organization, not the invoice.
async function resolvePaymentLineItem(invoiceId: string, lineItemId: string | null) {
  if (!lineItemId) return null;
  const lineItem = await db.invoiceLineItem.findFirst({
    where: { id: lineItemId, invoiceId },
    select: { id: true, description: true },
  });
  if (!lineItem) throw new Error("That line item isn't on this invoice");
  return lineItem;
}

// Records a payment against a manual invoice — the first one (bringing it
// off SENT) or another installment on top of an existing PARTIALLY_PAID
// balance; same action either way, and each gets its own itemized Payment
// row (amountPaid/paidAt/paymentMethod on Invoice stay too, as the
// "current cumulative" summary shown elsewhere). A Receipt PDF is
// generated and stored for every payment — not just the one that finally
// reaches PAID — synchronously, before this returns, so "a receipt exists"
// is a guarantee, not a best-effort background job. It is never emailed
// automatically; that's the separate, explicit sendReceiptEmail below.
// Refuses anything that isn't itself a manual invoice awaiting payment — a
// real Stripe-bound invoice's paid state comes from the webhook, not this.
export async function addManualPayment(id: string, input: z.input<typeof additionalPaymentInputSchema>) {
  const session = await requireRole(MANAGE_ROLES);
  const parsed = additionalPaymentInputSchema.parse(input);

  const before = await db.invoice.findUniqueOrThrow({ where: { id } });
  if (!isManual(before)) throw new Error("This invoice isn't a manually-recorded one");
  if (before.status !== "SENT" && before.status !== "PARTIALLY_PAID") {
    throw new Error("This invoice isn't awaiting payment");
  }
  const lineItem = await resolvePaymentLineItem(id, parsed.lineItemId);

  const amountPaid = (before.amountPaid ?? 0) + parsed.amount;
  const total = before.total ?? 0;
  const newStatus = amountPaid >= total ? "PAID" : "PARTIALLY_PAID";
  const paidAt = new Date(parsed.paidAt);

  const { invoice, payment, receipt } = await db.$transaction(async (tx) => {
    const invoice = await tx.invoice.update({
      where: { id },
      data: { amountPaid, paidAt, paymentMethod: parsed.paymentMethod, status: newStatus },
      include: invoiceInclude,
    });
    const payment = await tx.payment.create({
      data: {
        invoiceId: id,
        lineItemId: lineItem?.id ?? null,
        amount: parsed.amount,
        paidAt,
        paymentMethod: parsed.paymentMethod,
        reference: parsed.reference,
        payerName: parsed.payerName,
        recordedById: session.user.id,
      },
    });
    // storageKey is filled in right after, once the PDF's been generated
    // and uploaded (slow I/O that shouldn't hold this transaction open) —
    // created here so its receipt number (seq) is assigned atomically
    // alongside the payment, with the PDF itself able to print that number.
    const receipt = await tx.receipt.create({ data: { paymentId: payment.id, invoiceId: id, storageKey: "" } });
    return { invoice, payment, receipt };
  });

  await recordAudit({
    entityType: "Invoice",
    entityId: id,
    action: "record_manual_payment",
    actorId: session.user.id,
    newValue: `${parsed.paymentMethod} (+${formatMoney(parsed.amount)})${lineItem ? ` for "${lineItem.description}"` : ""}`,
  });

  await storeReceiptPdf(invoice, payment, receipt, lineItem?.description ?? null);

  revalidatePath("/invoices");
  revalidatePath(`/invoices/${id}`);
  return invoice;
}

type InvoiceWithInclude = Prisma.InvoiceGetPayload<{ include: typeof invoiceInclude }>;

// The payment itself is already committed by the time this runs — a
// failure here (a PDF render bug, GCS being briefly unreachable) must not
// make the caller throw and read as "payment recording failed" when it
// didn't. storageKey stays "" if this fails, which the invoice detail page
// reads as "receipt failed to generate" rather than a real one.
async function storeReceiptPdf(
  invoice: InvoiceWithInclude,
  payment: { id: string; amount: number; paidAt: Date; paymentMethod: string; payerName?: string | null },
  receipt: { id: string; seq: number },
  lineItemDescription: string | null
) {
  try {
    const profile = await getInvoiceProfile(invoice.invoiceProfileId);
    const logo = await getInvoiceLogo(profile);
    const pdfBytes = await renderReceiptPdf(
      {
        seq: receipt.seq,
        payment,
        lineItemDescription,
        invoice,
        client: invoice.client,
        logo,
        ...profilePdfFields(profile),
      },
      resolvePdfTemplate(null, profile?.receiptTemplate)
    );
    const { storageKey } = await saveBuffer(Buffer.from(pdfBytes), ".pdf");
    await db.receipt.update({ where: { id: receipt.id }, data: { storageKey } });
  } catch (error) {
    console.error(`Failed to generate/store receipt for payment ${payment.id}:`, error);
  }
}

// ---- Paid items (a downpayment, a retainer already received) -------------

/**
 * Writes one paid item inside a transaction: the line (at `sortOrder`) and a
 * payment for its full amount tied to that line, with its receipt row (the
 * PDF is stored after the transaction — storeReceiptPdf).
 */
async function createPaidItemRows(tx: TenantTx, invoiceId: string, item: z.infer<typeof paidItemSchema>, sortOrder: number, recordedById: string) {
  const line = await tx.invoiceLineItem.create({
    data: { invoiceId, description: item.description, quantity: 1, unitPrice: item.amount, sortOrder, lineDate: new Date(item.paidAt) },
  });
  const payment = await tx.payment.create({
    data: {
      invoiceId,
      lineItemId: line.id,
      amount: item.amount,
      paidAt: new Date(item.paidAt),
      paymentMethod: item.paymentMethod,
      reference: item.reference || null,
      payerName: item.payerName || null,
      recordedById,
    },
  });
  const receipt = await tx.receipt.create({ data: { paymentId: payment.id, invoiceId, storageKey: "" } });
  return { line, payment, receipt };
}

/**
 * Adds a line that's already paid — a downpayment, a retainer received up
 * front — to a running manual invoice: the line goes on the list and the
 * total, and its payment (with a receipt) is recorded in the same step, so
 * the balance owed doesn't change. Works on unpaid, partly paid and paid
 * invoices; not voided ones.
 */
export async function addPaidLineItem(id: string, input: PaidItemInput) {
  return toActionResult(async () => {
    const session = await requireRole(MANAGE_ROLES);
    const item = paidItemSchema.parse(input);
    const before = await db.invoice.findUniqueOrThrow({ where: { id } });
    if (!isManual(before)) throw new UserFacingError("This invoice isn't a manually-recorded one");
    if (before.status !== "SENT" && before.status !== "PARTIALLY_PAID" && before.status !== "PAID") {
      throw new UserFacingError("This invoice has been voided");
    }

    const total = (before.total ?? 0) + item.amount;
    const amountPaid = (before.amountPaid ?? 0) + item.amount;
    const { invoice, payment, receipt, line } = await db.$transaction(async (tx) => {
      const last = await tx.invoiceLineItem.aggregate({ where: { invoiceId: id }, _max: { sortOrder: true } });
      const rows = await createPaidItemRows(tx, id, item, (last._max.sortOrder ?? -1) + 1, session.user.id);
      const invoice = await tx.invoice.update({
        where: { id },
        data: {
          total,
          amountPaid,
          status: amountPaid >= total ? "PAID" : "PARTIALLY_PAID",
          paidAt: new Date(item.paidAt),
          paymentMethod: item.paymentMethod,
          editedAfterSendAt: before.lastSentAt ? new Date() : undefined,
        },
        include: invoiceInclude,
      });
      return { invoice, ...rows };
    });

    await recordAudit({
      entityType: "Invoice",
      entityId: id,
      action: "add_paid_item",
      actorId: session.user.id,
      newValue: `"${item.description}" ${formatMoney(item.amount)}, paid ${item.paymentMethod}`,
    });
    await storeReceiptPdf(invoice, payment, receipt, line.description);

    revalidatePath("/invoices");
    revalidatePath(`/invoices/${id}`);
    return { id };
  });
}

// Shared by updatePayment/deletePayment below — after either, the
// invoice's cumulative amountPaid/status/paidAt/paymentMethod (the
// summary shown outside the Payments card) need to be recomputed from
// whatever Payment rows are left, not just adjusted incrementally the way
// addManualPayment can when it's only ever adding a new one.
async function recomputeInvoiceFromPayments(tx: TenantTx, invoiceId: string, total: number) {
  const payments = await tx.payment.findMany({ where: { invoiceId }, orderBy: { paidAt: "desc" } });
  const amountPaid = payments.reduce((sum, p) => sum + p.amount, 0);
  const latest = payments[0];
  return tx.invoice.update({
    where: { id: invoiceId },
    data: {
      amountPaid,
      status: amountPaid <= 0 ? "SENT" : amountPaid >= total ? "PAID" : "PARTIALLY_PAID",
      paidAt: latest?.paidAt ?? null,
      paymentMethod: latest?.paymentMethod ?? null,
    },
    include: invoiceInclude,
  });
}

/**
 * Corrects a single payment already recorded against a manual invoice — a
 * typo'd amount, the wrong date, whatever. Recomputes the invoice's
 * cumulative totals from every remaining Payment row (see
 * recomputeInvoiceFromPayments), not just this one, since others may
 * exist. Regenerates the payment's own receipt PDF to match — the old one
 * is now wrong — but that regeneration failing (a render bug, GCS hiccup)
 * must not fail the edit itself, same reasoning as addManualPayment's own
 * receipt generation. Refuses once the invoice is VOID.
 */
export async function updatePayment(paymentId: string, input: z.input<typeof additionalPaymentInputSchema>) {
  const session = await requireRole(MANAGE_ROLES);
  const parsed = additionalPaymentInputSchema.parse(input);

  const before = await db.payment.findUniqueOrThrow({
    where: { id: paymentId },
    include: { invoice: true, receipt: true, lineItem: { select: { description: true } } },
  });
  if (before.invoice.status === "VOID") throw new Error("This invoice is void — nothing to update");
  const lineItem = await resolvePaymentLineItem(before.invoiceId, parsed.lineItemId);

  const paidAt = new Date(parsed.paidAt);
  const total = before.invoice.total ?? 0;

  const invoice = await db.$transaction(async (tx) => {
    await tx.payment.update({
      where: { id: paymentId },
      data: {
        amount: parsed.amount,
        paidAt,
        paymentMethod: parsed.paymentMethod,
        reference: parsed.reference,
        payerName: parsed.payerName,
        lineItemId: lineItem?.id ?? null,
      },
    });
    return recomputeInvoiceFromPayments(tx, before.invoiceId, total);
  });

  await recordAudit({
    entityType: "Invoice",
    entityId: before.invoiceId,
    action: "update_manual_payment",
    actorId: session.user.id,
    oldValue: `${before.paymentMethod} ${formatMoney(before.amount)} on ${before.paidAt.toISOString().slice(0, 10)}${before.lineItem ? ` for "${before.lineItem.description}"` : ""}`,
    newValue: `${parsed.paymentMethod} ${formatMoney(parsed.amount)} on ${paidAt.toISOString().slice(0, 10)}${lineItem ? ` for "${lineItem.description}"` : ""}`,
  });

  // A receipt-regeneration failure must not read as "the edit failed" —
  // the payment's already been corrected above regardless of whether its
  // PDF could be refreshed to match.
  let receiptAlreadySent = false;
  if (before.receipt) {
    receiptAlreadySent = !!before.receipt.sentAt;
    try {
      const profile = await getInvoiceProfile(invoice.invoiceProfileId);
      const logo = await getInvoiceLogo(profile);
      const pdfBytes = await renderReceiptPdf(
        {
          seq: before.receipt.seq,
          payment: { amount: parsed.amount, paidAt, paymentMethod: parsed.paymentMethod, payerName: parsed.payerName },
          lineItemDescription: lineItem?.description ?? null,
          invoice,
          client: invoice.client,
          logo,
          ...profilePdfFields(profile),
        },
        resolvePdfTemplate(null, profile?.receiptTemplate)
      );
      const { storageKey } = await saveBuffer(Buffer.from(pdfBytes), ".pdf");
      if (before.receipt.storageKey) await deleteStoredFile(before.receipt.storageKey);
      await db.receipt.update({ where: { id: before.receipt.id }, data: { storageKey } });
    } catch (error) {
      console.error(`Failed to regenerate receipt for payment ${paymentId}:`, error);
    }
  }

  revalidatePath("/invoices");
  revalidatePath(`/invoices/${before.invoiceId}`);
  return { invoice, receiptAlreadySent };
}

/**
 * Removes a single payment recorded against a manual invoice by mistake —
 * genuinely deletes the row (and its receipt, via cascade), unlike
 * voidInvoiceWithPayments above which deliberately preserves them for a
 * whole-invoice void. Refuses once the invoice is VOID.
 */
export async function deletePayment(paymentId: string) {
  const session = await requireRole(MANAGE_ROLES);

  const before = await db.payment.findUniqueOrThrow({
    where: { id: paymentId },
    include: { invoice: true, receipt: true },
  });
  if (before.invoice.status === "VOID") throw new Error("This invoice is void — nothing to delete");

  const receiptAlreadySent = !!before.receipt?.sentAt;
  if (before.receipt?.storageKey) await deleteStoredFile(before.receipt.storageKey);

  const total = before.invoice.total ?? 0;
  const invoice = await db.$transaction(async (tx) => {
    await tx.payment.delete({ where: { id: paymentId } }); // cascades the Receipt row
    return recomputeInvoiceFromPayments(tx, before.invoiceId, total);
  });

  await recordAudit({
    entityType: "Invoice",
    entityId: before.invoiceId,
    action: "delete_manual_payment",
    actorId: session.user.id,
    oldValue: `${before.paymentMethod} ${formatMoney(before.amount)} on ${before.paidAt.toISOString().slice(0, 10)}`,
  });

  revalidatePath("/invoices");
  revalidatePath(`/invoices/${before.invoiceId}`);
  return { invoice, receiptAlreadySent };
}

// Shared by every "send" action below — whoever's sending can pick the
// client's business email, their (first) owner's email, or type a one-off
// address (see EmailRecipientPicker), instead of always defaulting to
// businessEmail ?? owner email. An override that's just whitespace is
// treated the same as none, so a picker left on "business"/"owner"
// doesn't need to special-case an empty custom-email field.
//
// When the invoice is tagged to a Care Recipient (manual invoices only —
// see Invoice.careRecipientId), their own billing contact/email takes
// priority over the Client's, same as generateInvoicePdf's Bill To block —
// the point of tagging a recipient at all is addressing the invoice to the
// actual payer instead of the agency. A Stripe-bound invoice never has a
// careRecipient, so omitting it there is equivalent to passing null.
function resolveRecipientEmail(
  override: string | null | undefined,
  client: { businessEmail: string | null; owners: { email: string | null }[] },
  careRecipient?: { billingContactEmail: string | null; email: string | null } | null
) {
  const trimmed = override?.trim() || undefined;
  const raw =
    trimmed ?? careRecipient?.billingContactEmail ?? careRecipient?.email ?? client.businessEmail ?? client.owners[0]?.email;
  if (!raw?.trim()) {
    throw new UserFacingError("Client has no email on file — add one before sending, or type a different email for this send");
  }
  return parseEmailList(raw);
}

// A saved or typed "Send to" can hold more than one address, e.g.
// "a@x.com; b@y.com" — split on ; , or spaces and check each one, so a
// bad address names itself instead of failing the whole send blindly.
function parseEmailList(raw: string): string[] {
  const emails = splitEmailList(raw);
  const bad = findInvalidEmail(raw);
  if (bad) throw new UserFacingError(invalidEmailMessage(bad));
  if (emails.length === 0) throw new UserFacingError("Enter an email address to send to");
  return emails;
}

const sendReceiptEmailInputSchema = z.string().min(1);

// The only place a receipt email ever goes out — generation (addManualPayment
// above) and sending are deliberately separate steps, so staff choose
// per-receipt whether the client gets a copy. Safe to call more than once
// (a "Resend" is just another send); sentAt/sentTo just track the most
// recent one.
// Resend's own cap is 40MB per email across all attachments combined —
// capped lower here to leave headroom for the generated PDF plus
// base64's ~33% size inflation, and to fail with a clear message before
// even calling the email API rather than after.
const MAX_TOTAL_ATTACHMENT_BYTES = 25 * 1024 * 1024;

function assertAttachmentsFitInEmail(attachments: { filename: string; content: Uint8Array }[]) {
  const total = attachments.reduce((sum, a) => sum + a.content.byteLength, 0);
  if (total > MAX_TOTAL_ATTACHMENT_BYTES) {
    throw new Error(
      `These attachments add up to too much for one email (${(total / 1024 / 1024).toFixed(1)}MB, limit ~${MAX_TOTAL_ATTACHMENT_BYTES / 1024 / 1024}MB) — remove one from the invoice's Attachments card, or from this send, and try again.`
    );
  }
}

// Persisted attachments (the invoice's own "Attachments" card — see
// src/lib/actions/invoice-attachments.ts) go out with every email sent for
// this invoice: the manual PDF courtesy copy and the receipt, both below.
// Excluded from the online/Stripe-bound flow (sendInvoice) — Stripe sends
// its own hosted-invoice email directly and has no way to attach arbitrary
// files to it.
async function loadInvoiceAttachments(invoiceId: string) {
  const rows = await db.invoiceAttachment.findMany({ where: { invoiceId } });
  return Promise.all(
    rows.map(async (row) => ({ filename: row.fileName, content: await readStoredFile(row.storageKey) }))
  );
}

export async function sendReceiptEmail(receiptId: string, recipientEmailOverride?: string) {
  return toActionResult(() => sendReceiptEmailImpl(receiptId, recipientEmailOverride));
}

async function sendReceiptEmailImpl(receiptId: string, recipientEmailOverride?: string) {
  const session = await requireRole(MANAGE_ROLES);
  const id = sendReceiptEmailInputSchema.parse(receiptId);

  const receipt = await db.receipt.findUniqueOrThrow({
    where: { id },
    include: { payment: true, invoice: { include: invoiceInclude } },
  });
  const { invoice, payment } = receipt;
  // storageKey stays "" if the PDF failed to generate/upload when the
  // payment was recorded (see addManualPayment) — nothing to send yet.
  if (!receipt.storageKey) throw new UserFacingError("This receipt's PDF failed to generate — try recording the payment again");

  const recipients = resolveRecipientEmail(recipientEmailOverride, invoice.client, invoice.careRecipient);
  const recipientEmail = recipients.join(", ");

  const number = displayInvoiceNumber(invoice);
  const receiptNumber = displayReceiptNumber(receipt);
  const pdfBytes = await readStoredFile(receipt.storageKey);
  // Same CC list the invoice profile's other emails (Send invoice PDF,
  // the old auto thank-you) already used — see getInvoiceProfile/
  // parseCcEmails in src/lib/invoice-profiles.ts.
  const profile = await getInvoiceProfile(invoice.invoiceProfileId);
  const invoiceAttachments = await loadInvoiceAttachments(invoice.id);
  const attachments = [{ filename: `receipt-${receiptNumber}.pdf`, content: pdfBytes }, ...invoiceAttachments];
  assertAttachmentsFitInEmail(attachments);
  const { appUrl, brand } = await getEmailBranding();

  await sendEmail({
    to: recipients,
    cc: parseCcEmails(profile?.ccEmails ?? null),
    subject: `Receipt ${receiptNumber} — payment for Invoice ${number}`,
    html: renderEmailLayout({
      heading: "Payment received",
      bodyHtml: `<p style="margin:0 0 8px">Thank you for your payment of ${formatMoney(payment.amount)} on invoice ${number}.</p><p style="margin:0">A copy of your receipt is attached for your records.</p>`,
      preheader: `Receipt for your payment on invoice ${number}`,
      appUrl,
      brand,
    }),
    attachments,
  });

  await db.receipt.update({ where: { id }, data: { sentAt: new Date(), sentTo: recipientEmail } });

  await recordAudit({
    entityType: "Receipt",
    entityId: id,
    action: "send_receipt",
    actorId: session.user.id,
    newValue: recipientEmail,
  });

  revalidatePath(`/invoices/${invoice.id}`);
}

// Extra files the sender can staple onto a single "Send invoice PDF"
// email — picked fresh each time in SendInvoicePdfDialog, not persisted
// on the invoice itself. Whitelisted by MIME type rather than extension
// (a renamed file can't slip past this); size cap matches the one
// files.ts already applies to uploaded documents, kept well under the
// server actions bodySizeLimit (see next.config).
const ALLOWED_ATTACHMENT_TYPES: Record<string, true> = {
  "application/pdf": true,
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": true, // .xlsx
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document": true, // .docx
};
const MAX_ATTACHMENT_BYTES = 20 * 1024 * 1024;

async function readExtraAttachments(formData: FormData | undefined) {
  if (!formData) return [];
  const files = formData.getAll("attachments").filter((f): f is File => f instanceof File && f.size > 0);
  const attachments: { filename: string; content: Uint8Array }[] = [];
  for (const file of files) {
    if (!ALLOWED_ATTACHMENT_TYPES[file.type]) {
      throw new UserFacingError(`"${file.name}" isn't a supported attachment type — only PDF, XLSX, and DOCX are allowed`);
    }
    if (file.size > MAX_ATTACHMENT_BYTES) {
      throw new UserFacingError(`"${file.name}" is too large — attachments are limited to 20MB`);
    }
    attachments.push({ filename: file.name, content: new Uint8Array(await file.arrayBuffer()) });
  }
  return attachments;
}

// A plain courtesy copy of the invoice PDF — separate from a receipt
// (see sendReceiptEmail below), and only while the invoice is still
// awaiting payment; once PAID, "Send receipt" from the Payments card is
// the one that goes out. Tracks lastSentAt so the invoice detail page can
// show when this was last used. Every persisted attachment on the invoice
// (see loadInvoiceAttachments above) goes out too; `formData` is optional
// and, when present, may also carry extra one-off attachments under the
// "attachments" field (see readExtraAttachments above) that are never
// persisted — picked fresh for this one send only.
export async function sendManualInvoicePdf(id: string, formData?: FormData) {
  return toActionResult(() => sendManualInvoicePdfImpl(id, formData));
}

async function sendManualInvoicePdfImpl(id: string, formData?: FormData) {
  const session = await requireRole(MANAGE_ROLES);
  const invoice = await db.invoice.findUniqueOrThrow({ where: { id }, include: invoiceInclude });

  if (!isManual(invoice)) throw new UserFacingError("This invoice isn't a manually-recorded one");
  if (invoice.status === "PAID" || invoice.status === "VOID") {
    throw new UserFacingError("This invoice is no longer awaiting payment");
  }

  const recipients = resolveRecipientEmail(formData?.get("recipientEmail") as string | null, invoice.client, invoice.careRecipient);
  const recipientEmail = recipients.join(", ");

  const [extraAttachments, invoiceAttachments] = await Promise.all([
    readExtraAttachments(formData),
    loadInvoiceAttachments(id),
  ]);

  const number = displayInvoiceNumber(invoice);
  const profile = await getInvoiceProfile(invoice.invoiceProfileId);
  const logo = await getInvoiceLogo(profile);
  const pdfBytes = invoice.careRecipient
    ? await generateCareRecipientInvoicePdf({
        ...invoice,
        careRecipient: invoice.careRecipient,
        logo,
        footerText: profile?.footerText ?? null,
        profileName: profile?.name ?? null,
        outstandingAccountBalance: await computeOutstandingAccountBalance(invoice.careRecipient.id),
      })
    : await renderInvoicePdf(
        { ...invoice, logo, ...profilePdfFields(profile), toBePaid: await loadToBePaid(invoice) },
        resolvePdfTemplate(invoice.pdfTemplate, profile?.invoiceTemplate)
      );
  // Retainers dated ahead aren't owed yet: the email says what's due now.
  const { dueNow, upcoming } = dueNowAndUpcoming(invoice, toDateInputValue(new Date(), DEFAULT_TIMEZONE));
  const amountDue = upcoming > 0 ? dueNow : (invoice.total ?? 0) - (invoice.amountPaid ?? 0);
  const upcomingHtml = upcoming > 0 ? `<p style="margin:8px 0 0">Upcoming (not yet due): ${formatMoney(upcoming)}</p>` : "";
  const attachments = [{ filename: `invoice-${number}.pdf`, content: pdfBytes }, ...invoiceAttachments, ...extraAttachments];
  assertAttachmentsFitInEmail(attachments);
  const { appUrl, brand } = await getEmailBranding();

  await sendEmail({
    to: recipients,
    cc: parseCcEmails(profile?.ccEmails ?? null),
    subject: `Invoice ${number} from ${profile?.name ?? brand}`,
    html: renderEmailLayout({
      heading: "Invoice",
      bodyHtml: `<p style="margin:0 0 8px">Please find invoice ${number} attached${invoice.dueDate ? ` — due ${formatCalendarDate(invoice.dueDate)}` : ""}.</p><p style="margin:0">Amount due: ${formatMoney(amountDue)}</p>${upcomingHtml}`,
      preheader: `Invoice ${number} — ${formatMoney(amountDue)} due`,
      appUrl,
      brand,
    }),
    attachments,
  });

  const updated = await db.invoice.update({
    where: { id },
    data: { lastSentAt: new Date(), editedAfterSendAt: null },
  });

  await recordAudit({
    entityType: "Invoice",
    entityId: id,
    action: "send_invoice_pdf",
    actorId: session.user.id,
    newValue: recipientEmail,
  });

  revalidatePath(`/invoices/${id}`);
  return updated;
}

// --- Send ---------------------------------------------------------------

// First send: creates the Stripe Customer (cached on Client), the Stripe
// Invoice + its line items, finalizes it (Stripe Tax computes the real tax
// here), and stores everything back onto our row. Resend: the Stripe
// invoice already exists — just re-trigger the email.
export async function sendInvoice(id: string, recipientEmailOverride?: string) {
  return toActionResult(() => sendInvoiceImpl(id, recipientEmailOverride));
}

async function sendInvoiceImpl(id: string, recipientEmailOverride?: string) {
  const session = await requireRole(MANAGE_ROLES);
  const invoice = await db.invoice.findUniqueOrThrow({ where: { id }, include: invoiceInclude });

  const recipients = resolveRecipientEmail(recipientEmailOverride, invoice.client);
  // Stripe emails one address per customer.
  if (recipients.length > 1) {
    throw new UserFacingError("Online (Stripe) invoices go to one email address — pick Different email and enter just one");
  }
  const recipientEmail = recipients[0];

  // Stripe emails go to the Customer object's email, not a per-invoice
  // address — a cached Customer (from an earlier send, to either this
  // invoice or a prior one) gets its email synced to match what was picked
  // here. Best-effort: a stale/deleted Stripe customer id, or any other
  // hiccup reaching Stripe for this step, must not block the send itself —
  // that's what actually matters, and the invoice/finalize calls below
  // will surface a clearer error if the customer id is genuinely bad.
  if (invoice.client.stripeCustomerId) {
    try {
      const customer = await retrieveCustomer(invoice.client.stripeCustomerId);
      if (customer.email !== recipientEmail) {
        await updateCustomerEmail(invoice.client.stripeCustomerId, recipientEmail);
      }
    } catch (error) {
      console.error(`sendInvoice: failed to sync Stripe customer email for client ${invoice.client.id}:`, error);
    }
  }

  if (invoice.stripeInvoiceId) {
    await sendInvoiceRemote(invoice.stripeInvoiceId);
    await db.invoice.update({ where: { id }, data: { sentAt: new Date() } });
    await recordAudit({ entityType: "Invoice", entityId: id, action: "send", actorId: session.user.id, newValue: recipientEmail });
    revalidatePath("/invoices");
    revalidatePath(`/invoices/${id}`);
    return;
  }

  const { billingAddressLine1, billingCity, billingState, billingPostalCode, billingCountry } = invoice.client;
  if (!billingState || !billingPostalCode) {
    throw new UserFacingError(
      "This client is missing a billing address (state + ZIP) — Stripe Tax needs it to calculate tax. Add one on the client's page first."
    );
  }

  let customerId = invoice.client.stripeCustomerId;
  if (!customerId) {
    const customer = await createCustomer({
      email: recipientEmail,
      name: invoice.client.businessName ?? invoice.client.name,
      address: {
        line1: billingAddressLine1 ?? undefined,
        city: billingCity ?? undefined,
        state: billingState,
        postal_code: billingPostalCode,
        country: billingCountry ?? "US",
      },
      metadata: { clientId: invoice.client.id },
    });
    customerId = customer.id;
    await db.client.update({ where: { id: invoice.client.id }, data: { stripeCustomerId: customerId } });
  }

  const draft = await createDraftInvoice({
    customerId,
    daysUntilDue: invoice.dueDate
      ? Math.max(0, Math.ceil((invoice.dueDate.getTime() - Date.now()) / (1000 * 60 * 60 * 24)))
      : 30,
    invoiceId: invoice.id,
  });

  for (const li of invoice.lineItems) {
    await createInvoiceItem({
      customerId,
      stripeInvoiceId: draft.id,
      description: `${li.description} (${li.quantity} × ${formatMoney(li.unitPrice)})`,
      amountCents: Math.round(li.quantity * li.unitPrice * 100),
    });
  }

  const finalized = await finalizeInvoice(draft.id);
  await sendInvoiceRemote(finalized.id);

  const updated = await db.invoice.update({
    where: { id },
    data: {
      status: "SENT",
      sentAt: new Date(),
      stripeInvoiceId: finalized.id,
      stripeInvoiceNumber: finalized.number,
      hostedInvoiceUrl: finalized.hosted_invoice_url,
      invoicePdfUrl: finalized.invoice_pdf,
      total: finalized.total / 100,
      taxAmount: (finalized.tax ?? 0) / 100,
    },
  });

  await recordAudit({ entityType: "Invoice", entityId: id, action: "send", actorId: session.user.id, newValue: recipientEmail });

  revalidatePath("/invoices");
  revalidatePath(`/invoices/${id}`);
  return updated;
}

// --- Import (a Stripe invoice created outside this app) --------------------

const STRIPE_IMPORT_STATUS_MAP: Partial<Record<string, $Enums.InvoiceStatus>> = {
  draft: "DRAFT",
  open: "SENT",
  paid: "PAID",
  void: "VOID",
  // "uncollectible" has no equivalent here — surfaced as an error below
  // rather than silently guessed at.
};

/**
 * For when whoever's importing doesn't have the Stripe invoice ID or
 * hosted link — only knows which client/email it's for. Resolves to a
 * Stripe customer (the client's own stripeCustomerId if it has one,
 * otherwise an exact email match on Stripe's side) and lists that
 * customer's recent invoices so the right one can be picked by eye,
 * flagging any already imported so they're not offered twice.
 */
export async function findStripeInvoicesForClient(input: { clientId?: string; email?: string }) {
  await requireRole(MANAGE_ROLES);

  let customers: { id: string; name: string | null; email: string | null }[] = [];

  if (input.clientId) {
    const client = await db.client.findUniqueOrThrow({ where: { id: input.clientId } });
    if (client.stripeCustomerId) customers = [await retrieveCustomer(client.stripeCustomerId)];
  }
  if (customers.length === 0 && input.email?.trim()) {
    customers = await findCustomersByEmail(input.email.trim());
  }
  if (customers.length === 0) {
    throw new Error("No matching Stripe customer found — try the client's exact billing email instead");
  }

  const perCustomer = await Promise.all(customers.map((c) => listCustomerInvoices(c.id)));
  const invoices = perCustomer.flatMap((list, i) =>
    list.map((inv) => ({ ...inv, customerName: customers[i].name, customerEmail: customers[i].email }))
  );
  if (invoices.length === 0) return [];

  const existingIds = new Set(
    (
      await db.invoice.findMany({
        where: { stripeInvoiceId: { in: invoices.map((inv) => inv.id) } },
        select: { stripeInvoiceId: true },
      })
    ).map((inv) => inv.stripeInvoiceId)
  );

  return invoices
    .sort((a, b) => b.created - a.created)
    .map((inv) => ({
      stripeInvoiceId: inv.id,
      number: inv.number,
      status: inv.status,
      total: inv.total / 100,
      createdAt: new Date(inv.created * 1000),
      customerName: inv.customerName,
      customerEmail: inv.customerEmail,
      alreadyImported: existingIds.has(inv.id),
    }));
}

/**
 * Fetches a Stripe invoice's current state (and its customer) without
 * writing anything — the first step of importStripeInvoice below, so an
 * admin can confirm they've got the right invoice/client pairing before
 * committing it. Also flags whether an existing Client already looks like
 * a match (same stripeCustomerId), to prefill the picker.
 */
export async function previewStripeInvoice(rawStripeInvoiceId: string) {
  await requireRole(MANAGE_ROLES);
  const stripeInvoiceId = rawStripeInvoiceId.trim();
  if (!stripeInvoiceId) throw new Error("Enter a Stripe invoice ID");

  const existing = await db.invoice.findUnique({ where: { stripeInvoiceId } });
  if (existing) throw new Error("This Stripe invoice has already been imported");

  const [invoice, lines] = await Promise.all([retrieveInvoice(stripeInvoiceId), listInvoiceLines(stripeInvoiceId)]);
  if (!STRIPE_IMPORT_STATUS_MAP[invoice.status]) {
    throw new Error(`Stripe invoice status "${invoice.status}" isn't supported for import`);
  }
  if (lines.length === 0) throw new Error("This Stripe invoice has no line items to import");

  const [customer, suggestedClient] = await Promise.all([
    retrieveCustomer(invoice.customer),
    db.client.findFirst({ where: { stripeCustomerId: invoice.customer }, select: { id: true, name: true } }),
  ]);

  return {
    stripeInvoiceId: invoice.id,
    status: invoice.status,
    number: invoice.number,
    total: invoice.total / 100,
    dueDate: invoice.due_date ? new Date(invoice.due_date * 1000) : null,
    createdAt: new Date(invoice.created * 1000),
    lineItemCount: lines.length,
    customerId: invoice.customer,
    customerName: customer.name,
    customerEmail: customer.email,
    suggestedClientId: suggestedClient?.id ?? null,
    suggestedClientName: suggestedClient?.name ?? null,
  };
}

const importStripeInvoiceSchema = z.object({
  stripeInvoiceId: z.string().min(1),
  clientId: z.string().min(1),
  applicationId: z.string().optional(),
});

/**
 * Pulls in a Stripe invoice that a coworker created directly in the Stripe
 * Dashboard rather than through this app — it has no matching Invoice row,
 * so the webhook handler (src/app/api/webhooks/stripe/route.ts) has been
 * silently ignoring every event for it. This backfills that row from
 * Stripe's current state; once stripeInvoiceId is set here, future webhook
 * events for the same Stripe invoice (paid, voided, ...) start applying
 * normally, same as one created the regular way.
 */
export async function importStripeInvoice(input: z.infer<typeof importStripeInvoiceSchema>) {
  const session = await requireRole(MANAGE_ROLES);
  const parsed = importStripeInvoiceSchema.parse(input);

  const existing = await db.invoice.findUnique({ where: { stripeInvoiceId: parsed.stripeInvoiceId } });
  if (existing) throw new Error("This Stripe invoice has already been imported");

  const [invoice, lines, client] = await Promise.all([
    retrieveInvoice(parsed.stripeInvoiceId),
    listInvoiceLines(parsed.stripeInvoiceId),
    db.client.findUniqueOrThrow({ where: { id: parsed.clientId } }),
  ]);

  const status = STRIPE_IMPORT_STATUS_MAP[invoice.status];
  if (!status) throw new Error(`Stripe invoice status "${invoice.status}" isn't supported for import`);
  if (lines.length === 0) throw new Error("This Stripe invoice has no line items to import");

  // A client already linked to a *different* Stripe customer is refused
  // outright rather than silently overwritten — that link is what every
  // future "New Online Invoice" for this client bills against.
  if (client.stripeCustomerId && client.stripeCustomerId !== invoice.customer) {
    throw new Error(
      `${client.name} is already linked to a different Stripe customer — pick the client that matches this invoice's Stripe customer (${invoice.customer}), or clear that client's existing link first.`
    );
  }

  const created = await db
    .$transaction(async (tx) => {
      if (!client.stripeCustomerId) {
        await tx.client.update({ where: { id: client.id }, data: { stripeCustomerId: invoice.customer } });
      }
      return tx.invoice.create({
        data: {
          clientId: client.id,
          applicationId: parsed.applicationId || undefined,
          status,
          issueDate: new Date(invoice.created * 1000),
          dueDate: invoice.due_date ? new Date(invoice.due_date * 1000) : undefined,
          total: invoice.total / 100,
          taxAmount: (invoice.tax ?? 0) / 100,
          stripeInvoiceId: invoice.id,
          stripeInvoiceNumber: invoice.number,
          hostedInvoiceUrl: invoice.hosted_invoice_url,
          invoicePdfUrl: invoice.invoice_pdf,
          sentAt: status !== "DRAFT" ? new Date(invoice.created * 1000) : undefined,
          paidAt: invoice.status_transitions?.paid_at ? new Date(invoice.status_transitions.paid_at * 1000) : undefined,
          importedAt: new Date(),
          createdById: session.user.id,
          lineItems: {
            create: lines.map((li, index) => {
              const quantity = li.quantity ?? 1;
              return {
                description: li.description || "Invoice item",
                quantity,
                unitPrice: li.amount / 100 / quantity,
                sortOrder: index,
              };
            }),
          },
        },
        include: invoiceInclude,
      });
    })
    // Guards the narrow race between the findUnique check above and this
    // insert (two people importing the same Stripe invoice at once) — the
    // common case is already caught by that check with a clearer message.
    .catch((e) => friendlyPrismaError(e, { duplicateMessages: { stripeInvoiceId: "This Stripe invoice has already been imported" } }));

  await recordAudit({
    entityType: "Invoice",
    entityId: created.id,
    action: "import_stripe",
    actorId: session.user.id,
    newValue: invoice.id,
  });

  revalidatePath("/invoices");
  return created;
}

// The client's latest invoice's "show other open invoices" choice (under the
// same profile), so a new invoice starts with it and it's set once per client.
async function clientShowsOpenInvoices(clientId: string, invoiceProfileId: string | null) {
  const previous = await db.invoice.findFirst({
    where: { clientId, invoiceProfileId, careRecipientId: null },
    orderBy: { createdAt: "desc" },
    select: { showOpenInvoices: true },
  });
  return previous?.showOpenInvoices ?? true;
}

// For the New invoice form's "Only show this invoice on PDF" checkbox.
export async function getOnlyThisInvoiceDefault(clientId: string, invoiceProfileId?: string) {
  await requireRole(MANAGE_ROLES);
  const profileId = invoiceProfileId || (await getDefaultInvoiceProfile())?.id || null;
  return !(await clientShowsOpenInvoices(z.string().min(1).parse(clientId), profileId));
}

// Whether this invoice's PDF lists the client's other open invoices ("To be
// paid") or only its own lines. Manual invoices only, like the layout below.
export async function setInvoiceShowOpenInvoices(id: string, show: boolean) {
  const session = await requireRole(MANAGE_ROLES);
  const parsed = z.boolean().parse(show);

  const before = await db.invoice.findUniqueOrThrow({ where: { id } });
  if (!isManual(before)) throw new Error("This invoice isn't a manually-recorded one");

  await db.invoice.update({ where: { id }, data: { showOpenInvoices: parsed } });
  await recordAudit({
    entityType: "Invoice",
    entityId: id,
    action: "set_show_open_invoices",
    actorId: session.user.id,
    oldValue: before.showOpenInvoices ? "shown" : "hidden",
    newValue: parsed ? "shown" : "hidden",
  });

  revalidatePath(`/invoices/${id}`);
}

// One invoice's own PDF layout, overriding its profile's invoiceTemplate —
// null goes back to the profile's. Manual invoices only: a Stripe-bound
// one's PDF is Stripe's own.
export async function setInvoicePdfTemplate(id: string, template: "CLASSIC" | "MODERN" | null) {
  const session = await requireRole(MANAGE_ROLES);
  const parsed = z.enum(["CLASSIC", "MODERN"]).nullable().parse(template);

  const before = await db.invoice.findUniqueOrThrow({ where: { id } });
  if (!isManual(before)) throw new Error("This invoice isn't a manually-recorded one");

  await db.invoice.update({ where: { id }, data: { pdfTemplate: parsed } });
  await recordAudit({
    entityType: "Invoice",
    entityId: id,
    action: "set_pdf_template",
    actorId: session.user.id,
    oldValue: before.pdfTemplate ?? "profile default",
    newValue: parsed ?? "profile default",
  });

  revalidatePath(`/invoices/${id}`);
}
