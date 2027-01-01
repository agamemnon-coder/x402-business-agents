// KSeF FA(2) intake (v1.7.0): a Polish structured invoice in the shape of the National e-Invoicing System's FA(2) schema
// (namespace http://crd.gov.pl/wzor/2023/06/29/12648/), read strictly from its XML into Purser's document model, as a
// Peppol UBL invoice is (src/ap/peppol.ts): no model reads anything, the fields come from their FA(2) places.
//
// 1. The XML is parsed by src/ap/xmlStrict.ts (no DTD, no entities beyond XML's five, UTF-8 only, size and depth caps).
//    A document that is not an FA(2) Faktura is refused: nothing is filed.
// 2. The fields: the seller (Podmiot1: Nazwa, NIP, address), the buyer (Podmiot2), the number (P_2), the issue date
//    (P_1), the currency (KodWaluty), the net and VAT per rate (P_13_x, P_14_x; P_14_xW, the VAT in PLN of an invoice in
//    another currency, is not added), the amount due (P_15), the lines (FaWiersz: P_7 name, P_8B quantity, P_9A net unit
//    price, P_11 net, P_12 rate), the payment (Platnosc: TerminPlatnosci/Termin, FormaPlatnosci, RachunekBankowy NrRB and
//    SWIFT; a Polish 26-digit account number is read as its PL IBAN).
// 3. Purser's own checks of what decides payment, each a rule named KSEF-* (KSEF_RULES): the sums (P_15 against the
//    P_13 and P_14 fields, the P_13 fields against the lines, each line against quantity times price), the currency an
//    ISO 4217 code, the seller's NIP and its checksum, the invoice number and the dates, an account for a transfer, a
//    due date when something is due, an IBAN's checksum. A broken rule holds the invoice for a person; a correction
//    (RodzajFaktury KOR, KOR_ZAL, KOR_ROZ) is a credit note, never paid; a third party (Podmiot3) is flagged.
// 4. An invoice that says it was paid (Zaplacono, DataZaplaty) or paid in part (ZnacznikZaplatyCzesciowej,
//    ZaplataCzesciowa) waits for a person (24 Dec 2026: the marks were not read, so a paid bill came in ready to pay).
//    What is left to pay is never worked out here: P_15 stays the amount read, and nobody can clear the part-paid hold
//    into paying all of it. So does one that is not paid by transfer, or that names a factor's account (FormaPlatnosci,
//    PlatnoscInna, RachunekBankowyFaktora). Every payment block of it is read, not only the first.
//
// Not covered: the FA(2) XSD and the Ministry's full validation, KSeF numbers and the UPO (receipt), FA(3), and fetching
// invoices from KSeF itself (that needs the company's KSeF token or certificate and the KSeF API: planned, not built).

import { accountAlone, ungrouped } from "../lib/iban.js";
import { inLines } from "./eInvoiceText.js";
import { pastBounds } from "./textBounds.js";
import type { Finding } from "./checkerCore.js";
import { ibanValid, type ApReading } from "./reading.js";
import { PeppolRefused, type PeppolInvoice, type PeppolLine, type PeppolPayment, type PeppolResult, type PeppolViolation } from "./peppol.js";
import { attr, child, kids, parseXmlStrict, XmlRefused, type XmlElement, type XmlLimits } from "./xmlStrict.js";

/** The FA(2) namespace (Ministerstwo Finansów, wzór 2023/06/29/12648). */
export const KSEF_FA2_NS = "http://crd.gov.pl/wzor/2023/06/29/12648/";
export const KSEF_MAX_BYTES = 8 * 1024 * 1024;
const LIMITS: XmlLimits = { maxBytes: KSEF_MAX_BYTES, maxDepth: 32, maxElements: 20_000, maxAttrs: 16, maxNameLength: 128, maxTextLength: 1024 * 1024 };

export const KSEF_RULES: Readonly<Record<string, string>> = {
  "KSEF-P2": "an invoice number (P_2)",
  "KSEF-P1": "an issue date (P_1) that is a date",
  "KSEF-CURRENCY": "the currency (KodWaluty) an ISO 4217 code",
  "KSEF-NIP": "the seller's NIP present, ten digits with a valid checksum",
  "KSEF-P15": "the amount due (P_15) equal to the net (P_13_x) and VAT (P_14_x) amounts together",
  "KSEF-P13-LINES": "the net amounts (P_13_x) together equal to the lines' net values (P_11)",
  "KSEF-LINE": "a line's net value (P_11) equal to quantity (P_8B) times net unit price (P_9A)",
  "KSEF-DUE": "a due date (TerminPlatnosci) when an amount is due",
  "KSEF-ACCOUNT": "an account (RachunekBankowy/NrRB) for a transfer (FormaPlatnosci 6)",
  "KSEF-ONCE": "each field that decides the payment written once",
  "KSEF-DEC": "amounts as plain decimals",
  "PURSER-IBAN": "an account written as an IBAN with a valid checksum",
};

/** A document that is not an FA(2) invoice Purser can read: nothing is filed. */
export class KsefRefused extends PeppolRefused {
  constructor(message: string, code: string) { super(message, code); this.name = "KsefRefused"; }
}

// ── Decimal arithmetic on strings, in millionths: amounts are exact, never floating point ──
const SCALE = 6;
const ONE = 10n ** BigInt(SCALE);
function micro(s: string): bigint | null {
  const m = /^\s*([+-])?(\d{1,15})(?:\.(\d{1,6}))?\s*$/.exec(s);
  if (!m) return null;
  const v = BigInt(m[2]!) * ONE + BigInt((m[3] ?? "").padEnd(SCALE, "0"));
  return m[1] === "-" ? -v : v;
}
function round2(v: bigint): bigint {
  const unit = 10n ** BigInt(SCALE - 2);
  const q = v / unit, r = v % unit, half = unit / 2n;
  return (r >= half ? q + 1n : r <= -half ? q - 1n : q) * unit;
}
function money(v: bigint): string {
  const c = round2(v) / 10n ** BigInt(SCALE - 2);
  const neg = c < 0n, a = neg ? -c : c;
  return `${neg ? "-" : ""}${a / 100n}.${String(a % 100n).padStart(2, "0")}`;
}
const fmt = (s: string) => { const v = micro(s); return v === null ? "" : money(v); };
const sum = (xs: (bigint | null)[]) => xs.reduce<bigint>((a, b) => a + (b ?? 0n), 0n);

const t = (el: XmlElement | null | undefined) => (el?.text ?? "").trim();
const at = (el: XmlElement | null | undefined, ...path: string[]): XmlElement | null => {
  let cur: XmlElement | null = el ?? null;
  for (const local of path) cur = child(cur, KSEF_FA2_NS, local);
  return cur;
};
const isDate = (s: string) => /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(`${s}T00:00:00Z`)) && new Date(`${s}T00:00:00Z`).toISOString().startsWith(s);

/** The NIP's checksum: weights 6 5 7 2 3 4 5 6 7 over the first nine digits, mod 11, equal to the tenth (10 never is). */
export function nipValid(nip: string): boolean {
  if (!/^\d{10}$/.test(nip)) return false;
  const w = [6, 5, 7, 2, 3, 4, 5, 6, 7];
  const c = w.reduce((s, k, i) => s + k * Number(nip[i]), 0) % 11;
  return c !== 10 && c === Number(nip[9]);
}

/** An account as FA(2) writes it, as an IBAN when it is one: a Polish 26-digit number gets its PL. */
function accountOf(nrRb: string): string {
  const digits = ungrouped(nrRb);
  return /^\d{26}$/.test(digits) ? `PL${digits}` : accountAlone(nrRb.toUpperCase());
}

/**
 * What the invoice itself says was paid already (Platnosc). Any trace counts, whatever its value or how often: a mark
 * that cannot be read is a question for a person, not a reason to pay. The two marks are FA(2)'s; "2" beside the part
 * mark is how FA(3) writes "all of it, in several parts".
 */
function paidFindings(platnosci: XmlElement[], currency: string): Finding[] {
  const all = (local: string) => platnosci.flatMap((p) => kids(p, KSEF_FA2_NS, local));
  const clean = (s: string) => s.replace(/[^\p{L}\p{N} .,:+-]/gu, "").slice(0, 30);
  const mark = all("Zaplacono"), dates = all("DataZaplaty"), partMark = all("ZnacznikZaplatyCzesciowej"), parts = all("ZaplataCzesciowa");
  const out: Finding[] = [];
  if (mark.length || dates.length || partMark.some((x) => t(x) === "2")) {
    const on = dates.slice(0, 5).map((x) => clean(t(x))).filter(Boolean).join(", ");
    out.push({ code: "paid_claim", level: "review", detail: `the invoice is marked already paid (${mark.length ? "Zaplacono" : dates.length ? "DataZaplaty" : "ZnacznikZaplatyCzesciowej 2"}${on ? `, ${on}` : ""}): a person looks in the ledger and at the bank first, so it is not paid twice` });
  }
  if (partMark.length || parts.length) {
    const said = parts.slice(0, 5).map((x) => {
      const amount = clean(t(child(x, KSEF_FA2_NS, "KwotaZaplatyCzesciowej"))), on = clean(t(child(x, KSEF_FA2_NS, "DataZaplatyCzesciowej")));
      return `${amount ? `${clean(currency)} ${amount}` : "no amount"}${on ? ` on ${on}` : ""}`;
    });
    out.push({ code: "ksef_part_paid", level: "review", detail: `part of this invoice is already paid (${said.length ? `it says ${said.join("; ")}${parts.length > 5 ? "; and more" : ""}` : "it does not say how much"}). Purser does not work out the rest and does not pay the whole: ask the supplier for an invoice for the rest` });
  }
  return out;
}
/** FA(2)'s fields of free text that every word check reads. */
const FREE_TEXT: ReadonlySet<string> = new Set(["StopkaFaktury", "DodatkowyOpis", "OpisPlatnosci", "TerminOpis"]);

/** The net (P_13_x) and VAT (P_14_x) fields of FA(2), per rate group. */
const NET_FIELDS = ["P_13_1", "P_13_2", "P_13_3", "P_13_4", "P_13_5", "P_13_6_1", "P_13_6_2", "P_13_6_3", "P_13_7", "P_13_8", "P_13_9", "P_13_10", "P_13_11"];
const TAX_FIELDS = ["P_14_1", "P_14_2", "P_14_3", "P_14_4", "P_14_5"];
const GROUP: Record<string, { category: string; percent: string }> = {
  P_13_1: { category: "S", percent: "23" }, P_13_2: { category: "S", percent: "8" }, P_13_3: { category: "S", percent: "5" }, P_13_4: { category: "S", percent: "" },
  P_13_5: { category: "S", percent: "" }, P_13_6_1: { category: "Z", percent: "0" }, P_13_6_2: { category: "K", percent: "0" }, P_13_6_3: { category: "G", percent: "0" },
  P_13_7: { category: "E", percent: "0" }, P_13_8: { category: "O", percent: "0" }, P_13_9: { category: "O", percent: "0" }, P_13_10: { category: "AE", percent: "0" }, P_13_11: { category: "AE", percent: "0" },
};

/** FormaPlatnosci that is not a transfer (6), in words. Credit (5) says when it is paid and not how, so a person asks. */
const OTHER_FORMS: Readonly<Record<string, string>> = { "1": "cash", "2": "card", "3": "voucher", "4": "cheque", "5": "credit", "7": "mobile payment" };

/**
 * Other sums the invoice sets off against its total (Rozliczenie: SumaObciazen, SumaOdliczen, DoZaplaty, DoRozliczenia), as
 * a line for its text; "" when it says nothing, or a settlement that leaves P_15 as it is. 24 Dec 2026: none of it was
 * read, and P_15 was paid in full. Code works out no other amount from it: a person asks what is still owed. What was
 * paid before it (Platnosc) is paidFindings.
 */
function settlementOf(fa: XmlElement, currency: string, p15: bigint | null): string {
  // Every element of a name, not the first alone: nothing here checks the XSD, which allows one Rozliczenie.
  const every = (els: readonly XmlElement[], local: string) => els.flatMap((el) => kids(el, KSEF_FA2_NS, local));
  const P = (els: readonly XmlElement[], local: string) => every(els, local).map((el) => t(el).replace(/\s+/g, " ").slice(0, 80)).filter(Boolean);
  const says = (x: string) => micro(x) !== 0n;
  const shown = (x: string) => `${currency} ${fmt(x) || x}`;
  const rs = every([fa], "Rozliczenie");
  // The printed sum, and the amounts it is made of where it is not their sum: neither is dropped for the other.
  const side = (name: string, total: string, each: string) => {
    const xs = every(rs, each).filter((x) => P([x], "Kwota").some(says)), amounts = xs.flatMap((x) => P([x], "Kwota")), sums = P(rs, total);
    if (!amounts.length && !sums.some(says)) return [];
    const reasons = P(xs, "Powod").join(", ").slice(0, 200), why = reasons ? ` (${reasons})` : "";
    const apart = sums.length > 0 && amounts.length > 0 && (amounts.some((x) => micro(x) === null) || sum(amounts.map(micro)) !== sum(sums.map(micro)));
    return [`${name} ${(sums.length ? sums : amounts).map(shown).join(", ")}${apart ? `, of which ${amounts.map(shown).join(", ")}` : ""}${why}`];
  };
  const toPay = P(rs, "DoZaplaty"), over = P(rs, "DoRozliczenia").filter(says);
  const settles = [...side("charges", "SumaObciazen", "Obciazenia"), ...side("deductions", "SumaOdliczen", "Odliczenia"), ...(over.length ? [`overpaid or to be settled ${over.map(shown).join(", ")}`] : [])];
  return settles.length || toPay.some((x) => micro(x) !== p15) ? `Settlement: ${[...settles, ...toPay.map((x) => `to pay ${shown(x)}`)].join(", ")}` : "";
}

/** Parses and checks a KSeF FA(2) invoice; throws KsefRefused when it cannot be read as one. */
export function receiveKsef(bytes: Uint8Array | string): PeppolResult {
  let root: XmlElement;
  try {
    root = parseXmlStrict(bytes, LIMITS);
  } catch (e) {
    if (e instanceof XmlRefused) throw new KsefRefused(`not read: ${e.message}`, `xml_${e.code}`);
    throw e;
  }
  if (root.ns !== KSEF_FA2_NS || root.local !== "Faktura") throw new KsefRefused(`not a KSeF FA(2) invoice: the root is {${root.ns.slice(0, 80)}}${root.local.slice(0, 40)}`, "not_ksef");
  const fa = child(root, KSEF_FA2_NS, "Fa");
  if (!fa) throw new KsefRefused("not a KSeF FA(2) invoice: no Fa element", "not_ksef");

  const v: PeppolViolation[] = [];
  const broke = (rule: string, message: string) => v.push({ rule, message });
  const F = (local: string) => t(child(fa, KSEF_FA2_NS, local));
  const seller = at(root, "Podmiot1");
  const sellerId = at(seller, "DaneIdentyfikacyjne");
  const nip = t(child(sellerId, KSEF_FA2_NS, "NIP"));
  const addr = at(seller, "Adres");
  const currency = F("KodWaluty");
  const kind = F("RodzajFaktury");
  const platnosc = child(fa, KSEF_FA2_NS, "Platnosc");
  const due = kids(platnosc, KSEF_FA2_NS, "TerminPlatnosci").map((x) => t(child(x, KSEF_FA2_NS, "Termin"))).find(Boolean) ?? "";
  const form = t(child(platnosc, KSEF_FA2_NS, "FormaPlatnosci"));
  const payments: PeppolPayment[] = kids(fa, KSEF_FA2_NS, "Platnosc").flatMap((x) => kids(x, KSEF_FA2_NS, "RachunekBankowy")).map((rb) => ({
    code: `ksef:${form || "?"}`, paymentId: "", account: accountOf(t(child(rb, KSEF_FA2_NS, "NrRB"))), accountName: t(child(rb, KSEF_FA2_NS, "NazwaBanku")),
    bic: t(child(rb, KSEF_FA2_NS, "SWIFT")).replace(/\s+/g, "").toUpperCase(), dueDate: due,
  }));
  if (!payments.length && form) payments.push({ code: `ksef:${form}`, paymentId: "", account: "", accountName: "", bic: "", dueDate: due });
  const lineEls = kids(fa, KSEF_FA2_NS, "FaWiersz");
  const lines: PeppolLine[] = lineEls.map((l) => {
    const L = (local: string) => t(child(l, KSEF_FA2_NS, local));
    return { id: L("NrWierszaFa"), name: L("P_7"), description: "", quantity: L("P_8B"), net: L("P_11"), category: "", percent: L("P_12") };
  });
  const nets = NET_FIELDS.map((k) => [k, F(k)] as const).filter(([, x]) => x !== "");
  const taxes = TAX_FIELDS.map((k) => F(k)).filter((x) => x !== "");
  for (const [k, x] of nets) if (micro(x) === null) broke("KSEF-DEC", `${k} "${x.slice(0, 30)}" is not a decimal amount`);
  for (const x of taxes) if (micro(x) === null) broke("KSEF-DEC", `a P_14 amount "${x.slice(0, 30)}" is not a decimal amount`);
  const net = sum(nets.map(([, x]) => micro(x)));
  const tax = sum(taxes.map((x) => micro(x)));
  const p15 = micro(F("P_15"));
  if (F("P_15") && p15 === null) broke("KSEF-DEC", `P_15 "${F("P_15").slice(0, 30)}" is not a decimal amount`);
  const third = at(root, "Podmiot3");
  const thirdName = t(at(third, "DaneIdentyfikacyjne", "Nazwa"));

  // What the seller wrote in words: the footer, the extra descriptions, how and when it is paid.
  const words: XmlElement[] = [];
  const collect = (el: XmlElement) => { for (const c of el.children) { if (c.ns === KSEF_FA2_NS && FREE_TEXT.has(c.local)) words.push(c); collect(c); } };
  collect(root);
  // An extra description is a name and its value, and every one there is: one line, so a sentence split over the two is still read as one.
  const said = (el: XmlElement) => (el.local === "DodatkowyOpis" ? el.children.filter((c) => c.ns === KSEF_FA2_NS && (c.local === "Klucz" || c.local === "Wartosc")).map(t).filter(Boolean).join(" ") : t(el));
  const credits = /^KOR/.test(kind) ? t(at(root, "Fa", "DaneFaKorygowanej", "NrFaKorygowanej")) : "";
  const invoice: PeppolInvoice = {
    kind: /^KOR/.test(kind) ? "credit_note" : "invoice", typeCode: kind,
    id: F("P_2"), issueDate: F("P_1"), dueDate: due, currency,
    customizationId: `KSeF ${attr(at(root, "Naglowek", "KodFormularza"), "kodSystemowy") ?? "FA"}`, profileId: t(at(root, "Naglowek", "WariantFormularza")),
    seller: { name: t(child(sellerId, KSEF_FA2_NS, "Nazwa")), tradingName: "", vatId: nip ? `PL${nip}` : "", endpoint: "",
      address: [t(child(addr, KSEF_FA2_NS, "AdresL1")), t(child(addr, KSEF_FA2_NS, "AdresL2")), t(child(addr, KSEF_FA2_NS, "KodKraju"))].filter(Boolean).join(", ") },
    buyer: { name: t(at(root, "Podmiot2", "DaneIdentyfikacyjne", "Nazwa")) },
    payee: third ? { name: thirdName } : null,
    payments, terms: "", notes: words.map(said).filter(Boolean), itemNotes: words.filter((x) => x.local === "DodatkowyOpis").map(said).filter(Boolean), orderReference: "", ...(credits ? { credits } : {}), lines,
    totals: { lineExtension: money(net), taxExclusive: money(net), taxInclusive: F("P_15"), allowance: "", charge: "", prepaid: "", rounding: "", payable: F("P_15"), tax: money(tax) },
    vat: nets.map(([k, x]) => ({ category: GROUP[k]!.category, percent: GROUP[k]!.percent, taxable: x, tax: k.startsWith("P_13_") && TAX_FIELDS.includes(k.replace("P_13_", "P_14_")) ? F(k.replace("P_13_", "P_14_")) : "0.00" })),
  };

  // ── Written once: a UBL file with a second amount or account is refused by its schema, FA(2) has none here (24 Dec 2026) ──
  const sellerIds = kids(seller, KSEF_FA2_NS, "DaneIdentyfikacyjne");
  const once: [XmlElement | null, readonly string[]][] = [
    [root, ["Naglowek", "Podmiot1", "Podmiot2", "Fa"]], [seller, ["DaneIdentyfikacyjne"]], ...sellerIds.map((x): [XmlElement, readonly string[]] => [x, ["NIP", "Nazwa"]]),
    [fa, ["KodWaluty", "P_1", "P_2", "P_15", "RodzajFaktury", "Platnosc", ...NET_FIELDS, ...TAX_FIELDS]], [platnosc, ["FormaPlatnosci"]],
    ...kids(platnosc, KSEF_FA2_NS, "RachunekBankowy").map((x): [XmlElement, readonly string[]] => [x, ["NrRB", "SWIFT"]]),
  ];
  for (const [el, names] of once) for (const name of names) if (kids(el, KSEF_FA2_NS, name).length > 1) broke("KSEF-ONCE", `${name} is written ${kids(el, KSEF_FA2_NS, name).length} times, so which one counts is not clear`);

  // ── Presence and form ──
  if (!invoice.id) broke("KSEF-P2", "no invoice number (P_2)");
  if (!isDate(invoice.issueDate)) broke("KSEF-P1", invoice.issueDate ? `the issue date "${invoice.issueDate.slice(0, 20)}" is not a date` : "no issue date (P_1)");
  if (!/^[A-Z]{3}$/.test(currency) || !Intl.supportedValuesOf("currency").includes(currency)) broke("KSEF-CURRENCY", `the currency "${currency.slice(0, 10)}" is not an ISO 4217 code`);
  if (!nipValid(nip)) broke("KSEF-NIP", nip ? `the seller's NIP "${nip.slice(0, 20)}" is not ten digits with a valid checksum` : "no seller NIP (Podmiot1/DaneIdentyfikacyjne/NIP)");
  if (due && !isDate(due)) broke("KSEF-DUE", `the due date "${due.slice(0, 20)}" is not a date`);

  // ── The sums ──
  if (p15 !== null && p15 !== net + tax) broke("KSEF-P15", `amount due (P_15): ${money(p15)} printed, ${money(net + tax)} from P_13 and P_14`);
  if (lines.length) {
    const lineSum = sum(lines.map((l) => micro(l.net)));
    if (lineSum !== net) broke("KSEF-P13-LINES", `net amounts (P_13): ${money(net)} printed, ${money(lineSum)} from the lines (P_11)`);
  }
  for (const l of lineEls) {
    const qty = micro(t(child(l, KSEF_FA2_NS, "P_8B")));
    const price = micro(t(child(l, KSEF_FA2_NS, "P_9A")));
    const value = micro(t(child(l, KSEF_FA2_NS, "P_11")));
    if (qty === null || price === null || value === null) continue;
    const want = round2((qty * price) / ONE);
    if (value !== want) broke("KSEF-LINE", `line ${t(child(l, KSEF_FA2_NS, "NrWierszaFa")).slice(0, 20)}: net ${money(value)} printed, ${money(want)} from quantity × price`);
  }

  // ── Payment ──
  if ((p15 ?? 0n) > 0n && !due) broke("KSEF-DUE", "an amount is due but there is no due date (TerminPlatnosci)");
  if (form === "6" && !payments.some((p) => p.account)) broke("KSEF-ACCOUNT", "a transfer (FormaPlatnosci 6) without an account (RachunekBankowy/NrRB)");
  for (const p of payments) {
    if (/^[A-Z]{2}\d{2}[A-Z0-9]{11,30}$/.test(p.account) && !ibanValid(p.account)) broke("PURSER-IBAN", `the account "${p.account.slice(0, 40)}" is written as an IBAN but its checksum or length is wrong`);
  }

  const findings: Finding[] = v.map((x) => ({ code: "ksef_rule", level: "review", detail: `${x.rule.startsWith("PURSER-") ? "Purser's payment rule" : "KSeF FA(2) rule"} ${x.rule} broken: ${x.message}. A person checks the invoice with the supplier before anything is paid` }));
  if (third) findings.push({ code: "ksef_third_party", level: "review", detail: `the invoice names a third party (Podmiot3${thirdName ? `: "${thirdName.slice(0, 80)}"` : ""}), such as a factor or a payer: a person confirms with the supplier on a number on file` });
  // A correction (KOR) is never paid, so what was paid before it holds nothing.
  const blocks = kids(fa, KSEF_FA2_NS, "Platnosc"), all = (local: string) => blocks.flatMap((b) => kids(b, KSEF_FA2_NS, local));
  if (invoice.kind === "invoice") findings.push(...paidFindings(blocks, currency));
  const factor = all("RachunekBankowyFaktora").map((x) => accountOf(t(child(x, KSEF_FA2_NS, "NrRB"))));
  if (factor.length) findings.push({ code: "ksef_third_party", level: "review", detail: `the invoice names a factor's account (RachunekBankowyFaktora${factor[0] ? ` ${factor[0].slice(0, 40)}` : ""}) beside the seller's: a person confirms with the supplier, on a number on file, who is to be paid` });
  // Any form but 6 (a transfer), also one the schema does not have, and PlatnoscInna whatever its value: neither is known to say no.
  const otherForm = all("FormaPlatnosci").map((x) => t(x)).find((x) => x && x !== "6"), other = otherForm !== undefined ? OTHER_FORMS[otherForm] ?? "another means" : all("PlatnoscInna").length ? "another means" : "";
  if (other) findings.push({ code: "ksef_not_a_transfer", level: "review", detail: `the invoice is paid by ${other}, not by transfer (FormaPlatnosci ${otherForm?.slice(0, 10) ?? "other"}): it may be paid already. A person checks the ledger and the bank, and asks the supplier` });
  const accounts = new Set(all("RachunekBankowy").map((rb) => accountOf(t(child(rb, KSEF_FA2_NS, "NrRB")))).filter(Boolean));
  const settled = invoice.kind === "invoice" ? settlementOf(fa, currency, p15) : "";
  if (settled) findings.push({ code: "ksef_settlement", level: "review", detail: `the e-invoice itself says: ${settled[0]!.toLowerCase() + settled.slice(1)}, beside its total ${currency} ${fmt(F("P_15")) || F("P_15").slice(0, 30)}. Purser does not work out what is left and does not pay the whole: a person asks the supplier for an invoice for what is owed` });
  if (accounts.size > 1) findings.push({ code: "ksef_several_accounts", level: "review", detail: `the invoice names ${accounts.size} accounts to pay: a person chooses the one on file` });
  const drawn = renderText(invoice, settled), past = pastBounds(drawn), read = inLines(drawn);
  return { invoice, violations: v, reading: readingOf(invoice), text: read.text, ...(past ? { past } : {}), brief: renderText({ ...invoice, lines: [] }, settled), findings: [...findings, ...read.findings] };
}

/** The fields Purser's checks take, from their FA(2) places. */
function readingOf(x: PeppolInvoice): ApReading {
  const pay = x.payments.find((p) => p.account) ?? null;
  const acct = pay?.account ?? "";
  const iban = acct && ibanValid(acct) ? acct : "";
  return {
    vendor: x.seller.name, vat_id: x.seller.vatId, invoice_no: x.id, issue_date: isDate(x.issueDate) ? x.issueDate : "", due_date: isDate(x.dueDate) ? x.dueDate : "",
    currency: x.currency, subtotal: fmt(x.totals.taxExclusive), tax: fmt(x.totals.tax), total: fmt(x.totals.payable),
    iban, bic: pay?.bic ?? "", account_number: iban ? "" : acct, routing_type: "", routing_value: "",
    bank_country: iban ? iban.slice(0, 2) : /^[A-Z]{6}[A-Z0-9]{2}([A-Z0-9]{3})?$/.test(pay?.bic ?? "") ? pay!.bic.slice(4, 6) : "",
    reference: x.id, gl_account: "",
  };
}

/** The invoice as a supplier's document would print it, in English labels: the words every text check reads. */
function renderText(x: PeppolInvoice, settled: string): string {
  const pay = x.payments.find((p) => p.account) ?? x.payments[0];
  const acct = pay?.account ?? "";
  const shown = (s: string) => `${x.currency} ${fmt(s) || s}`;
  return [
    x.seller.name,
    ...(x.seller.address ? [x.seller.address] : []),
    ...(x.seller.vatId ? [`VAT ID: ${x.seller.vatId}`] : []),
    `${x.kind === "credit_note" ? "CREDIT NOTE" : "INVOICE"} ${x.id}`,
    `Invoice date: ${x.issueDate}`,
    ...(x.dueDate ? [`Due date: ${x.dueDate}`] : []),
    "",
    ...x.lines.map((l) => l.name),
    "",
    `Subtotal ${shown(x.totals.taxExclusive)}`,
    `VAT ${shown(x.totals.tax)}`,
    `Total due ${shown(x.totals.payable)}`,
    ...(settled ? [settled] : []),
    "",
    ...x.notes,
    ...(x.payee ? [`Third party: ${x.payee.name}`] : []),
    ...(acct ? [ibanValid(acct) ? `IBAN: ${acct.replace(/(.{4})/g, "$1 ").trim()}` : `Account number: ${acct}`] : []),
    ...(pay?.bic ? [`BIC: ${pay.bic}`] : []),
    `Payment reference: ${x.id}`,
  ].join("\n");
}
