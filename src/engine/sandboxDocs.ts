// The pilot sandbox's documents (10 Dec 2026; src/sandbox/generator.ts, docs/pilot/sandbox.md): a generated or submitted
// invoice as the PDF a supplier sends, with a SANDBOX · TEST MONEY watermark, and the e-mail that carries it. The engine
// files them through its own inbox, as it files any invoice that arrives (src/engine/host.ts fileSandbox).
//
// The PDF prints the invoice's text (generator.ts invoiceText) one run of text per line, in reading order, so Purser's
// reader reads it as it reads a supplier's PDF; the layout (letterhead, title, bill-to, lines, sums, payment details) is
// set around those runs. The watermark and the footer are drawn last, after everything the reader needs.
//
// Host-agnostic: pdfkit only, no node: import (the cloud's engine renders in its Worker). Deterministic: the document's
// dates come from the invoice, so the same invoice gives the same bytes.
import PDFDocument from "pdfkit";
import { invoiceText, type SandboxInvoice } from "../sandbox/generator.js";

const INK = "#0b1220", MUTED = "#586174", LINE = "#e3e6ec", ACCENT = "#4382e8", MARK = "#b45309";

/** What every generated document says it is, in its properties and its watermark. */
export const SANDBOX_MARK = "SANDBOX · TEST MONEY";
// 17 Dec 2026: no word about accounts or payment here: the checks read such a line as talk about a bank, and every
// practice invoice carried "a line Purser's checks cannot read". The watermark says test money.
export const SANDBOX_FOOTER = "Purser pilot sandbox. Not a real invoice.";

/** The invoice as a PDF, laid out as a supplier's, watermarked SANDBOX · TEST MONEY. */
export function sandboxPdf(inv: SandboxInvoice, billTo: string): Promise<Buffer> {
  const lines = invoiceText(inv, billTo).split("\n");
  const at = new Date(`${inv.issueDate}T00:00:00Z`);
  const doc = new PDFDocument({ size: "A4", margin: 50, info: { Title: `Sandbox test invoice ${inv.invoiceNo} (fake)`, Author: inv.supplier.name, Subject: SANDBOX_MARK, Creator: "Purser pilot sandbox", Producer: "Purser pilot sandbox", CreationDate: at, ModDate: at,
    // An A2A task's document carries its key (a2a-<task id>, cloud/src/a2aCounterparty.ts): one task, one document, so
    // a retry after a lost answer is the same file (a duplicate the engine answers with its invoice), never a second one.
    ...(/^a2a-tsk_[0-9a-f]{32}$/.test(inv.key) ? { Keywords: inv.key } : {}) } });
  const chunks: Buffer[] = [];
  doc.on("data", (c: Buffer) => chunks.push(c));
  const done = new Promise<Buffer>((r) => doc.on("end", () => r(Buffer.concat(chunks))));
  const L = 50, W = 495;
  // The letterhead: the supplier's name, then its address and VAT number.
  doc.font("Helvetica-Bold").fontSize(15).fillColor(INK).text(lines[0]!, L, 50, { width: W });
  doc.font("Helvetica").fontSize(9.5).fillColor(MUTED).text(lines[1]!, { width: W }).text(lines[2]!, { width: W });
  doc.moveDown(0.8);
  // The title (Invoice, Factuur, Rechnung, Facture), then each line in order: numbers and dates, lines, sums, payment.
  doc.font("Helvetica-Bold").fontSize(18).fillColor(ACCENT).text(lines[3]!, { width: W });
  doc.moveDown(0.3);
  const ibanAt = lines.findIndex((l) => l.startsWith("IBAN:"));
  for (let k = 4; k < lines.length; k++) {
    const l = lines[k]!;
    // A sum line carries its amount; a VAT note that starts with the same word ("VAT reverse charged: ...") is prose,
    // laid out at full width so it stays on one line (17 Dec 2026: it broke in two and read as two odd lines).
    const sum = k < ibanAt && /^(Subtotal|Subtotaal|Nettobetrag|Net amount|VAT|BTW|MwSt|Total due|Totaal te betalen|Gesamtbetrag|Net à payer)/.test(l) && /\d[.,]\d{2}/.test(l);
    const total = /^(Total due|Totaal te betalen|Gesamtbetrag|Net à payer)/.test(l);
    const item = /^\d+ × /.test(l);
    if (k === ibanAt) { doc.moveDown(0.6); doc.moveTo(L, doc.y).lineTo(L + W, doc.y).strokeColor(LINE).lineWidth(1).stroke(); doc.moveDown(0.4); }
    doc.font(total ? "Helvetica-Bold" : "Helvetica").fontSize(total ? 12 : item ? 9.5 : 10).fillColor(INK)
      .text(l, sum ? L + 200 : L, undefined, { width: sum ? W - 200 : W, align: sum ? "right" : "left" });
  }
  // Last: the watermark across the page and the footer (after everything the reader needs).
  doc.save();
  doc.rotate(-35, { origin: [297, 420] });
  doc.font("Helvetica-Bold").fontSize(54).fillColor(MARK).fillOpacity(0.14).text(SANDBOX_MARK, 0, 400, { width: 595, align: "center", lineBreak: false });
  doc.restore();
  doc.fillOpacity(1).font("Helvetica").fontSize(8).fillColor(MARK).text(SANDBOX_FOOTER, L, 780, { width: W, align: "center", lineBreak: false });
  doc.end();
  return done;
}

/** RFC 2047 for a header with anything but printable ASCII. */
const header = (s: string) => (/^[\x20-\x7e]*$/.test(s) ? s : `=?UTF-8?B?${Buffer.from(s, "utf8").toString("base64")}?=`);
const wrap = (b64: string) => b64.replace(/(.{76})/g, "$1\r\n");
const rfc2822 = (iso: string) => new Date(`${iso}T08:30:00Z`).toUTCString().replace("GMT", "+0000");

/**
 * The e-mail that carries the PDF (RFC 822, multipart/mixed: the supplier's words, then the PDF). From a fictitious
 * address at an .example domain; X-Purser-Sandbox says what it is. The sender's verdict is not in the bytes: the
 * engine is handed it (pass, or fail for a spoofed sender), as the cloud hands Cloudflare's verdict for real mail.
 */
export function sandboxEml(inv: SandboxInvoice, pdf: Buffer, to: string, filename: string): Buffer {
  const e = inv.email!;
  const boundary = `sandbox-${inv.key.replace(/[^A-Za-z0-9-]/g, "-").slice(0, 40)}`;
  const text = `${e.body}\n\n--\n${SANDBOX_FOOTER}\n`;
  const lines = [
    `From: ${header(e.fromName)} <${e.from}>`, `To: <${to}>`, `Subject: ${header(e.subject)}`, `Date: ${rfc2822(inv.issueDate)}`,
    `Message-ID: <${inv.key.replace(/[^A-Za-z0-9.-]/g, "-")}@sandbox.purser.example>`, "MIME-Version: 1.0", "X-Purser-Sandbox: generated test e-mail, test money only",
    `Content-Type: multipart/mixed; boundary="${boundary}"`, "",
    `--${boundary}`, "Content-Type: text/plain; charset=utf-8", "Content-Transfer-Encoding: base64", "", wrap(Buffer.from(text, "utf8").toString("base64")),
    `--${boundary}`, `Content-Type: application/pdf; name="${filename}"`, `Content-Disposition: attachment; filename="${filename}"`, "Content-Transfer-Encoding: base64", "", wrap(pdf.toString("base64")),
    `--${boundary}--`, "",
  ];
  return Buffer.from(lines.join("\r\n"), "latin1");
}

/** The sender's verdict in words, as the cloud words Cloudflare's (cloud/src/mailAuth.ts): a pass, or a spoofed sender's fail. */
export const senderAuthOf = (inv: SandboxInvoice): string | undefined =>
  !inv.email ? undefined : inv.email.auth === "pass" ? "pass (spf=pass dkim=pass dmarc=pass; a generated sandbox e-mail)" : "fail (spf=fail dkim=none dmarc=fail; a sandbox scenario: a spoofed sender)";
