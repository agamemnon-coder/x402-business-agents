// PDFs for the payables tests, made with pdfkit: one with the given text as its text layer, and one with no text
// at all (as a scanner makes it).
import { deflateSync } from "node:zlib";
import PDFDocument from "pdfkit";

export function render(draw: (doc: PDFKit.PDFDocument) => void, options: PDFKit.PDFDocumentOptions = {}): Promise<Buffer> {
  const doc = new PDFDocument({ ...options, info: { ...options.info, CreationDate: new Date("2026-11-01T00:00:00Z") } });
  const chunks: Buffer[] = [];
  doc.on("data", (c: Buffer) => chunks.push(c));
  const done = new Promise<Buffer>((r) => doc.on("end", () => r(Buffer.concat(chunks))));
  draw(doc);
  doc.end();
  return done;
}

export const pdfOf = (text: string): Promise<Buffer> => render((doc) => { for (const line of text.split("\n")) doc.text(line); });
export const scanPdf = (width = 300): Promise<Buffer> => render((doc) => { doc.rect(50, 50, width, 200).fill("#888"); });

/** An e-mail (RFC 822) with one PDF attached, as a mail client saves it; `xml` is an e-invoice sent beside it. */
export function emlWith(pdf: Buffer, filename = "invoice.pdf", body = "Please find our invoice attached.", xml?: string): Buffer {
  const b = "=_boundary_42";
  return Buffer.from([
    "From: Accounts <accounts@supplier.example>",
    "To: payables@northwind.example",
    "Subject: Invoice",
    "Date: Mon, 02 Nov 2026 09:00:00 +0100",
    "MIME-Version: 1.0",
    `Content-Type: multipart/mixed; boundary="${b}"`,
    "",
    `--${b}`,
    "Content-Type: text/plain; charset=utf-8",
    "",
    body,
    `--${b}`,
    `Content-Type: application/pdf; name="${filename}"`,
    `Content-Disposition: attachment; filename="${filename}"`,
    "Content-Transfer-Encoding: base64",
    "",
    pdf.toString("base64").replace(/.{76}/g, "$&\r\n"),
    ...(xml ? [`--${b}`, 'Content-Type: application/xml; name="invoice.xml"', 'Content-Disposition: attachment; filename="invoice.xml"', "Content-Transfer-Encoding: base64", "", Buffer.from(xml).toString("base64").replace(/.{76}/g, "$&\r\n")] : []),
    `--${b}--`,
    "",
  ].join("\r\n"));
}

/** A PDF of one page with so many pictures on it, each of `side` by `side` points and all white: next to nothing in the file, and large once opened. */
export function pageOfPictures(many: number, side: number): Buffer {
  const data = deflateSync(Buffer.alloc(side * side, 255), { level: 9 }), names = Array.from({ length: many }, (_, i) => i);
  const draw: Buffer = Buffer.from(names.map((i) => `q 300 0 0 60 ${40} ${700 - 70 * i} cm /I${i} Do Q`).join("\n"));
  const objects: Buffer[] = [
    Buffer.from("<< /Type /Catalog /Pages 2 0 R >>"), Buffer.from("<< /Type /Pages /Kids [3 0 R] /Count 1 >>"),
    Buffer.from(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents 4 0 R /Resources << /XObject << ${names.map((i) => `/I${i} ${5 + i} 0 R`).join(" ")} >> >> >>`),
    Buffer.concat([Buffer.from(`<< /Length ${draw.length} >>\nstream\n`), draw, Buffer.from("\nendstream")]),
    ...names.map(() => Buffer.concat([Buffer.from(`<< /Type /XObject /Subtype /Image /Width ${side} /Height ${side} /ColorSpace /DeviceGray /BitsPerComponent 8 /Filter /FlateDecode /Length ${data.length} >>\nstream\n`), data, Buffer.from("\nendstream")])),
  ];
  const parts: Buffer[] = [Buffer.from("%PDF-1.7\n")], at: number[] = [];
  let size = parts[0]!.length;
  const put = (b: Buffer) => { parts.push(b); size += b.length; };
  objects.forEach((o, i) => { at.push(size); put(Buffer.concat([Buffer.from(`${i + 1} 0 obj\n`), o, Buffer.from("\nendobj\n")])); });
  const from = size;
  put(Buffer.from(`xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${at.map((n) => `${String(n).padStart(10, "0")} 00000 n \n`).join("")}trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${from}\n%%EOF\n`));
  return Buffer.concat(parts);
}
