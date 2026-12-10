// Our own generated invoice PDF — the counterpart to Stripe's own PDF
// (invoicePdfUrl), which only ever exists for a Stripe-sent invoice. A
// manually-recorded invoice never touches Stripe, so it needs this to have
// a PDF at all: used by both the download route
// (src/app/api/invoices/[id]/pdf/route.ts) and the "Send invoice PDF"
// email action (sendManualInvoicePdf in src/lib/actions/invoices.ts), so
// the emailed copy and the downloaded copy are always identical.
import { currentOrganization } from "@/lib/db";
import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage } from "pdf-lib";
import {
  calendarDay,
  displayInvoiceNumber,
  dueNowAndUpcoming,
  lineDueDay,
  upcomingAfter,
  formatCalendarDate,
  handledByName,
  invoiceContact,
  lineBalances,
  ownerNamesLabel,
  type ToBePaidRow,
} from "@/lib/invoice-format";
import { DEFAULT_TIMEZONE, toDateInputValue } from "@/lib/time-entries";
import { type QuantityLabelId, type SenderDetails } from "@/lib/pdf-templates/options";
import { formatMoney } from "@/lib/money";

// Exported for receipt-pdf.ts to share — a receipt uses the same page
// geometry and hand-wrapping helpers, just a much shorter layout.
export const PAGE_SIZE: [number, number] = [612, 792];
export const MARGIN = 48;

// The standard 14 fonts only encode WinAnsi, and pdf-lib throws ("WinAnsi
// cannot encode ...") on anything outside it — a tab pasted into a line
// item description or note was enough to make the whole PDF fail to
// render, and with it the "Send invoice PDF" email. Rather than sanitize
// at every drawText call site, the embedded font itself cleans its input:
// tabs become spaces, carriage returns are dropped, and anything else it
// can't encode (emoji, non-Latin scripts) becomes "?". Every PDF layout
// embeds its fonts through this so measuring and drawing agree.
export async function embedPdfFont(pdfDoc: PDFDocument, name: StandardFonts): Promise<PDFFont> {
  const font = await pdfDoc.embedFont(name);
  const supported = new Set(font.getCharacterSet());
  const clean = (text: string) => {
    let out = "";
    for (const char of text.replace(/\t/g, "    ").replace(/\r/g, "")) {
      out += char === "\n" || supported.has(char.codePointAt(0)!) ? char : "?";
    }
    return out;
  };
  const encodeText = font.encodeText.bind(font);
  const widthOfTextAtSize = font.widthOfTextAtSize.bind(font);
  font.encodeText = (text) => encodeText(clean(text));
  font.widthOfTextAtSize = (text, size) => widthOfTextAtSize(clean(text), size);
  return font;
}

// pdf-lib's own `maxWidth` option wraps long text for you, but never tells
// you how many lines that produced — every call site here used to advance
// `y` by a fixed guess afterward, which was wrong (and silently
// overlapping the next section) as soon as a note or footer was long
// enough to wrap onto more lines than the guess assumed. Wrapping by hand
// means the actual line count — and so the actual height consumed — is
// always known.
export function wrapText(text: string, font: PDFFont, size: number, maxWidth: number): string[] {
  const lines: string[] = [];
  for (const paragraph of text.split("\n")) {
    if (paragraph.length === 0) {
      lines.push("");
      continue;
    }
    let current = "";
    for (const word of paragraph.split(" ")) {
      const candidate = current ? `${current} ${word}` : word;
      if (font.widthOfTextAtSize(candidate, size) <= maxWidth) {
        current = candidate;
        continue;
      }
      if (current) lines.push(current);
      // A single word wider than the whole line (a URL, a long reference
      // number) is split across lines rather than left to run past the edge.
      current = "";
      for (const char of word) {
        if (current && font.widthOfTextAtSize(current + char, size) > maxWidth) {
          lines.push(current);
          current = char;
        } else {
          current += char;
        }
      }
    }
    lines.push(current);
  }
  return lines;
}

/**
 * For one-line slots (an amount, an invoice number, a header name): the
 * largest size between `size` and `minSize` at which `text` fits in
 * `maxWidth`, truncated with "…" only if it still doesn't fit at `minSize`.
 */
export function fitText(text: string, font: PDFFont, size: number, maxWidth: number, minSize = 6): { text: string; size: number } {
  let fitted = size;
  while (fitted > minSize && font.widthOfTextAtSize(text, fitted) > maxWidth) fitted -= 0.5;
  if (font.widthOfTextAtSize(text, fitted) <= maxWidth) return { text, size: fitted };
  let cut = text;
  while (cut.length > 1 && font.widthOfTextAtSize(`${cut}…`, fitted) > maxWidth) cut = cut.slice(0, -1);
  return { text: `${cut.trimEnd()}…`, size: fitted };
}

/** Draws `text` shrunk/truncated to fit `maxWidth` (see fitText), left-aligned at x or right-aligned to `right`. */
export function drawFitted(
  page: PDFPage,
  text: string,
  opts: { x?: number; right?: number; y: number; font: PDFFont; size: number; maxWidth: number; minSize?: number; color?: ReturnType<typeof rgb> }
) {
  const fitted = fitText(text, opts.font, opts.size, opts.maxWidth, opts.minSize);
  const x = opts.right != null ? opts.right - opts.font.widthOfTextAtSize(fitted.text, fitted.size) : opts.x ?? 0;
  page.drawText(fitted.text, { x, y: opts.y, size: fitted.size, font: opts.font, color: opts.color });
}

/**
 * Top-down drawing position that moves onto a fresh page when the next
 * block wouldn't fit above the bottom margin — the Classic and Care
 * Recipient layouts draw everything through one of these, so a long
 * invoice continues on page 2 instead of running off the bottom.
 */
export class PageCursor {
  page: PDFPage;
  y: number;
  constructor(private pdfDoc: PDFDocument, page?: PDFPage) {
    this.page = page ?? pdfDoc.addPage(PAGE_SIZE);
    this.y = PAGE_SIZE[1] - MARGIN;
  }
  /** Starts a new page if fewer than `height` points are left; true if it did. */
  ensure(height: number): boolean {
    if (this.y - height >= MARGIN) return false;
    this.page = this.pdfDoc.addPage(PAGE_SIZE);
    this.y = PAGE_SIZE[1] - MARGIN;
    return true;
  }
}

/** drawWrappedText through a PageCursor, one line at a time, so a long
 * block of notes/footer text breaks across pages. */
export function drawWrappedTextPaged(
  cursor: PageCursor,
  text: string,
  opts: { x: number; font: PDFFont; size: number; maxWidth: number; lineHeight: number; color?: ReturnType<typeof rgb> }
) {
  for (const line of wrapText(text, opts.font, opts.size, opts.maxWidth)) {
    cursor.ensure(opts.lineHeight);
    cursor.page.drawText(line, { x: opts.x, y: cursor.y, size: opts.size, font: opts.font, color: opts.color });
    cursor.y -= opts.lineHeight;
  }
}

// Draws hand-wrapped text top-down from `y` and returns the total height
// consumed, so the caller can advance `y` by the real amount rather than a
// fixed guess.
export function drawWrappedText(
  page: PDFPage,
  text: string,
  opts: { x: number; y: number; font: PDFFont; size: number; maxWidth: number; lineHeight: number; color?: ReturnType<typeof rgb> }
): number {
  const lines = wrapText(text, opts.font, opts.size, opts.maxWidth);
  let cursorY = opts.y;
  for (const line of lines) {
    page.drawText(line, { x: opts.x, y: cursorY, size: opts.size, font: opts.font, color: opts.color });
    cursorY -= opts.lineHeight;
  }
  return lines.length * opts.lineHeight;
}

export type InvoicePdfInput = {
  seq: number;
  stripeInvoiceNumber: string | null;
  invoiceNumber: string | null;
  status: string;
  stripeInvoiceId: string | null;
  issueDate: Date;
  dueDate: Date | null;
  /** The service period this invoice covers — Care Recipient invoices only
   * (see generateCareRecipientInvoicePdf); staff-entered, never derived. */
  periodStart: Date | null;
  periodEnd: Date | null;
  notes: string | null;
  total: number | null;
  taxAmount: number | null;
  amountPaid: number | null;
  paidAt: Date | null;
  client: {
    name: string;
    businessName: string | null;
    billingAddressLine1: string | null;
    billingCity: string | null;
    billingState: string | null;
    billingPostalCode: string | null;
    projects: { name: string }[];
    businessEmail?: string | null;
    /** First contact, else first owner — "Attn:" and email under Bill To (invoiceContact). */
    contacts?: { name: string; email: string | null }[];
    owners?: { name: string; email?: string | null }[];
  };
  /** Manual invoices only — who this bills for, if a Care Recipient (see
   * Invoice.careRecipientId). When set, the Bill To block addresses the
   * actual payer instead of the agency. */
  careRecipient?: {
    name: string;
    address: string | null;
    billingContactName: string | null;
  } | null;
  /** lineDate: when the charge was added (the Modern layout's Date column;
   * null falls back to issueDate). */
  lineItems: { id?: string; description: string; quantity: number; unitPrice: number; lineDate?: Date | null }[];
  /** Recorded payments, for each line's paid/due (see lineBalances) — and,
   * with their date/method/reference, the Modern layout's "Payments
   * received" table. */
  payments?: {
    amount: number;
    lineItemId: string | null;
    paidAt?: Date;
    paymentMethod?: string;
    reference?: string | null;
    payerName?: string | null;
  }[];
  /** "Handled By" on every layout — the picked staff member, else the
   * creator (see handledByName). "Owner's Name" comes from client.owners. */
  createdBy?: { name: string } | null;
  handledBy?: { name: string } | null;
  /** Which InvoiceProfile this invoice was billed under — see src/lib/invoice-profiles.ts. */
  logo?: { bytes: Uint8Array; mimeType: string } | null;
  footerText?: string | null;
  /** Printed where the logo would go when there isn't one. Falls back to the organization's name. */
  profileName?: string | null;
  /** The profile's address/phone/email/payment instructions (Modern layout only). */
  sender?: SenderDetails | null;
  /** The profile's heading for the quantity column; unset keeps the old
   * Hours (manual) / Quantity (Stripe-bound) default. */
  quantityLabel?: QuantityLabelId | null;
  /** The client's open invoices, this one included — the "To be paid"
   * section (Classic and Modern). Empty/absent hides it (see loadToBePaid). */
  toBePaid?: ToBePaidRow[];
};

/** Today, "YYYY-MM-DD", where the business is. */
export function businessToday(): string {
  return toDateInputValue(new Date(), DEFAULT_TIMEZONE);
}

/** A "To be paid" row's status: past due, due now, or not due yet. */
export function toBePaidStatus(row: ToBePaidRow, today = businessToday()): "Overdue" | "Due" | "Upcoming" {
  const day = row.dueDate ? calendarDay(row.dueDate) : today;
  return day < today ? "Overdue" : row.upcoming ? "Upcoming" : "Due";
}

export const money = formatMoney;

/** "Acme Home Care" (joined, a client is occasionally in more than one
 * Project) or null when the client isn't in any — shared by the invoice
 * and receipt PDFs so a printed document always shows which project it's
 * for, same as the Project column on the Invoices table. */
export function projectLabel(client: { projects: { name: string }[] }): string | null {
  return client.projects.length > 0 ? client.projects.map((p) => p.name).join(", ") : null;
}

/** Draws the org's logo (see InvoiceProfile) at (x, y) sized to `height`,
 * or the profile's plain name as a bold wordmark when there isn't one —
 * shared by both the invoice and receipt PDF headers. pdf-lib only embeds
 * PNG/JPEG, which is all the admin upload form accepts. */
export async function drawLogoOrName(
  pdfDoc: PDFDocument,
  page: PDFPage,
  opts: {
    x: number;
    y: number;
    boldFont: PDFFont;
    logo?: { bytes: Uint8Array; mimeType: string } | null;
    profileName?: string | null;
    height?: number;
    /** Room before whatever sits to the right (the INVOICE/RECEIPT title). */
    maxWidth?: number;
  }
) {
  const maxWidth = opts.maxWidth ?? 300;
  if (opts.logo) {
    const image =
      opts.logo.mimeType === "image/png" ? await pdfDoc.embedPng(opts.logo.bytes) : await pdfDoc.embedJpg(opts.logo.bytes);
    // Scaled to the target height, then down again if that's too wide.
    const height = Math.min(opts.height ?? 56, (image.height / image.width) * maxWidth);
    const width = (image.width / image.height) * height;
    page.drawImage(image, { x: opts.x, y: opts.y - height + 14, width, height });
  } else {
    drawFitted(page, opts.profileName ?? (await currentOrganization()).name, {
      x: opts.x,
      y: opts.y,
      font: opts.boldFont,
      size: 20,
      minSize: 11,
      maxWidth,
    });
  }
}

export async function generateInvoicePdf(invoice: InvoicePdfInput): Promise<Uint8Array> {
  const pdfDoc = await PDFDocument.create();
  const font = await embedPdfFont(pdfDoc, StandardFonts.Helvetica);
  const boldFont = await embedPdfFont(pdfDoc, StandardFonts.HelveticaBold);

  const cursor = new PageCursor(pdfDoc);
  const page = cursor.page;
  const right = PAGE_SIZE[0] - MARGIN;
  // The left column stops short of the dates on the right.
  const rightX = right - 160;
  const leftWidth = rightX - MARGIN - 12;

  await drawLogoOrName(pdfDoc, page, {
    x: MARGIN,
    y: cursor.y,
    boldFont,
    logo: invoice.logo,
    profileName: invoice.profileName,
    maxWidth: right - 110 - MARGIN,
  });
  page.drawText("INVOICE", { x: right - boldFont.widthOfTextAtSize("INVOICE", 20), y: cursor.y, size: 20, font: boldFont });
  drawFitted(page, displayInvoiceNumber(invoice), {
    right,
    y: cursor.y - 20,
    size: 11,
    minSize: 7,
    maxWidth: 220,
    font,
    color: rgb(0.4, 0.4, 0.4),
  });

  // Dates, right column
  let ry = PAGE_SIZE[1] - MARGIN - 60;
  page.drawText(`Issued: ${formatCalendarDate(invoice.issueDate)}`, { x: rightX, y: ry, size: 10, font });
  ry -= 15;
  if (invoice.dueDate) {
    page.drawText(`Due: ${formatCalendarDate(invoice.dueDate)}`, { x: rightX, y: ry, size: 10, font });
    ry -= 15;
  }
  const handledBy = handledByName(invoice);
  if (handledBy) {
    drawFitted(page, `Handled By: ${handledBy}`, { x: rightX, y: ry, size: 10, minSize: 7, maxWidth: right - rightX, font });
    ry -= 15;
  }

  cursor.y -= 60;
  const project = projectLabel(invoice.client);
  if (project) {
    drawWrappedTextPaged(cursor, `Project: ${project}`, {
      x: MARGIN,
      font,
      size: 9,
      maxWidth: leftWidth,
      lineHeight: 12,
      color: rgb(0.5, 0.5, 0.5),
    });
    cursor.y -= 4;
  }

  // Bill to — a Care Recipient invoice addresses the actual payer (their
  // billing contact if one's on file, else the recipient themselves)
  // instead of the licensing agency, since the point of tagging a
  // recipient at all is billing the person who receives/pays for care.
  const recipient = invoice.careRecipient;
  const billTo = recipient ? recipient.billingContactName || recipient.name : invoice.client.businessName ?? invoice.client.name;
  page.drawText("Bill to", { x: MARGIN, y: cursor.y, size: 9, font, color: rgb(0.5, 0.5, 0.5) });
  cursor.y -= 14;
  drawWrappedTextPaged(cursor, billTo, { x: MARGIN, font: boldFont, size: 12, maxWidth: leftWidth, lineHeight: 15 });
  if (recipient?.billingContactName && recipient.billingContactName !== recipient.name) {
    drawWrappedTextPaged(cursor, `Care of: ${recipient.name}`, {
      x: MARGIN,
      font,
      size: 10,
      maxWidth: leftWidth,
      lineHeight: 14,
      color: rgb(0.3, 0.3, 0.3),
    });
  }
  // The client's contact (name and email), so the invoice reaches and is
  // matched to the right person.
  const contact = recipient ? null : invoiceContact(invoice.client);
  const owners = ownerNamesLabel(invoice.client);
  for (const line of [
    owners ? `Owner's Name: ${owners}` : "",
    contact?.name ? `Attn: ${contact.name}` : "",
    contact?.email ?? "",
  ].filter(Boolean)) {
    drawWrappedTextPaged(cursor, line, { x: MARGIN, font, size: 10, maxWidth: leftWidth, lineHeight: 14, color: rgb(0.3, 0.3, 0.3) });
  }
  const addressLine = recipient
    ? recipient.address ?? ""
    : [invoice.client.billingAddressLine1, invoice.client.billingCity, invoice.client.billingState, invoice.client.billingPostalCode]
        .filter(Boolean)
        .join(", ");
  if (addressLine) {
    drawWrappedTextPaged(cursor, addressLine, {
      x: MARGIN,
      font,
      size: 10,
      maxWidth: leftWidth,
      lineHeight: 14,
      color: rgb(0.3, 0.3, 0.3),
    });
  }
  cursor.y = Math.min(cursor.y, ry) - 30;

  // Line items table — Description / Amount / Amount Due / Amount Paid: a
  // running invoice, where each line shows what's still owed on it (see
  // lineBalances). QTY isn't a column; a line with a quantity other than
  // one keeps it in its description. Descriptions wrap and each row is as
  // tall as its text; the header repeats at the top of a continuation page.
  const cols = [
    { label: "Description", x: MARGIN, width: 236 },
    { label: "Amount", x: MARGIN + 246, width: 80 },
    { label: "Amount Due", x: MARGIN + 336, width: 80 },
    { label: "Amount Paid", x: MARGIN + 426, width: right - MARGIN - 426 },
  ];
  const isVoid = invoice.status === "VOID";
  const balances = lineBalances(invoice.lineItems, invoice.amountPaid, invoice.payments);
  const today = businessToday();
  // A draft's PDF (a preview) splits the same way a sent one would.
  const split = dueNowAndUpcoming({ ...invoice, status: invoice.status === "DRAFT" ? "SENT" : invoice.status }, today);
  const drawHeader = () => {
    for (const col of cols) cursor.page.drawText(col.label, { x: col.x, y: cursor.y, size: 10, font: boldFont });
    cursor.y -= 6;
    cursor.page.drawLine({ start: { x: MARGIN, y: cursor.y }, end: { x: right, y: cursor.y }, thickness: 0.75, color: rgb(0.7, 0.7, 0.7) });
    cursor.y -= 18;
  };
  cursor.ensure(40);
  drawHeader();

  invoice.lineItems.forEach((li, i) => {
    const label = li.quantity === 1 ? li.description : `${li.description} (${li.quantity} × ${money(li.unitPrice)})`;
    const lines = wrapText(label, font, 10, cols[0].width);
    const upcomingLine = !isVoid && balances[i].due > 0 && lineDueDay(li, invoice) > upcomingAfter(invoice, today);
    // Room under the amount for "Due <date>" on a line not due yet.
    const height = Math.max(lines.length * 13 + 7, upcomingLine ? 26 : 0);
    if (cursor.ensure(height)) drawHeader();
    lines.forEach((line, n) => cursor.page.drawText(line, { x: cols[0].x, y: cursor.y - n * 13, size: 10, font }));
    const b = balances[i];
    drawFitted(cursor.page, money(b.amount), { x: cols[1].x, y: cursor.y, size: 10, font, maxWidth: cols[1].width });
    drawFitted(cursor.page, isVoid ? "—" : money(b.due), { x: cols[2].x, y: cursor.y, size: 10, font: boldFont, maxWidth: cols[2].width });
    if (upcomingLine) {
      // Not due yet (a retainer dated ahead): say when.
      drawFitted(cursor.page, `Due ${formatCalendarDate(new Date(lineDueDay(li, invoice)))}`, {
        x: cols[2].x,
        y: cursor.y - 11,
        size: 7.5,
        font,
        maxWidth: cols[2].width,
        color: rgb(0.15, 0.35, 0.65),
      });
    }
    drawFitted(cursor.page, money(b.paid), { x: cols[3].x, y: cursor.y, size: 10, font, maxWidth: cols[3].width });
    cursor.y -= height;
  });

  const subtotal = invoice.lineItems.reduce((sum, li) => sum + li.quantity * li.unitPrice, 0);
  const total = invoice.total ?? subtotal;
  const paid = invoice.amountPaid ?? 0;
  const balance = Math.max(0, total - paid);
  cursor.ensure(100);
  cursor.page.drawLine({
    start: { x: cols[1].x, y: cursor.y + 10 },
    end: { x: right, y: cursor.y + 10 },
    thickness: 0.5,
    color: rgb(0.8, 0.8, 0.8),
  });
  const totalRow = (label: string, value: string, bold: boolean) => {
    const f = bold ? boldFont : font;
    const size = bold ? 11 : 10;
    cursor.page.drawText(label, { x: cols[1].x, y: cursor.y, size, font: f, color: bold ? undefined : rgb(0.4, 0.4, 0.4) });
    drawFitted(cursor.page, value, { x: cols[3].x, y: cursor.y, size, font: f, maxWidth: cols[3].width });
    cursor.y -= 16;
  };
  totalRow("Subtotal", money(subtotal), false);
  if (invoice.taxAmount) totalRow("Tax", money(invoice.taxAmount), false);
  totalRow("Total", money(total), false);
  totalRow("Amount paid", money(paid), false);
  if (!isVoid && split.upcoming > 0) {
    totalRow("Upcoming (not yet due)", money(split.upcoming), false);
    totalRow("Total amount due now", money(split.dueNow), true);
  } else {
    totalRow("Total amount due", isVoid ? "VOID" : money(balance), true);
  }
  cursor.y -= 14;

  // Payment status
  let statusLine: string;
  if (invoice.status === "PAID") {
    statusLine = invoice.paidAt ? `Paid in full on ${formatCalendarDate(invoice.paidAt)}` : "Paid in full";
  } else if (invoice.status === "PARTIALLY_PAID") {
    statusLine = `Partially paid: ${money(paid)} of ${money(total)} received — ${money(balance)} remaining`;
  } else if (isVoid) {
    statusLine = "Void";
  } else if (split.upcoming > 0) {
    statusLine = `Amount due now: ${money(split.dueNow)} — ${money(split.upcoming)} upcoming`;
  } else {
    statusLine = `Amount due: ${money(balance)}`;
  }
  drawWrappedTextPaged(cursor, statusLine, {
    x: MARGIN,
    font: boldFont,
    size: 11,
    maxWidth: right - MARGIN,
    lineHeight: 14,
    color: rgb(0.1, 0.4, 0.2),
  });
  cursor.y -= 16;

  // To be paid — every open invoice on the client's account, so they see
  // the whole balance and not just this invoice's.
  if (invoice.toBePaid?.length) {
    const tbp = [
      { label: "Invoice", x: MARGIN, width: 150 },
      { label: "Issued", x: MARGIN + 156, width: 90 },
      { label: "Due", x: MARGIN + 252, width: 90 },
      { label: "Status", x: MARGIN + 348, width: 70 },
      { label: "Amount", x: MARGIN + 420, width: right - MARGIN - 420, right: true },
    ];
    const drawTbpHeader = () => {
      for (const col of tbp) {
        const w = boldFont.widthOfTextAtSize(col.label, 9);
        cursor.page.drawText(col.label, { x: col.right ? col.x + col.width - w : col.x, y: cursor.y, size: 9, font: boldFont });
      }
      cursor.y -= 6;
      cursor.page.drawLine({ start: { x: MARGIN, y: cursor.y }, end: { x: right, y: cursor.y }, thickness: 0.75, color: rgb(0.7, 0.7, 0.7) });
      cursor.y -= 15;
    };
    cursor.ensure(80);
    cursor.page.drawText("To be paid", { x: MARGIN, y: cursor.y, size: 12, font: boldFont });
    cursor.y -= 14;
    cursor.page.drawText("All open invoices on your account", { x: MARGIN, y: cursor.y, size: 9, font, color: rgb(0.45, 0.45, 0.45) });
    cursor.y -= 18;
    drawTbpHeader();
    for (const [n, row] of invoice.toBePaid.entries()) {
      // The last row keeps the total with it.
      if (cursor.ensure(n === invoice.toBePaid.length - 1 ? 50 : 16)) drawTbpHeader();
      const f = row.current ? boldFont : font;
      const status = toBePaidStatus(row);
      const late = status === "Overdue";
      const cells = [
        row.current ? `${row.number} (this invoice)` : row.number,
        formatCalendarDate(row.issueDate),
        row.dueDate ? formatCalendarDate(row.dueDate) : "Upon receipt",
        status,
        money(row.balance),
      ];
      tbp.forEach((col, i) =>
        drawFitted(cursor.page, cells[i], {
          ...(col.right ? { right: col.x + col.width } : { x: col.x }),
          y: cursor.y,
          size: 9,
          font: f,
          maxWidth: col.width,
          color: (i === 2 || i === 3) && late ? rgb(0.7, 0.15, 0.12) : i === 3 && status === "Upcoming" ? rgb(0.15, 0.35, 0.65) : undefined,
        })
      );
      cursor.y -= 15;
    }
    cursor.ensure(24);
    cursor.page.drawLine({ start: { x: tbp[3].x, y: cursor.y + 10 }, end: { x: right, y: cursor.y + 10 }, thickness: 0.5, color: rgb(0.8, 0.8, 0.8) });
    cursor.page.drawText("Total to be paid", { x: tbp[3].x - 20, y: cursor.y - 4, size: 11, font: boldFont });
    const owed = invoice.toBePaid.reduce((sum, r) => sum + r.balance, 0);
    drawFitted(cursor.page, money(owed), { right, y: cursor.y - 4, size: 11, font: boldFont, maxWidth: tbp[4].width });
    cursor.y -= 34;
  }

  if (invoice.notes) {
    cursor.ensure(30);
    cursor.page.drawText("Notes", { x: MARGIN, y: cursor.y, size: 9, font, color: rgb(0.5, 0.5, 0.5) });
    cursor.y -= 14;
    drawWrappedTextPaged(cursor, invoice.notes, { x: MARGIN, font, size: 10, maxWidth: right - MARGIN, lineHeight: 14 });
    cursor.y -= 20;
  }

  // Org-wide boilerplate (see InvoiceProfile) — always last, distinct from
  // the invoice's own notes above.
  if (invoice.footerText) {
    cursor.ensure(24);
    cursor.page.drawLine({
      start: { x: MARGIN, y: cursor.y + 14 },
      end: { x: right, y: cursor.y + 14 },
      thickness: 0.5,
      color: rgb(0.85, 0.85, 0.85),
    });
    drawWrappedTextPaged(cursor, invoice.footerText, {
      x: MARGIN,
      font,
      size: 8,
      maxWidth: right - MARGIN,
      lineHeight: 11,
      color: rgb(0.55, 0.55, 0.55),
    });
  }

  return pdfDoc.save();
}
