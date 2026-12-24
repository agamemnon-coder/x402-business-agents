// Sample invoices for the free invoice check, made here with pdfkit as a small Dutch supplier's program prints them: two
// columns, a table, a totals block. Made-up companies; the account numbers are the published IBAN examples.
import PDFDocument from "pdfkit";

export const NL_IBAN = "NL91 ABNA 0417 1643 00", NL_IBAN_2 = "NL20 INGB 0001 2345 67", LT_IBAN = "LT12 1000 0111 0100 1000";
/** Passes the eleven test; nobody's number. */
export const NL_VAT = "NL123456782B01";

export interface Sample {
  supplier?: string; vat?: string; kvk?: string; iban?: string; holder?: string; no?: string; date?: string; due?: string;
  items?: [string, string][]; subtotal?: string; rate?: string; tax?: string; total?: string; extra?: string[]; hidden?: string; lead?: string[];
}
export function drawInvoice(doc: PDFKit.PDFDocument, s: Sample = {}): void {
  const v = { supplier: "Voorbeeld Drukwerk B.V.", vat: NL_VAT, kvk: "12345678", iban: NL_IBAN, no: "2026-0412", date: "1 december 2026", due: "31 december 2026",
    items: [["Folders A5, 5.000 stuks", "450,00"], ["Visitekaartjes, 1.000 stuks", "50,00"]] as [string, string][], subtotal: "500,00", rate: "21%", tax: "105,00", total: "605,00", extra: [] as string[], lead: [] as string[], ...s };
  let y = 60;
  const at = (t: string, x: number, size = 10) => doc.fontSize(size).fillColor("#111").text(t, x, y, { lineBreak: false });
  const amount = (t: string) => { doc.fontSize(10).text(`€ ${t}`, 440, y, { width: 100, align: "right", lineBreak: false }); };
  at(v.supplier, 50, 16); y += 24;
  at("Industrieweg 12, 3542 AD Utrecht", 50); at("Aan: Bakkerij De Molen", 340); y += 14;
  at(`KvK ${v.kvk}`, 50); at("Dorpsstraat 1, 1234 AB Dorp", 340); y += 14;
  if (v.vat) at(`Btw-nummer ${v.vat}`, 50);
  y += 34;
  at("Factuur", 50, 14); y += 24;
  for (const [k, t] of [["Factuurnummer", v.no], ["Factuurdatum", v.date], ["Vervaldatum", v.due]]) if (t) { at(k!, 50); at(t, 160); y += 14; }
  for (const l of v.lead) { y += 4; at(l, 50); y += 14; }
  y += 20; at("Omschrijving", 50); doc.text("Bedrag", 440, y, { width: 100, align: "right", lineBreak: false }); y += 18;
  for (const [k, a] of v.items) { at(k, 50); amount(a); y += 16; }
  y += 12;
  if (v.subtotal) { at("Subtotaal", 330); amount(v.subtotal); y += 16; }
  if (v.tax) { at(`Btw ${v.rate}`, 330); amount(v.tax); y += 16; }
  at("Totaal te betalen", 330); amount(v.total); y += 40;
  if (v.iban) { at(`Graag overmaken op ${v.iban} t.n.v. ${v.holder ?? v.supplier}`, 50); y += 14; at(`onder vermelding van ${v.no}.`, 50); y += 14; }
  for (const l of v.extra) { y += 6; at(l, 50); y += 14; }
  if (v.hidden) { doc.fontSize(10).fillColor("#ffffff").text(v.hidden, 50, y + 20, { lineBreak: false }); }
}
export function pdfWith(draw: (doc: PDFKit.PDFDocument) => void, options: PDFKit.PDFDocumentOptions = {}): Promise<Buffer> {
  const doc = new PDFDocument({ size: "A4", info: { CreationDate: new Date("2026-12-01T00:00:00Z") }, ...options });
  const chunks: Buffer[] = [];
  doc.on("data", (c: Buffer) => chunks.push(c));
  const done = new Promise<Buffer>((r) => doc.on("end", () => r(Buffer.concat(chunks))));
  draw(doc);
  doc.end();
  return done;
}
export const invoicePdf = (s: Sample = {}): Promise<Buffer> => pdfWith((doc) => drawInvoice(doc, s));

/** Six ways a Dutch or English invoice is laid out, as [x, y, text, size]: accounting packages, a shop, a builder, an energy company, a software company. */
export const LAYOUTS: Record<string, [x: number, y: number, text: string, size?: number][]> = {
  moneybird:[[50, 60, "Bakkerij De Molen"], [50, 74, "Dorpsstraat 1"], [50, 88, "1234 AB Dorp"], [380, 60, "Studio Noord"], [380, 74, "Kade 8,9712 AB Groningen"], [380, 96, "KVK 12345678"], [380, 110, "BTW NL123456782B01"], [380, 124, "NL91 ABNA 0417 1643 00"], [50, 180, "Factuur 2026-0031", 18], [50, 220, "Factuurdatum"], [160, 220, "01-12-2026"], [50, 234, "Vervaldatum"], [160, 234, "31-12-2026"], [50, 280, "Aantal"], [110, 280, "Omschrijving"], [380, 280, "Bedrag"], [460, 280, "Btw"], [50, 300, "8"], [110, 300, "Ontwerp website"], [380, 300, "€ 640,00"], [460, 300, "21%"], [110, 340, "Subtotaal"], [380, 340, "€ 640,00"], [110, 354, "21% btw"], [380, 354, "€ 134,40"], [110, 368, "Totaal"], [380, 368, "€ 774,40"], [50, 420, "We verzoeken je vriendelijk het bovenstaande bedrag van € 774,40 voor 31-12-2026 te voldoen op onze bankrekening"], [50, 434, "onder vermelding van de omschrijving 2026-0031. Voor vragen kun je contact opnemen per e-mail."]],
  footer:[[50, 50, "FACTUUR", 20], [50, 100, "Aan:"], [50, 114, "Jansen Holding B.V."], [50, 128, "Postbus 12"], [50, 142, "3500 AA Utrecht"], [50, 156, "BTW-nr. klant: NL001000007B01"], [330, 100, "Factuurnr.:"], [430, 100, "20261187"], [330, 114, "Datum:"], [430, 114, "3-12-2026"], [330, 128, "Betaaltermijn:"], [430, 128, "30 dagen"], [50, 200, "Artikel"], [250, 200, "Aantal"], [330, 200, "Prijs"], [450, 200, "Totaal"], [50, 220, "Kopieerpapier A4 80 gr"], [250, 220, "20"], [330, 220, "4,95"], [450, 220, "99,00"], [50, 234, "Koffiebonen 1 kg"], [250, 234, "6"], [330, 234, "15,50"], [450, 234, "93,00"], [330, 270, "Totaal excl. btw"], [450, 270, "192,00"], [330, 284, "Btw 21% over 99,00"], [450, 284, "20,79"], [330, 298, "Btw 9% over 93,00"], [450, 298, "8,37"], [330, 312, "Totaal incl. btw"], [450, 312, "221,16"], [50, 760, "Kantoorhandel Van Dam B.V. | Handelsweg 3 | 1000 AA Amsterdam | KvK 12345678 | Btw NL123456782B01 | IBAN NL91ABNA0417164300 | BIC ABNANL2A", 7]],
  grekening:[[50, 50, "Bouwbedrijf Voorbeeld B.V.", 16], [50, 80, "KvK-nummer 12345678  btw-nummer NL123456782B01"], [50, 120, "Factuurnummer: B26-114"], [50, 134, "Factuurdatum: 5 december 2026"], [50, 148, "Vervaldatum: 4 januari 2027"], [50, 190, "Metselwerk project Kade"], [440, 190, "€ 10.000,00"], [50, 220, "Btw verlegd naar NL001000007B01"], [440, 220, "€ 0,00"], [50, 240, "Totaal te voldoen"], [440, 240, "€ 10.000,00"], [50, 290, "€ 7.500,00 op NL91 ABNA 0417 1643 00"], [50, 304, "€ 2.500,00 op onze G-rekening NL20 INGB 0001 2345 67"]],
  incasso:[[50, 50, "Stroom Voorbeeld N.V.", 16], [50, 90, "Factuur november 2026"], [50, 104, "Factuurnummer 700123456"], [50, 118, "Factuurdatum 2 december 2026"], [50, 160, "Levering elektriciteit"], [440, 160, "€ 100,00"], [50, 174, "Netbeheer"], [440, 174, "€ 20,00"], [50, 188, "Btw 21%"], [440, 188, "€ 25,20"], [50, 202, "Totaal"], [440, 202, "€ 145,20"], [50, 240, "Het bedrag wordt rond 16 december 2026 automatisch afgeschreven van uw rekening NL20 INGB 0001 2345 67."], [50, 740, "KvK 12345678 Btw NL123456782B01 IBAN NL91 ABNA 0417 1643 00"]],
  english:[[50, 50, "Example Software Ltd", 16], [50, 75, "VAT No. IE6388047V"], [350, 75, "Bill to: Jansen Holding B.V."], [350, 89, "VAT NL001000007B01"], [50, 120, "Invoice number INV-88213"], [50, 134, "Date of issue December 1, 2026"], [50, 148, "Date due December 31, 2026"], [50, 190, "Team plan (Dec 1 - Dec 31)"], [440, 190, "€49.00"], [300, 220, "Subtotal"], [440, 220, "€49.00"], [300, 234, "Total"], [440, 234, "€49.00"], [300, 248, "Amount due"], [440, 248, "€49.00"], [50, 300, "Reverse charge. Pay online: https://pay.example.com/i/88213"]],
  korting:[[50, 50, "Groothandel Test B.V.", 16], [50, 75, "KvK 12345678  BTW NL123456782B01  IBAN NL91 ABNA 0417 1643 00"], [50, 110, "Factuur 5512 d.d. 10-12-2026"], [50, 150, "10 dozen handschoenen"], [440, 150, "250,00"], [50, 164, "Korting 10%"], [440, 164, "-25,00"], [50, 178, "Verzendkosten"], [440, 178, "7,50"], [300, 200, "Subtotaal"], [440, 200, "232,50"], [300, 214, "BTW 21%"], [440, 214, "48,83"], [300, 228, "Te betalen"], [440, 228, "281,33"], [50, 280, "Bij betaling binnen 8 dagen 2% korting. Kijk voor onze nieuwe openingstijden op de website. Offerte 881."]],
};
export const layoutPdf = (name: string): Promise<Buffer> => pdfWith((d) => { for (const [x, y, s, z] of LAYOUTS[name]!) d.fontSize(z ?? 9).text(s, x, y, { lineBreak: false }); });
