// Pure formatting helper, split out from src/lib/actions/invoices.ts —
// that file is "use server", and Next requires every export from a
// "use server" module to be an async server action, so a plain sync
// helper living there silently breaks client bundling (it gets dropped,
// and any client component importing it fails to resolve the import).
/** issueDate/dueDate/paidAt are calendar dates picked from a plain
 * `<input type="date">` (e.g. "2026-09-14"), stored as UTC midnight — a
 * bare `.toLocaleDateString()` reinterprets that instant in whatever
 * timezone the caller runs in, which prints the day before whenever that
 * timezone is behind UTC. Forcing the UTC calendar fields keeps the
 * printed date the one that was actually typed in, everywhere it's shown. */
function calendarDate(date: Date): Date {
  return new Date(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate());
}

export function formatCalendarDate(date: Date): string {
  return calendarDate(date).toLocaleDateString();
}

/** "Jan 01, 2024" — the compact form the client/service screens use
 * (same UTC normalization as formatCalendarDate). */
export function formatShortCalendarDate(date: Date): string {
  return calendarDate(date).toLocaleDateString("en-US", { month: "short", day: "2-digit", year: "numeric" });
}

/** Same UTC-normalization as formatCalendarDate, for the day-of-week a
 * live-in/day-rate line prints instead of a caregiver name. */
export function formatCalendarWeekday(date: Date): string {
  return calendarDate(date).toLocaleDateString(undefined, { weekday: "long" });
}

export function displayInvoiceNumber(invoice: {
  seq: number;
  stripeInvoiceNumber: string | null;
  invoiceNumber?: string | null;
}) {
  return invoice.stripeInvoiceNumber ?? invoice.invoiceNumber ?? `DRAFT-${String(invoice.seq).padStart(5, "0")}`;
}

/** "R-000123" for a Receipt's local seq counter — same padded-counter
 * convention as displayInvoiceNumber's DRAFT-##### fallback, just always
 * this shape since a Receipt has no Stripe/manually-typed number to prefer. */
export function displayReceiptNumber(receipt: { seq: number }) {
  return `R-${String(receipt.seq).padStart(6, "0")}`;
}

/** Only SENT/PARTIALLY_PAID invoices actually have money still owed — a
 * Draft was never billed, and Paid/Void (including one voided via
 * voidInvoiceWithPayments, which resets amountPaid to 0 but not total)
 * never owe anything regardless of what total minus amountPaid would
 * otherwise compute to. Shared by InvoicesTable, CareRecipientsCard, and
 * the New invoice menu's recipient picker — all three used to redefine
 * this identically. */
export function outstandingBalance(invoice: { status: string; total: number | null; amountPaid: number | null }): number {
  if (invoice.status !== "SENT" && invoice.status !== "PARTIALLY_PAID") return 0;
  return Math.max(0, (invoice.total ?? 0) - (invoice.amountPaid ?? 0));
}

export type LineBalance = { amount: number; paid: number; due: number };

const cents = (n: number) => Math.round(n * 100) / 100;

/**
 * What's been paid and what's still owed on each line of a running invoice
 * (one invoice that keeps growing — a new line each month — with payments
 * coming in along the way). A payment recorded against a line counts there
 * first, up to that line's amount; everything else paid on the invoice
 * (payments for the invoice as a whole, any overpayment of a line, or an
 * older amountPaid with no Payment rows behind it) fills the lines in
 * order, oldest first.
 */
export function lineBalances(
  lineItems: { id?: string; quantity: number; unitPrice: number }[],
  amountPaid: number | null,
  payments: { amount: number; lineItemId: string | null }[] = []
): LineBalance[] {
  const amounts = lineItems.map((li) => cents(li.quantity * li.unitPrice));
  const paid = amounts.map(() => 0);
  let pool = amountPaid ?? 0;
  lineItems.forEach((li, i) => {
    if (!li.id) return;
    const linked = payments.filter((p) => p.lineItemId === li.id).reduce((sum, p) => sum + p.amount, 0);
    const applied = Math.max(0, Math.min(linked, amounts[i]));
    paid[i] = applied;
    pool -= applied;
  });
  pool = Math.max(0, pool);
  amounts.forEach((amount, i) => {
    const take = Math.min(pool, Math.max(0, amount - paid[i]));
    paid[i] += take;
    pool -= take;
  });
  return amounts.map((amount, i) => ({ amount, paid: cents(paid[i]), due: cents(amount - paid[i]) }));
}

/**
 * Who an invoice is addressed to at the client: their first contact, else
 * their first owner. The email falls back to the business email. Printed
 * under Bill To on the PDF, and the default "Paid by" for a new payment.
 */
/** "Owner's Name" on an invoice PDF — every owner on file, in the order
 * they were added, comma-separated; null when the client has none. */
export function ownerNamesLabel(client: { owners?: { name: string }[] }): string | null {
  const names = (client.owners ?? []).map((o) => o.name.trim()).filter(Boolean);
  return names.length > 0 ? names.join(", ") : null;
}

/** "Handled By" on an invoice PDF — the staff member picked on the invoice
 * page (Invoice.handledBy), else whoever created it. */
export function handledByName(invoice: { handledBy?: { name: string } | null; createdBy?: { name: string } | null }): string | null {
  return invoice.handledBy?.name || invoice.createdBy?.name || null;
}

export function invoiceContact(client: {
  businessEmail?: string | null;
  contacts?: { name: string; email: string | null }[];
  owners?: { name: string; email?: string | null }[];
}): { name: string; email: string | null } | null {
  const person = client.contacts?.[0] ?? client.owners?.[0];
  if (!person) return client.businessEmail ? { name: "", email: client.businessEmail } : null;
  return { name: person.name, email: person.email || client.businessEmail || null };
}

/** "YYYY-MM-DD" of a stored calendar date (dueDate/issueDate are UTC midnight). */
export function calendarDay(date: Date | string): string {
  return (typeof date === "string" ? new Date(date) : date).toISOString().slice(0, 10);
}

/** Whole days from `today` ("YYYY-MM-DD") to the due date: negative = overdue. */
export function daysUntilDue(dueDate: Date | string, today: string): number {
  return Math.round((Date.parse(calendarDay(dueDate)) - Date.parse(today)) / 86_400_000);
}

/** "Due today", "Due in 3 days", "5 days overdue". */
export function dueInLabel(days: number): string {
  if (days === 0) return "Due today";
  if (days === 1) return "Due tomorrow";
  if (days > 0) return `Due in ${days} days`;
  return days === -1 ? "1 day overdue" : `${-days} days overdue`;
}

export const DUE_BUCKETS = ["overdue", "week", "month", "later", "none"] as const;
export type DueBucket = (typeof DUE_BUCKETS)[number];
export const DUE_BUCKET_LABELS: Record<DueBucket, string> = {
  overdue: "Overdue",
  week: "Due in the next 7 days",
  month: "Due in 8–30 days",
  later: "Due later",
  none: "No due date",
};

/** Which "Upcoming payments" section an open invoice falls in. */
export function dueBucket(dueDate: Date | string | null, today: string): DueBucket {
  if (!dueDate) return "none";
  const days = daysUntilDue(dueDate, today);
  if (days < 0) return "overdue";
  if (days <= 7) return "week";
  if (days <= 30) return "month";
  return "later";
}

// ---- Installments: when each part of an invoice is due -------------------
//
// A running invoice grows a line at a time — often next month's retainer is
// added ahead of time, dated the 1st of that month. A line dated after the
// invoice's own due date is due on its own date (an upcoming payment), not
// right away; every other line is due on the invoice's due date (or, with
// none, its issue date) — exactly as before.

type InstallmentLine = { id?: string; quantity: number; unitPrice: number; lineDate?: Date | string | null };
export type InstallmentInvoice = {
  status: string;
  total: number | null;
  amountPaid: number | null;
  issueDate: Date | string;
  dueDate: Date | string | null;
  lineItems?: InstallmentLine[];
  payments?: { amount: number; lineItemId: string | null }[];
};

/** Part of an invoice's open balance and the day ("YYYY-MM-DD") it's due. */
export type Installment = { day: string; amount: number };

/** The invoice's open balance split by due day, earliest first. Nothing for a
 * draft, paid or void invoice. */
export function invoiceInstallments(invoice: InstallmentInvoice): Installment[] {
  const open = outstandingBalance(invoice);
  if (open <= 0) return [];
  const baseDay = calendarDay(invoice.dueDate ?? invoice.issueDate);
  const lines = invoice.lineItems ?? [];
  const byDay = new Map<string, number>();
  let assigned = 0;
  if (lines.length > 0) {
    const balances = lineBalances(lines, invoice.amountPaid, invoice.payments ?? []);
    lines.forEach((line, i) => {
      const due = balances[i].due;
      if (due <= 0) return;
      const lineDay = line.lineDate ? calendarDay(line.lineDate) : null;
      const day = lineDay && lineDay > baseDay ? lineDay : baseDay;
      byDay.set(day, (byDay.get(day) ?? 0) + due);
      assigned += due;
    });
  }
  // Anything the lines don't explain (tax, a Stripe total) is due on the
  // invoice's own date.
  const rest = cents(open - assigned);
  if (rest > 0) byDay.set(baseDay, (byDay.get(baseDay) ?? 0) + rest);
  // Never more than what's actually owed (overpaid lines, rounding).
  let left = open;
  return [...byDay.entries()]
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([day, amount]) => {
      const take = cents(Math.min(amount, left));
      left = cents(left - take);
      return { day, amount: take };
    })
    .filter((i) => i.amount > 0);
}

/**
 * This bill vs. upcoming payments. "Due now" is everything due by the
 * invoice's own due date (or today, once later lines' dates have come);
 * "upcoming" is what's dated after both — retainers added ahead of time.
 */
export function dueNowAndUpcoming(invoice: InstallmentInvoice, today: string) {
  const installments = invoice.status === "VOID" ? [] : invoiceInstallments(invoice);
  const cutoff = upcomingAfter(invoice, today);
  const now = installments.filter((i) => i.day <= cutoff);
  const later = installments.filter((i) => i.day > cutoff);
  return {
    dueNow: cents(now.reduce((sum, i) => sum + i.amount, 0)),
    upcoming: cents(later.reduce((sum, i) => sum + i.amount, 0)),
    nextUpcomingDay: later[0]?.day ?? null,
    /** The earliest unpaid due day, if it has passed. */
    overdueSince: installments[0] && installments[0].day < today ? installments[0].day : null,
  };
}

/** A line due after this day ("YYYY-MM-DD") is upcoming: the later of the
 * invoice's due date and today. */
export function upcomingAfter(invoice: { issueDate: Date | string; dueDate: Date | string | null }, today: string): string {
  const baseDay = calendarDay(invoice.dueDate ?? invoice.issueDate);
  return baseDay > today ? baseDay : today;
}

/** The day a line is due, "YYYY-MM-DD" — see invoiceInstallments. */
export function lineDueDay(
  line: { lineDate?: Date | string | null },
  invoice: { issueDate: Date | string; dueDate: Date | string | null }
): string {
  const baseDay = calendarDay(invoice.dueDate ?? invoice.issueDate);
  const lineDay = line.lineDate ? calendarDay(line.lineDate) : null;
  return lineDay && lineDay > baseDay ? lineDay : baseDay;
}

/** A "YYYY-MM-DD" day as the UTC-midnight Date the rest of the code uses. */
export function dayToDate(day: string): Date {
  return new Date(`${day}T00:00:00.000Z`);
}

/** One row of the PDF's "To be paid" section — see toBePaidRows. */
export type ToBePaidRow = {
  number: string;
  issueDate: Date;
  dueDate: Date | null;
  total: number;
  balance: number;
  /** The invoice the PDF is for. */
  current: boolean;
  /** Dated after its invoice's due date: a retainer added ahead of time. */
  upcoming?: boolean;
};

/**
 * The client's open invoices for an invoice PDF's "To be paid" section, one
 * row per installment (a retainer added ahead of time gets its own row on
 * its own date), earliest due first. Empty when there's only one row — the
 * section would just repeat this invoice's total.
 */
export function toBePaidRows(
  currentId: string,
  invoices: (InstallmentInvoice & {
    id: string;
    seq: number;
    stripeInvoiceNumber: string | null;
    invoiceNumber: string | null;
    issueDate: Date;
  })[]
): ToBePaidRow[] {
  const rows = invoices.flatMap((invoice) =>
    invoiceInstallments(invoice).map((inst) => ({
      number: displayInvoiceNumber(invoice),
      issueDate: invoice.issueDate,
      dueDate: dayToDate(inst.day),
      total: invoice.total ?? 0,
      balance: inst.amount,
      current: invoice.id === currentId,
      upcoming: inst.day > calendarDay(invoice.dueDate ?? invoice.issueDate),
    }))
  );
  if (rows.length < 2) return [];
  return rows.sort((a, b) => a.dueDate.getTime() - b.dueDate.getTime() || a.issueDate.getTime() - b.issueDate.getTime());
}
