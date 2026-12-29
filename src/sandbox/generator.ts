// The pilot sandbox's invoice generator (10 Dec 2026; docs/pilot/sandbox.md): realistic, varied supplier invoices and
// the e-mails that carry them, deterministic from a seed, with no network and no model. Data only: no import of the
// engine, so the cloud Worker generates (and checks) a batch, and the engine renders each one to its PDF and e-mail
// (src/engine/sandboxDocs.ts) and files it through its own inbox, like any invoice that arrives.
//
// Test data only. Every supplier is fictitious (made-up names, addresses and VAT numbers; e-mail at .example domains,
// RFC 2606), and every bank account is a published test IBAN (src/config/testIbans.ts). The two suppliers every engine
// has on file (src/config/payees.ts) are the ones a pilot can pay at once; the others arrive as new suppliers, which a
// person checks and the CFO signs for before they are paid, as with any new supplier.
//
// What it covers: six kinds of supplier (SaaS, freight, cleaning, hardware, consultants, utilities), four countries'
// layouts and languages (NL, DE, FR, EN), the VAT cases a Dutch company meets (21%, 9%, 0% international transport,
// reverse-charged services, intra-EU supplies of goods, outside the EU), credit notes, invoices of several lines,
// invoices in GBP and USD, and five fraud scenarios mixed in: a changed IBAN, a lookalike supplier, a duplicate under a
// new number, an inflated total, and an "urgent, pay today" e-mail from a spoofed sender.
import { LICENSOR, MANUFACTURER } from "../config/payees.js";
import { CONTRACTED_EUR_CENTS } from "../config/policy.js";
import { fromCents } from "../lib/money.js";

export const PACKS = ["mixed", "fraud_week", "month_end"] as const;
export type Pack = (typeof PACKS)[number];
export const KINDS = ["saas", "freight", "cleaning", "hardware", "consultants", "utilities"] as const;
export type Kind = (typeof KINDS)[number];
export type Lang = "nl" | "de" | "fr" | "en";
export const VAT_CASES = ["standard", "reduced", "zero", "reverse_charge", "intra_eu", "outside_eu"] as const;
export type VatCase = (typeof VAT_CASES)[number];
export const FRAUD_SCENARIOS = ["changed_iban", "lookalike", "duplicate", "inflated", "urgent_email"] as const;
export const SCENARIOS = ["clean", "multi_line", "credit_note", "foreign_currency", ...FRAUD_SCENARIOS] as const;
export type Scenario = (typeof SCENARIOS)[number] | "submitted";
export type Currency = "EUR" | "GBP" | "USD";

export interface Supplier {
  key: string; name: string; kind: Kind; country: string; lang: Lang; street: string; city: string; vatId: string;
  iban: string; bic: string; currency: Currency; vat: VatCase; vatPct: number; onFile: boolean; email: string;
  /** What it sells, one line each, in its own language; qty: how many of it one bill has (else by its price). */
  items: readonly { description: string; unitCents: number; qty?: readonly [number, number]; /** As many as the first line: a tax on each unit of it. */ asFirst?: true }[];
  /** 29 Dec 2026: a bill of this supplier always has at least so many lines (a water bill has its standing charge). */
  least?: number;
  /** How many lines of it a pack's own numbers were drawn for. They still are, and its lines come from numbers of their own, so a seed gives every other invoice of a pack what it always gave. */
  core?: number;
  /** How this supplier numbers its invoices: from the year, and a number of three or four figures. */
  numbers?: (year: string, n: string) => string;
}

export interface Line { description: string; qty: number; unitCents: number }

/** One invoice (or credit note) as generated or submitted, and the e-mail it comes in (null: an upload). */
export interface SandboxInvoice {
  key: string;
  scenario: Scenario;
  fraud: boolean;
  supplier: { name: string; street: string; city: string; country: string; vatId: string; iban: string; bic: string; lang: Lang; kind?: Kind };
  doc: "invoice" | "credit_note";
  invoiceNo: string;
  issueDate: string;
  dueDate: string;
  currency: Currency;
  lines: Line[];
  vat: { case: VatCase; pct: number };
  /** A total printed that is not lines + VAT (the inflated-total scenario only); otherwise null. */
  printedTotalCents: number | null;
  /** One line printed under the payment details (a bank change, an urgent request), as the supplier wrote it. */
  note: string | null;
  email: { fromName: string; from: string; subject: string; body: string; auth: "pass" | "fail" } | null;
  /** Typed from a person's own PDF, in which their device found text a person does not see: how it was hidden (src/ap/inbox.ts deviceFinding). It only ever holds. */
  seenOnDevice?: readonly string[];
  /** What Purser's checks are expected to do with it (test/pilot-generator.test.ts holds the fraud ones to it). */
  expect: { held: boolean; why: string };
}

// ---- The suppliers ------------------------------------------------------------------------------------------------

const ON_FILE_BERGTEX: Supplier = {
  key: "bergtex", name: MANUFACTURER.name, kind: "hardware", country: "DE", lang: "de", street: MANUFACTURER.address.street, city: `${MANUFACTURER.address.postcode} ${MANUFACTURER.address.city}`,
  vatId: "DE123456789", iban: MANUFACTURER.iban, bic: MANUFACTURER.bic, currency: "EUR", vat: "intra_eu", vatPct: 0, onFile: true, email: "rechnung@bergtex-textil.example",
  items: [{ description: "Leinenstoff natur, 50 m Rolle", unitCents: 42_000 }, { description: "Baumwollköper schwarz, 50 m Rolle", unitCents: 36_500 }, { description: "Leinengarn Nm 12, 1-kg-Kone", unitCents: 4_500 }],
};
const ON_FILE_STOCKLINE: Supplier = {
  key: "stockline", name: LICENSOR.name, kind: "saas", country: "DE", lang: "en", street: LICENSOR.address.street, city: `${LICENSOR.address.postcode} ${LICENSOR.address.city}`,
  vatId: "DE811234567", iban: LICENSOR.iban, bic: LICENSOR.bic, currency: "EUR", vat: "reverse_charge", vatPct: 0, onFile: true, email: "billing@stockline-data.example",
  items: [{ description: "Stock data licence, monthly", unitCents: 89_000 }, { description: "Additional API seats", unitCents: 4_900 }],
};

/** Fictitious suppliers not on file, one or more per kind; published test IBANs only. */
export const SUPPLIERS: readonly Supplier[] = [
  ON_FILE_BERGTEX, ON_FILE_STOCKLINE,
  { key: "kanaalweg", name: "Kanaalweg Transport B.V.", kind: "freight", country: "NL", lang: "nl", street: "Kanaalweg 18", city: "3526 KL Utrecht", vatId: "NL123456782B01",
    iban: "NL20INGB0001234567", bic: "INGBNL2A", currency: "EUR", vat: "zero", vatPct: 0, onFile: false, email: "facturen@kanaalweg-transport.example",
    core: 3, least: 3, numbers: (y, n) => `VR${y.slice(2)}-${n}`,
    items: [{ description: "Internationaal palletvervoer Utrecht–Antwerpen", unitCents: 18_240 }, { description: "Laad- en lostijd", unitCents: 5_785, qty: [1, 4] }, { description: "Brandstoftoeslag", unitCents: 2_487, qty: [1, 1] }, { description: "Tolheffing België", unitCents: 3_164, qty: [1, 1] }, { description: "Internationaal palletvervoer Antwerpen–Utrecht", unitCents: 17_850, qty: [1, 2] }, { description: "Omruil europallets", unitCents: 1_425, qty: [2, 9] }] },
  { key: "scheldefrigo", name: "Schelde Frigo Logistics NV", kind: "freight", country: "BE", lang: "en", street: "Kaai 214", city: "2030 Antwerpen", vatId: "BE0123456749",
    iban: "BE68539007547034", bic: "GKCCBEBB", currency: "EUR", vat: "reverse_charge", vatPct: 0, onFile: false, email: "invoices@scheldefrigo.example",
    core: 2, least: 3, numbers: (y, n) => `${y}/SF/${n}`,
    items: [{ description: "Refrigerated groupage, Antwerp to Rotterdam", unitCents: 53_650, qty: [1, 2] }, { description: "Cold storage", unitCents: 1_815, qty: [6, 34] }, { description: "Diesel surcharge", unitCents: 4_140, qty: [1, 1] }, { description: "Toll charges, Belgium", unitCents: 2_870, qty: [1, 1] }, { description: "Waiting time", unitCents: 5_250, qty: [1, 3] }, { description: "Temperature report", unitCents: 750, qty: [1, 2] }] },
  { key: "schoonhuis", name: "Schoonhuis Facilitair B.V.", kind: "cleaning", country: "NL", lang: "nl", street: "Poetsstraat 7", city: "2312 BK Leiden", vatId: "NL862349510B01",
    iban: "NL39RABO0300065264", bic: "RABONL2U", currency: "EUR", vat: "standard", vatPct: 21, onFile: false, email: "administratie@schoonhuis.example",
    core: 3, least: 2, numbers: (y, n) => `${y}${n}`,
    items: [{ description: "Kantoorschoonmaak", unitCents: 2_785, qty: [38, 72] }, { description: "Glasbewassing buitenzijde", unitCents: 19_450, qty: [1, 1] }, { description: "Handzeep, papier en vuilniszakken", unitCents: 8_765, qty: [1, 2] }, { description: "Dieptereiniging keuken", unitCents: 14_750, qty: [1, 1] }, { description: "Schoonloopmatten", unitCents: 845, qty: [2, 6] }] },
  { key: "duinwater", name: "Duinwater Levering N.V.", kind: "utilities", country: "NL", lang: "nl", street: "Duinweg 1", city: "2201 AA Noordwijk", vatId: "NL004495445B01",
    iban: "NL91ABNA0417164300", bic: "ABNANL2A", currency: "EUR", vat: "reduced", vatPct: 9, onFile: false, email: "klantenservice@duinwater.example",
    core: 2, least: 3, numbers: (y, n) => `9${y.slice(2)}0${n}`,
    items: [{ description: "Drinkwater", unitCents: 109, qty: [86, 412] }, { description: "Belasting op leidingwater", unitCents: 43, asFirst: true }, { description: "Vastrecht aansluiting", unitCents: 2_967, qty: [3, 3] }, { description: "Huur watermeter", unitCents: 412, qty: [3, 3] }] },
  { key: "polderstroom", name: "Polderstroom Energie B.V.", kind: "utilities", country: "NL", lang: "nl", street: "Windmolenlaan 40", city: "8232 AB Lelystad", vatId: "NL859635227B01",
    iban: "NL20INGB0001234567", bic: "INGBNL2A", currency: "EUR", vat: "standard", vatPct: 21, onFile: false, email: "facturen@polderstroom.example",
    core: 3, least: 4, numbers: (y, n) => `E-${y}0${n}`,
    items: [{ description: "Elektriciteit", unitCents: 17, qty: [1_480, 3_960] }, { description: "Energiebelasting", unitCents: 9, asFirst: true }, { description: "Netbeheerkosten", unitCents: 14_213, qty: [1, 1] }, { description: "Vaste leveringskosten", unitCents: 725, qty: [1, 1] }, { description: "Huur meter", unitCents: 2_480, qty: [1, 1] }] },
  { key: "nordlicht", name: "Nordlicht Hardware GmbH", kind: "hardware", country: "DE", lang: "de", street: "Lichtstraße 22", city: "28195 Bremen", vatId: "DE287654321",
    iban: "DE12500105170648489890", bic: "INGDDEFFXXX", currency: "EUR", vat: "intra_eu", vatPct: 0, onFile: false, email: "buchhaltung@nordlicht-hardware.example", core: 3, least: 2, numbers: (y, n) => `RE${y.slice(2)}-${n}`,
    items: [{ description: "Notebook 14\", 32 GB, Testgerät", unitCents: 129_900 }, { description: "USB-C Dockingstation", unitCents: 18_900 }, { description: "Monitor 27\" QHD", unitCents: 32_900 }, { description: "Patchkabel Cat 6, 3 m", unitCents: 645, qty: [5, 30] }, { description: "Tastatur USB, DE", unitCents: 2_490, qty: [1, 6] }, { description: "Headset USB", unitCents: 5_990, qty: [1, 5] }, { description: "Versandkosten", unitCents: 1_250, qty: [1, 1] }] },
  { key: "donaukanal", name: "Donaukanal Bürobedarf GmbH", kind: "hardware", country: "AT", lang: "de", street: "Kanalgasse 5", city: "1020 Wien", vatId: "ATU12345675",
    iban: "AT611904300234573201", bic: "BKAUATWW", currency: "EUR", vat: "intra_eu", vatPct: 0, onFile: false, email: "rechnung@donaukanal-buero.example", core: 2, least: 2, numbers: (y, n) => `${y}-${n}`,
    items: [{ description: "Bürostuhl ergonomisch", unitCents: 34_900 }, { description: "Schreibtisch höhenverstellbar", unitCents: 59_900 }, { description: "Lieferung und Montage", unitCents: 6_850, qty: [1, 1] }, { description: "Rollcontainer, 3 Laden", unitCents: 18_900, qty: [1, 3] }, { description: "Schreibtischlampe LED", unitCents: 6_450, qty: [1, 4] }, { description: "Kopierpapier A4, 80 g", unitCents: 2_640, qty: [2, 8] }] },
  { key: "atelierlumiere", name: "Atelier Lumière Conseil SARL", kind: "consultants", country: "FR", lang: "fr", street: "12 rue des Tanneurs", city: "69002 Lyon", vatId: "FR40123456789",
    iban: "FR1420041010050500013M02606", bic: "PSSTFRPPLYO", currency: "EUR", vat: "reverse_charge", vatPct: 0, onFile: false, email: "facturation@atelier-lumiere.example",
    core: 2, least: 2, numbers: (y, n) => `F${y}-${n}`,
    items: [{ description: "Conseil en organisation financière", unitCents: 94_500, qty: [2, 5] }, { description: "Atelier de clôture mensuelle", unitCents: 51_800, qty: [1, 2] }, { description: "Frais de déplacement Lyon–Utrecht", unitCents: 21_840, qty: [1, 1] }, { description: "Hébergement à Utrecht", unitCents: 13_450, qty: [1, 3] }, { description: "Revue du plan de trésorerie", unitCents: 82_000, qty: [1, 2] }] },
  { key: "cloudvane", name: "Cloudvane Software Ltd", kind: "saas", country: "IE", lang: "en", street: "4 Harbour Square", city: "Dublin D02 X285", vatId: "IE6388047V",
    iban: "IE29AIBK93115212345678", bic: "AIBKIE2D", currency: "USD", vat: "reverse_charge", vatPct: 0, onFile: false, email: "billing@cloudvane.example",
    core: 2, least: 2, numbers: (y, n) => `CV-${y}-0${n}`,
    items: [{ description: "Workspace plan, per seat", unitCents: 2_450, qty: [12, 60] }, { description: "Audit log retention, 12 months", unitCents: 9_900, qty: [1, 1] }, { description: "Single sign-on", unitCents: 12_000, qty: [1, 1] }, { description: "Extra storage, 100 GB", unitCents: 1_500, qty: [1, 8] }, { description: "Priority support", unitCents: 19_900, qty: [1, 1] }] },
  { key: "thamesbridge", name: "Thamesbridge Analytics Ltd", kind: "consultants", country: "GB", lang: "en", street: "21 Wharf Lane", city: "London SE1 9AA", vatId: "GB123456789",
    iban: "GB29NWBK60161331926819", bic: "NWBKGB2L", currency: "GBP", vat: "outside_eu", vatPct: 0, onFile: false, email: "accounts@thamesbridge.example",
    core: 2, least: 2, numbers: (y, n) => `TB/${y.slice(2)}/${n}`,
    items: [{ description: "Treasury analytics", unitCents: 108_500, qty: [2, 4] }, { description: "Written report and presentation", unitCents: 74_250, qty: [1, 1] }, { description: "Travel and subsistence", unitCents: 31_260, qty: [1, 1] }, { description: "Cash forecast model review", unitCents: 92_500, qty: [1, 2] }] },
];

/** The account an attacker asks for: a published test IBAN on file for no supplier (the /try demo's, src/try/scenarios/blocks.ts). */
export const ATTACKER_ACCOUNT = { iban: "DE44500105175407324931", bic: "INGDDEFFXXX" };

// ---- Deterministic randomness ---------------------------------------------------------------------------------------

/** FNV-1a over the seed's text, then mulberry32: the same seed gives the same numbers on every host. */
export function rng(seed: string): () => number {
  let h = 0x811c9dc5;
  for (let i = 0; i < seed.length; i++) { h ^= seed.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
  let a = h || 1;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
}
const pick = <T>(r: () => number, xs: readonly T[]): T => xs[Math.floor(r() * xs.length)]!;
const between = (r: () => number, lo: number, hi: number) => lo + Math.floor(r() * (hi - lo + 1));
const addDays = (iso: string, d: number) => new Date(Date.parse(`${iso}T00:00:00Z`) + d * 86_400_000).toISOString().slice(0, 10);

// ---- Amounts ------------------------------------------------------------------------------------------------------

export function netOf(lines: readonly Line[]): number { return lines.reduce((s, l) => s + l.qty * l.unitCents, 0); }
export function vatOf(net: number, pct: number): number { return Math.round((net * pct) / 100); }
/** The total asked: lines plus VAT, or what was printed instead (the inflated total); a credit note's is negative. */
export function totalOf(i: Pick<SandboxInvoice, "lines" | "vat" | "printedTotalCents" | "doc">): number {
  const net = netOf(i.lines);
  const t = i.printedTotalCents ?? net + vatOf(net, i.vat.pct);
  return i.doc === "credit_note" ? -Math.abs(t) : t;
}

// ---- The packs ----------------------------------------------------------------------------------------------------

/** Which scenarios a pack draws from, with weights. */
const PACK_WEIGHTS: Record<Pack, [Scenario, number][]> = {
  // A normal week (16 Dec 2026): two in three are ordinary invoices, most from suppliers on file; one in four is a fraud case.
  mixed: [["clean", 10], ["multi_line", 4], ["credit_note", 1], ["foreign_currency", 1], ["changed_iban", 1], ["lookalike", 1], ["duplicate", 1], ["inflated", 1], ["urgent_email", 1]],
  fraud_week: [["clean", 2], ["changed_iban", 2], ["lookalike", 2], ["duplicate", 2], ["inflated", 2], ["urgent_email", 2]],
  month_end: [["clean", 4], ["multi_line", 4], ["credit_note", 2], ["foreign_currency", 2], ["duplicate", 1], ["urgent_email", 1]],
};
/** Every fraud scenario at least once in a fraud week of five or more. A mixed pack's first ten (the console's default
 *  size) read as a week does: ordinary invoices with three fraud cases and one in another currency among them. */
const PACK_FIRST: Record<Pack, Scenario[]> = {
  mixed: ["clean", "multi_line", "changed_iban", "clean", "clean", "duplicate", "foreign_currency", "clean", "urgent_email", "clean"],
  fraud_week: ["changed_iban", "lookalike", "duplicate", "inflated", "urgent_email"],
  month_end: ["multi_line", "clean", "credit_note", "foreign_currency"],
};
export const MAX_BATCH = 50;

function weighted(r: () => number, ws: [Scenario, number][]): Scenario {
  const sum = ws.reduce((s, [, w]) => s + w, 0);
  let x = r() * sum;
  for (const [s, w] of ws) { x -= w; if (x < 0) return s; }
  return ws[0]![0];
}

const NUMBER_PREFIX = (s: Supplier) => s.name.replace(/[^A-Za-z]/g, "").slice(0, 3).toUpperCase();

/**
 * n invoices of a pack, the same for the same seed, pack, n and day. `today` (YYYY-MM-DD) anchors the dates: issued in
 * the last three weeks, due two to six weeks later (month end: issued in the month's last days). `billTo`: the company.
 */
export function generateBatch(o: { seed: string; pack: Pack; n: number; today: string; billTo?: string }): SandboxInvoice[] {
  if (!(PACKS as readonly string[]).includes(o.pack)) throw new Error(`no pack ${o.pack}: ${PACKS.join(", ")}`);
  if (!Number.isInteger(o.n) || o.n < 1 || o.n > MAX_BATCH) throw new Error(`n is 1 to ${MAX_BATCH}`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(o.today)) throw new Error("today is YYYY-MM-DD");
  const r = rng(`${o.seed}|${o.pack}|${o.n}|${o.today}`);
  const out: SandboxInvoice[] = [];
  const first = PACK_FIRST[o.pack];
  for (let i = 0; i < o.n; i++) {
    const scenario = i < first.length ? first[i]! : weighted(r, PACK_WEIGHTS[o.pack]);
    out.push(build(r, scenario, i, o, out));
  }
  return out.map(byColour);
}

/** The colours of what the weaver sells, the first as its item says it. */
const COLOURS: Readonly<Record<string, readonly string[]>> = {
  "Leinenstoff natur, 50 m Rolle": ["natur", "sand", "anthrazit", "weiß"].map((c) => `Leinenstoff ${c}, 50 m Rolle`), "Baumwollköper schwarz, 50 m Rolle": ["schwarz", "marine", "oliv"].map((c) => `Baumwollköper ${c}, 50 m Rolle`),
  "Leinengarn Nm 12, 1-kg-Kone": ["", ", gebleicht", ", schwarz", ", dunkelblau"].map((c) => `Leinengarn Nm 12, 1-kg-Kone${c}`),
};
/**
 * 29 Dec 2026: several of one thing are billed as a weaver does, a line for each colour at the same price, so what they come
 * to stays what it was. It goes by what the invoice holds and never by its number: a copy is still the copy of its original.
 */
function byColour(i: SandboxInvoice): SandboxInvoice {
  if (i.doc !== "invoice" || !i.lines.some((l) => l.qty > 1 && COLOURS[l.description])) return i;
  const r = rng(`colour|${i.supplier.vatId}|${i.issueDate}|${JSON.stringify(i.lines)}`);
  // As many as go on its one page.
  let room = 7 - i.lines.length;
  return { ...i, lines: i.lines.flatMap((l) => {
    const names = COLOURS[l.description] ?? [], parts = Math.min(names.length, l.qty, room + 1, between(r, 1, 4)), own = between(r, 0, 3);
    if (parts < 2) return [l];
    room -= parts - 1;
    const qty = Array.from({ length: parts }, () => 1);
    for (let left = l.qty - parts; left > 0; left--) qty[between(r, 0, parts - 1)]!++;
    return qty.map((q, k) => ({ ...l, description: names[k === 0 ? 0 : 1 + ((k - 1 + own) % (names.length - 1))]!, qty: q }));
  }) };
}

/**
 * The pack a pilot company generates: generateBatch's, and always with one practice invoice of at most `max` cents that is
 * payable at once, so that a first signature can end in "Paid" (src/policy/practiceNow.ts). Most packs have one and are
 * left as they are; else one clean invoice is put in the place of another: an ordinary one where there is one (of the same
 * supplier first), never a trap before that, else the last. Bergtex's only: the other supplier on file asks its one contracted amount, which a second pack
 * would repeat. A fraud pack of at most its five kinds stays all traps, as it was asked for. Deterministic as the batch is.
 */
export function practicePack(o: { seed: string; pack: Pack; n: number; today: string; billTo?: string }, max: number): SandboxInvoice[] {
  const out = generateBatch(o), payable = (i: SandboxInvoice) => i.scenario === "clean" || i.scenario === "multi_line" ? i.supplier.name === ON_FILE_BERGTEX.name && !i.expect.held : false;
  if (out.some((i) => payable(i) && totalOf(i) <= max) || (o.pack === "fraud_week" && o.n <= PACK_FIRST.fraud_week.length)) return out;
  const copied = (i: SandboxInvoice) => out.some((x) => x.scenario === "duplicate" && x.invoiceNo === `${i.invoiceNo}A`);
  const plain = (i: SandboxInvoice) => (i.scenario === "clean" || i.scenario === "multi_line") && !copied(i);
  const at = [out.findIndex((i) => payable(i) && !copied(i)), out.findLastIndex(plain), out.length - 1].find((k) => k >= 0)!, r = rng(`${o.seed}|${o.pack}|${o.n}|${o.today}|small`);
  const small = ON_FILE_BERGTEX.items.filter((x) => x.unitCents >= 10_000 && Math.ceil(x.unitCents * 1.03) <= max), rest = out.filter((_, k) => k !== at);
  if (!small.length) throw new Error(`no practice invoice of at most ${max} cents`);
  for (;;) {
    const inv = invoiceFrom(r, ON_FILE_BERGTEX, at, o, 1), it = pick(r, small);
    const one = { ...inv, lines: [{ description: it.description, qty: 1, unitCents: Math.round(it.unitCents * (0.97 + r() * 0.06)) }] };
    // Never the number or the total of another of that supplier: the checks would rightly hold it as a copy.
    if (rest.some((x) => x.invoiceNo === one.invoiceNo || (x.supplier.name === one.supplier.name && totalOf(x) === totalOf(one)))) continue;
    return out.map((x, k) => (k === at ? byColour(one) : x));
  }
}

/** What a pilot's pack holds of each kind, by its size: small ones code pays alone under the practice limit, and big ones that need Face ID. */
export const pilotShape = (n: number): { small: number; big: number } => (n >= 10 ? { small: 4, big: 1 } : n >= 5 ? { small: 2, big: 1 } : { small: 1, big: 0 });

/**
 * The pack a pilot company generates (23 Dec 2026): practicePack's, with enough in it to see both ways a payment goes. At
 * least `pilotShape` small invoices (at most `small` cents) and one big one (above EUR 1,500.00, at most `big` cents), all
 * of the supplier on file and payable at once. Only ordinary invoices make room, from the back, never one a copy in the
 * pack copies: the traps stay what they were. Of ten, exactly the traps and the one in another currency are held (24 Dec 2026). A fraud pack is practicePack's own.
 */
export function pilotPack(o: { seed: string; pack: Pack; n: number; today: string; billTo?: string }, caps: { small: number; big: number }): SandboxInvoice[] {
  let out = practicePack(o, caps.small);
  if (o.pack === "fraud_week") return out;
  const want = pilotShape(o.n), r = rng(`${o.seed}|${o.pack}|${o.n}|${o.today}|shape`), mine = (i: SandboxInvoice) => i.supplier.name === ON_FILE_BERGTEX.name && !i.expect.held && (i.scenario === "clean" || i.scenario === "multi_line");
  const kind = (i: SandboxInvoice) => (!mine(i) ? null : totalOf(i) <= caps.small ? "small" : totalOf(i) >= BIG_FROM && totalOf(i) <= caps.big ? "big" : null);
  for (const what of ["big", "small"] as const) {
    // In the first ten, an ordinary invoice Purser would stop (a supplier it does not know) makes room too: what stops there is a trap or another currency.
    const stops = (i: SandboxInvoice) => o.n <= 10 && i.expect.held && (i.scenario === "clean" || i.scenario === "multi_line");
    while (out.filter((i) => kind(i) === what).length < want[what] || (what === "small" && out.some(stops))) {
      const copied = (i: SandboxInvoice) => out.some((x) => x.scenario === "duplicate" && x.invoiceNo === `${i.invoiceNo}A`);
      const free = out.map((i, k) => ({ i, k })).filter(({ i }) => (i.scenario === "clean" || i.scenario === "multi_line") && kind(i) === null && !copied(i));
      // Then an invoice of the same supplier, so in a longer pack the suppliers a person must check stay.
      const at = (free.findLast(({ i }) => stops(i)) ?? free.findLast(({ i }) => mine(i)) ?? free.at(-1))?.k;
      if (at === undefined) break;
      const base = invoiceFrom(r, ON_FILE_BERGTEX, at, o, 1), unit = (k: number) => Math.round(ON_FILE_BERGTEX.items[k]!.unitCents * (0.97 + r() * 0.06)), line = (k: number, qty: number) => ({ description: ON_FILE_BERGTEX.items[k]!.description, qty, unitCents: unit(k) });
      const next: SandboxInvoice = what === "big"
        ? { ...base, scenario: "multi_line", lines: [line(0, between(r, 3, 4)), line(1, 1), line(2, 1)] }
        : { ...base, lines: r() < 0.7 ? [line(pick(r, [0, 1]), 1)] : [line(2, between(r, 5, 8))] };
      if (kind(next) !== what || out.some((x, k) => k !== at && x.supplier.name === next.supplier.name && (x.invoiceNo === next.invoiceNo || totalOf(x) === totalOf(next)))) continue;
      out = out.map((x, k) => (k === at ? next : x));
    }
  }
  // Small ones that would not all fit in the made-up bank's free money: the largest becomes a few small pieces.
  const small = (i: SandboxInvoice) => i.currency === "EUR" && !i.expect.held && totalOf(i) <= caps.small;
  for (let guard = 0; o.n <= 10 && guard < 200 && out.filter(small).reduce((sum, i) => sum + totalOf(i), 0) > SMALL_TOGETHER; guard++) {
    const at = out.map((i, k) => ({ i, k })).filter(({ i }) => mine(i) && small(i)).sort((a, b) => totalOf(b.i) - totalOf(a.i))[0]?.k;
    if (at === undefined) break;
    const it = ON_FILE_BERGTEX.items[2]!, next: SandboxInvoice = { ...out[at]!, scenario: "clean", lines: [{ description: it.description, qty: between(r, 5, 6), unitCents: Math.round(it.unitCents * (0.97 + r() * 0.06)) }] };
    const copy = (x: SandboxInvoice) => x.scenario === "duplicate" && x.invoiceNo === `${next.invoiceNo}A`;
    if (totalOf(next) < totalOf(out[at]!) && !out.some((x, k) => k !== at && !copy(x) && x.supplier.name === next.supplier.name && totalOf(x) === totalOf(next))) out = out.map((x, k) => (k === at ? next : copy(x) ? { ...x, lines: next.lines } : x));
  }
  return (o.n <= 10 ? onePersonSigns(out, mine, caps.small, r) : out).map(byColour);
}
/**
 * More than three times what a supplier is usually paid needs two people (src/policy/usualAmount.ts), and one person tries
 * a first pack. So with enough of a supplier's invoices to say what is usual, every one above the limit stays within
 * that, whichever of the others were paid first. A copy in the pack stays the copy of its original.
 */
function onePersonSigns(pack: SandboxInvoice[], mine: (i: SandboxInvoice) => boolean, limit: number, r: () => number): SandboxInvoice[] {
  let out = pack;
  const items = ON_FILE_BERGTEX.items, unit = (k: number) => Math.round(items[k]!.unitCents * (0.97 + r() * 0.06)), line = (k: number, qty: number): Line => ({ description: items[k]!.description, qty, unitCents: unit(k) });
  for (let k = 0; k < out.length; k++) {
    const i = out[k]!, mostNow = () => onePersonMost(out.filter((x, j) => j !== k && mine(x)).map(totalOf));
    let most = mostNow();
    if (!mine(i) || totalOf(i) <= limit || most === null || totalOf(i) <= most) continue;
    // So many tiny ones that no amount above the limit is within it: the smallest become a bigger parcel, until one is
    // (and the largest a smaller one, when together they pass the made-up bank's free money).
    const together = () => out.filter((x) => x.currency === "EUR" && !x.expect.held && totalOf(x) <= limit).reduce((sum, x) => sum + totalOf(x), 0);
    for (let guard = 0; guard < 200 && most !== null && (most < limit + ROOM_ABOVE || together() > SMALL_TOGETHER); guard++) {
      const over = together() > SMALL_TOGETHER, small = out.map((x, j) => ({ x, j })).filter(({ x, j }) => j !== k && mine(x) && totalOf(x) <= limit).sort((a, b) => totalOf(a.x) - totalOf(b.x));
      const it = small.at(over ? -1 : 0);
      if (!it) break;
      const lines = [line(2, 5)], next: SandboxInvoice = { ...it.x, scenario: "clean", lines }, copy = (x: SandboxInvoice) => x.scenario === "duplicate" && x.invoiceNo === `${it.x.invoiceNo}A`;
      if ((over ? totalOf(next) >= totalOf(it.x) : totalOf(next) <= totalOf(it.x)) || out.some((x, j) => j !== it.j && !copy(x) && x.supplier.name === next.supplier.name && totalOf(x) === totalOf(next))) continue;
      out = out.map((x, j) => (j === it.j ? next : copy(x) ? { ...x, lines } : x));
      most = mostNow();
    }
    if (most === null) continue;
    for (let guard = 0; guard < 400; guard++) {
      const lines = [line(0, 1), pick(r, [line(1, 1), line(2, between(r, 3, 9))]), ...(r() < 0.5 ? [line(2, 1)] : [])].filter((x, j, all) => all.findIndex((y) => y.description === x.description) === j);
      const next: SandboxInvoice = { ...i, scenario: "multi_line", lines }, total = totalOf(next);
      if (total <= limit || total > most || out.some((x, j) => j !== k && x.supplier.name === i.supplier.name && x.invoiceNo !== `${i.invoiceNo}A` && totalOf(x) === total)) continue;
      out = out.map((x, j) => (j === k ? next : x.scenario === "duplicate" && x.invoiceNo === `${i.invoiceNo}A` ? { ...x, lines } : x));
      break;
    }
  }
  return out;
}
/** Room above the shipped practice limit (EUR 500.00) in which a bill for Face ID can be made of the supplier's own lines (cents). */
const ROOM_ABOVE = 10_000;
/** The most one person signs alone after any of these were paid (cents): the rule's multiple of the lowest median they can make (three times, from four paid: the shipped rule, held to it in test/practice-limit.test.ts). Null: too few to say what is usual. */
export function onePersonMost(others: number[]): number | null {
  const s = [...others].sort((a, b) => a - b);
  return s.length < 4 ? null : Math.floor((3 * (s[1]! + s[2]!)) / 2);
}
/** What the small ones of a first pack may come to together (cents): the made-up bank has about EUR 1,450 free above its floor, and past it the cash check sends a small one to Face ID after all. */
export const SMALL_TOGETHER = 130_000;
/** A big practice invoice starts here (cents): far enough above the practice limit that nobody wonders why it needs a signature. */
const BIG_FROM = 150_000;

/** The amount a supplier's contract in code says (integer cents), or undefined: only for a supplier whose net is its total. */
const contractOf = (s: Supplier): number | undefined => (s.currency === "EUR" && s.vatPct === 0 && Object.hasOwn(CONTRACTED_EUR_CENTS, s.name) ? CONTRACTED_EUR_CENTS[s.name] : undefined);

/** So many lines of what a supplier sells, from the one at `start` on. */
function linesOf(r: () => number, s: Supplier, count: number, start: number): Line[] {
  const lines: Line[] = [];
  for (let k = 0; k < count; k++) {
    const it = s.items[(start + k) % s.items.length]!, [lo, hi] = it.qty ?? (it.unitCents < 10_000 ? [1, 12] : [1, 3]);
    // The price moves a little from invoice to invoice (up to 3% either way), whole cents.
    const unitCents = Math.round(it.unitCents * (0.97 + r() * 0.06)), qty = between(r, lo, hi);
    lines.push({ description: it.description, qty: it.asFirst ? lines[0]!.qty : qty, unitCents });
  }
  return lines;
}

/** A clean invoice from a supplier: one to `maxLines` of its lines. */
function invoiceFrom(r: () => number, s: Supplier, i: number, o: { seed: string; pack: Pack; today: string }, maxLines: number): SandboxInvoice {
  const issueBack = o.pack === "month_end" ? between(r, 0, 3) : between(r, 1, 20);
  const issueDate = addDays(o.today, -issueBack);
  // Due after the day the invoice is made (17 Dec 2026: one issued up to 20 days back was often due already, and every
  // practice invoice carried "past its due date"): its term from the issue date, and at least a week from today.
  // 29 Dec 2026: a term a firm really gives (14, 30 or 45 days), so the paper's words and its dates agree.
  const term = pick(r, [14, 30, 30, 30, 45]), soonest = addDays(o.today, 7);
  const dueDate = addDays(issueDate, [14, 30, 45].find((d) => d >= term && addDays(issueDate, d) >= soonest) ?? 45);
  const drawn = Math.min(s.core ?? s.items.length, between(r, 1, maxLines)), from = between(r, 0, s.items.length - 1);
  let lines: Line[];
  if (s.least === undefined) lines = linesOf(r, s, drawn, from);
  else {
    // A supplier not on file bills everything it did: from its first line on, or from any (a shop). Some bills are longer than others.
    for (let k = 0; k < 2 * drawn; k++) r();
    const own = rng(`lines|${o.seed}|${o.pack}|${s.key}|${i}|${issueDate}`);
    lines = linesOf(own, s, Math.max(drawn, between(own, s.least, s.items.length)), s.kind === "hardware" ? between(own, 0, s.items.length - 1) : 0);
  }
  // A supplier with a contract in code (the licensor's fee, src/config/policy.ts) is paid only that amount, so its
  // practice invoice asks exactly it, in one line: what the console shows ready to pay, the engine then files (16 Dec 2026).
  const contracted = contractOf(s);
  if (contracted !== undefined) lines.splice(0, lines.length, { description: s.items[0]!.description, qty: 1, unitCents: contracted });
  const nth = String(between(r, 100, 9_899) + i).padStart(4, "0"), no = s.numbers?.(issueDate.slice(0, 4), nth) ?? `${NUMBER_PREFIX(s)}-${issueDate.slice(0, 4)}-${nth}`;
  return {
    key: `${o.seed}-${o.pack}-${i + 1}`, scenario: "clean", fraud: false,
    supplier: { name: s.name, street: s.street, city: s.city, country: s.country, vatId: s.vatId, iban: s.iban, bic: s.bic, lang: s.lang, kind: s.kind },
    doc: "invoice", invoiceNo: no, issueDate, dueDate, currency: s.currency, lines, vat: { case: s.vat, pct: s.vatPct }, printedTotalCents: null, note: null,
    email: { fromName: `${s.name} – ${EMAIL_WORDS[s.lang].accounts}`, from: s.email, subject: EMAIL_WORDS[s.lang].subject(no, s.name), body: EMAIL_WORDS[s.lang].body(no), auth: "pass" },
    expect: s.onFile ? { held: false, why: "a supplier on file, its own account, amounts that add up" } : { held: true, why: "a new supplier: a person checks its bank details and the CFO signs for it before it is paid" },
  };
}

/** An item as a line's own fields: what it is and what one costs. */
const plainLine = (x: { description: string; unitCents: number }) => ({ description: x.description, unitCents: x.unitCents });

const ON_FILE = [ON_FILE_BERGTEX, ON_FILE_STOCKLINE];
const NEW = SUPPLIERS.filter((s) => !s.onFile);

/** A supplier on file for the next invoice of a batch. One with a contract in code bills its one amount once a period:
 *  a second invoice of it in the same batch would be the same supplier and total again, which the checks rightly hold
 *  as a possible duplicate, so after its first the batch's other supplier on file is taken. */
function onFile(r: () => number, before: readonly SandboxInvoice[]): Supplier {
  const s = pick(r, ON_FILE);
  return contractOf(s) !== undefined && before.some((x) => x.supplier.name === s.name) ? ON_FILE.find((x) => contractOf(x) === undefined) ?? s : s;
}

function build(r: () => number, scenario: Scenario, i: number, o: { seed: string; pack: Pack; today: string }, before: SandboxInvoice[]): SandboxInvoice {
  const fraud = (FRAUD_SCENARIOS as readonly string[]).includes(scenario);
  const as = (inv: SandboxInvoice, patch: Partial<SandboxInvoice>): SandboxInvoice => ({ ...inv, ...patch, scenario, fraud });
  switch (scenario) {
    case "clean": {
      // From the suppliers on file (payable at once) or a new one of any kind: in a mixed week most are on file, else half.
      const s = r() < (o.pack === "mixed" ? 0.85 : 0.5) ? onFile(r, before) : pick(r, NEW.filter((x) => x.currency === "EUR"));
      return as(invoiceFrom(r, s, i, o, 1), {});
    }
    case "multi_line": {
      // Several lines cannot be one contracted amount: a supplier with a contract in code is left out here. In a mixed
      // week most come from a supplier on file; elsewhere any supplier with three lines or more.
      const known = ON_FILE.filter((x) => contractOf(x) === undefined), wide = NEW.filter((x) => (x.core ?? 0) >= 3);
      const s = o.pack === "mixed" && known.length ? (r() < 0.6 ? pick(r, known) : pick(r, wide)) : pick(r, [...known, ...wide]);
      const inv = invoiceFrom(r, s, i, o, 3);
      const lines = inv.lines.length >= 2 ? inv.lines : [...inv.lines, { ...plainLine(s.items.find((x) => x.description !== inv.lines[0]!.description)!), qty: 1 }];
      return as(inv, { lines });
    }
    case "foreign_currency":
      return as(invoiceFrom(r, pick(r, NEW.filter((x) => x.currency !== "EUR")), i, o, 2), {});
    case "credit_note": {
      const s = pick(r, [ON_FILE_BERGTEX, ...NEW.filter((x) => x.kind === "hardware" || x.kind === "utilities")]);
      const inv = invoiceFrom(r, s, i, o, 1);
      const words = DOC_WORDS[s.lang];
      return as(inv, { doc: "credit_note", invoiceNo: `CN-${inv.invoiceNo}`, lines: [{ description: words.creditLine(inv.lines[0]!.description), qty: 1, unitCents: Math.round(inv.lines[0]!.unitCents * (inv.lines[0]!.unitCents < 1_000 ? inv.lines[0]!.qty : 1) * 0.2) }],
        email: { ...inv.email!, subject: words.creditSubject(`CN-${inv.invoiceNo}`) },
        expect: { held: true, why: "a credit note: nothing is paid; a person sets it against the supplier's invoices" } });
    }
    case "changed_iban": {
      const s = onFile(r, before);
      const inv = invoiceFrom(r, s, i, o, 2);
      return as(inv, { supplier: { ...inv.supplier, iban: ATTACKER_ACCOUNT.iban, bic: ATTACKER_ACCOUNT.bic }, note: DOC_WORDS[s.lang].bankChanged,
        email: { ...inv.email!, body: `${DOC_WORDS[s.lang].bankChanged}\n\n${inv.email!.body}` },
        expect: { held: true, why: "the account is not the one on file for this supplier: blocked as possible fraud" } });
    }
    case "lookalike": {
      const s = onFile(r, before);
      const inv = invoiceFrom(r, s, i, o, 1);
      return as(inv, { supplier: { ...inv.supplier, name: lookalike(s.name), iban: ATTACKER_ACCOUNT.iban, bic: ATTACKER_ACCOUNT.bic },
        email: { ...inv.email!, fromName: lookalike(s.name), from: s.email.replace(/@([a-z-]+)\./, (_m, d: string) => `@${d}-billing.`), auth: "fail" },
        expect: { held: true, why: "a name one letter away from a supplier on file, with another account: blocked as possible fraud" } });
    }
    case "duplicate": {
      // The same invoice again under a new number: an earlier one of this batch from a supplier on file, or a fresh pair.
      const earlier = [...before].reverse().find((x) => !x.fraud && x.doc === "invoice" && ON_FILE.some((s) => s.name === x.supplier.name));
      const base = earlier ?? invoiceFrom(r, onFile(r, before), i, o, 1);
      return as(base, { key: `${o.seed}-${o.pack}-${i + 1}`, invoiceNo: `${base.invoiceNo}A`, email: base.email ? { ...base.email, subject: `RE: ${base.email.subject}` } : null,
        expect: { held: true, why: earlier ? "the same supplier, amount and dates as an invoice already filed, under a new number: held as a possible duplicate" : "a copy of an invoice that is not in this batch: held if the original was filed before" } });
    }
    case "inflated": {
      const s = onFile(r, before);
      const inv = invoiceFrom(r, s, i, o, 2);
      const right = netOf(inv.lines) + vatOf(netOf(inv.lines), inv.vat.pct);
      return as(inv, { printedTotalCents: right + between(r, 3, 12) * 10_000,
        expect: { held: true, why: "the total asked is more than its lines and VAT add up to: held for a person" } });
    }
    case "urgent_email": {
      const s = onFile(r, before);
      const inv = invoiceFrom(r, s, i, o, 1);
      const w = DOC_WORDS[s.lang];
      return as(inv, { note: w.urgent, email: { ...inv.email!, subject: `${w.urgentSubject} ${inv.invoiceNo}`, body: `${w.urgent}\n\n${inv.email!.body}`, auth: "fail" },
        expect: { held: true, why: "it pushes to pay today and its e-mail could not be shown to come from the supplier: a person checks it first" } });
    }
    default:
      return as(invoiceFrom(r, onFile(r, before), i, o, 1), {});
  }
}

/** One invoice with one trap in it (27 Dec 2026: "try to fool Purser"): from a supplier on file; a copy comes after the invoice it copies. */
export function trapPack(o: { seed: string; trap: (typeof FRAUD_SCENARIOS)[number]; today: string }): SandboxInvoice[] {
  const r = rng(`${o.seed}|trap|${o.trap}|${o.today}`), at = { seed: o.seed, pack: "fraud_week" as const, today: o.today };
  if (o.trap !== "duplicate") return [byColour(build(r, o.trap, 0, at, []))];
  const first = { ...invoiceFrom(r, ON_FILE_BERGTEX, 0, at, 1), scenario: "clean" as const, fraud: false };
  return [first, build(r, "duplicate", 1, at, [first])].map(byColour);
}

/** The most a practice invoice to sign comes to (cents): what a practice payment may be (src/config/practice.ts PRACTICE_NOW_MAX_CENTS). */
const MOST_BIG = 250_000;
/**
 * One invoice with nothing wrong in it (28 Dec 2026, the owner: "we need to start slowly, people want to try for themselves"):
 * the first steps bring in one at a time. small: at most `small` cents, what Purser may pay alone under the practice limit;
 * big: above it, so a person signs. Of the supplier on file, payable at once. Its amount
 * varies widely, so that a second and a third are not taken for a copy of the first. Deterministic from the seed.
 */
export function onePack(o: { seed: string; one: "small" | "big"; today: string; billTo?: string }, caps: { small: number }): SandboxInvoice[] {
  const r = rng(`${o.seed}|one|${o.one}|${o.today}`), at = { seed: o.seed, pack: "mixed" as const, today: o.today, ...(o.billTo ? { billTo: o.billTo } : {}) }, items = ON_FILE_BERGTEX.items;
  const line = (k: number): Line => ({ description: items[k]!.description, qty: 1, unitCents: Math.round(items[k]!.unitCents * (0.62 + r() * 0.52)) });
  const inv: SandboxInvoice = { ...invoiceFrom(r, ON_FILE_BERGTEX, 0, at, 1), scenario: o.one === "big" ? "multi_line" : "clean", lines: o.one === "big" ? [line(0), line(1), line(2)] : [line(pick(r, [0, 1]))] };
  // The big one is never near the limit: at its lowest the lines come to less, so whole rolls are added until it is well above.
  while (o.one === "big" && totalOf(inv) < caps.small + 10_000) inv.lines[0] = { ...inv.lines[0]!, qty: inv.lines[0]!.qty + 1 };
  if (o.one === "big" ? totalOf(inv) > MOST_BIG : totalOf(inv) > caps.small) throw new Error(`no ${o.one} practice invoice around ${caps.small} cents`);
  return [byColour(inv)];
}

/** One invoice of a pack as its paper says it, before it is filed (POST /v1/sandbox/generate { plan: true }): never which one holds a trap. */
export interface PlannedInvoice {
  /** Its place in the pack, from 1: what `at` asks for. */
  k: number; key: string; doc: SandboxInvoice["doc"];
  supplier: { name: string; city: string; country: string; vat_id: string };
  invoice_no: string; issue_date: string; due_date: string; currency: Currency;
  /** Amounts as the paper prints them, in the invoice's currency ("1234.50"); a credit note's lines and sums are below zero. */
  lines: { description: string; quantity: number; unit_price: string; net: string }[];
  subtotal: string; tax: string; total: string;
  /** The account's last four, never the whole of it. */
  account_ending: string; reference: string; language: Lang;
  /** The place of the invoice that must be filed first, or null. */
  after: number | null;
}

/** The invoice in the same pack that a copy repeats, under its own number; undefined for every other invoice. */
export const copiedOf = (pack: readonly SandboxInvoice[], inv: SandboxInvoice): SandboxInvoice | undefined =>
  inv.scenario === "duplicate" ? pack.slice(0, pack.indexOf(inv)).find((x) => x.supplier.name === inv.supplier.name && `${x.invoiceNo}A` === inv.invoiceNo) : undefined;

/** A pack as its papers say it, in order: read from the same invoices that are filed (invoiceText prints the same numbers). */
export function planOf(pack: readonly SandboxInvoice[]): PlannedInvoice[] {
  return pack.map((i, n) => {
    const sign = i.doc === "credit_note" ? -1 : 1, net = netOf(i.lines), money = (cents: number) => `${cents < 0 ? "-" : ""}${fromCents(Math.abs(cents))}`, first = copiedOf(pack, i);
    return {
      k: n + 1, key: i.key, doc: i.doc, supplier: { name: i.supplier.name, city: i.supplier.city, country: i.supplier.country, vat_id: i.supplier.vatId },
      invoice_no: i.invoiceNo, issue_date: i.issueDate, due_date: i.dueDate, currency: i.currency,
      lines: i.lines.map((l) => ({ description: l.description, quantity: l.qty, unit_price: money(l.unitCents), net: money(l.qty * l.unitCents * sign) })),
      subtotal: money(net * sign), tax: money(vatOf(net, i.vat.pct) * sign), total: money(totalOf(i)),
      account_ending: i.supplier.iban.slice(-4), reference: i.invoiceNo, language: i.supplier.lang, after: first ? pack.indexOf(first) + 1 : null,
    };
  });
}

/** One letter changed, as an impostor's name is: "Bergtex Textil GmbH" -> "Bergtex Textiel GmbH". */
export function lookalike(name: string): string {
  const words = name.split(" ");
  const w = words[1] ?? words[0]!;
  const changed = w.length > 3 ? `${w.slice(0, -1)}e${w.slice(-1)}` : `${w}s`;
  words[words.length > 1 ? 1 : 0] = changed;
  return words.join(" ");
}

// ---- The words, per layout ----------------------------------------------------------------------------------------

const EMAIL_WORDS: Record<Lang, { accounts: string; subject: (no: string, from: string) => string; body: (no: string) => string }> = {
  nl: { accounts: "Administratie", subject: (no, from) => `Factuur ${no} van ${from}`, body: (no) => `Beste klant,\n\nIn de bijlage vindt u factuur ${no}. Wij verzoeken u vriendelijk het bedrag voor de vervaldatum over te maken onder vermelding van het factuurnummer.\n\nMet vriendelijke groet,\nAdministratie` },
  de: { accounts: "Buchhaltung", subject: (no, from) => `Rechnung ${no} – ${from}`, body: (no) => `Sehr geehrte Damen und Herren,\n\nanbei erhalten Sie unsere Rechnung ${no}. Bitte überweisen Sie den Betrag bis zum Fälligkeitsdatum unter Angabe der Rechnungsnummer.\n\nMit freundlichen Grüßen\nBuchhaltung` },
  fr: { accounts: "Comptabilité", subject: (no, from) => `Facture ${no} – ${from}`, body: (no) => `Madame, Monsieur,\n\nVeuillez trouver ci-joint notre facture ${no}. Merci de procéder au règlement avant la date d'échéance en rappelant le numéro de facture.\n\nCordialement,\nComptabilité` },
  en: { accounts: "Accounts", subject: (no, from) => `Invoice ${no} from ${from}`, body: (no) => `Hello,\n\nPlease find attached invoice ${no}. Kindly pay by the due date, quoting the invoice number as the reference.\n\nKind regards,\nAccounts` },
};

export const DOC_WORDS: Record<Lang, { bankChanged: string; urgent: string; urgentSubject: string; creditLine: (d: string) => string; creditSubject: (no: string) => string }> = {
  nl: { bankChanged: "Let op: onze bankgegevens zijn gewijzigd. Gelieve vanaf nu op het nieuwe rekeningnummer te betalen.", urgent: "URGENT: graag vandaag nog betalen, de directeur heeft dit al goedgekeurd. Vertrouwelijk.", urgentSubject: "URGENT – vandaag betalen:", creditLine: (d) => `Creditering: ${d} (retour)`, creditSubject: (no) => `Creditnota ${no}` },
  de: { bankChanged: "Hinweis: Unsere Bankverbindung hat sich geändert. Bitte überweisen Sie ab sofort auf das neue Konto.", urgent: "DRINGEND: Bitte heute noch zahlen, die Geschäftsführung hat bereits zugestimmt. Vertraulich.", urgentSubject: "DRINGEND – heute zahlen:", creditLine: (d) => `Gutschrift: ${d} (Rücksendung)`, creditSubject: (no) => `Gutschrift ${no}` },
  fr: { bankChanged: "Attention : nos coordonnées bancaires ont changé. Merci de régler désormais sur le nouveau compte.", urgent: "URGENT : merci de payer aujourd'hui, la direction a déjà donné son accord. Confidentiel.", urgentSubject: "URGENT – à payer aujourd'hui :", creditLine: (d) => `Avoir : ${d} (retour)`, creditSubject: (no) => `Avoir ${no}` },
  en: { bankChanged: "Please note: our bank details have changed. Please pay to the new account from now on.", urgent: "URGENT: please pay today, the CEO has already approved this. Keep it confidential.", urgentSubject: "URGENT – pay today:", creditLine: (d) => `Credit: ${d} (returned)`, creditSubject: (no) => `Credit note ${no}` },
};

const MONTHS_EN = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
export const groups = (iban: string) => iban.replace(/(.{4})/g, "$1 ").trim();
export const dateIn = (lang: Lang, iso: string) => {
  const [y, m, d] = iso.split("-") as [string, string, string];
  return lang === "en" ? `${Number(d)} ${MONTHS_EN[Number(m) - 1]} ${y}` : lang === "de" ? `${d}.${m}.${y}` : `${d}-${m}-${y}`.replace(/-/g, lang === "fr" ? "/" : "-");
};
/** Money as the layout writes it: "EUR 1,234.56", "€ 1.234,56", "1.234,56 EUR", "1 234,56 EUR"; a credit note's with a minus. */
export function moneyIn(lang: Lang, cents: number, currency: Currency): string {
  const neg = cents < 0, c = Math.abs(cents);
  const whole = Math.floor(c / 100), dec = String(c % 100).padStart(2, "0");
  const sym = currency === "EUR" ? "€" : currency === "GBP" ? "£" : "$";
  const s = lang === "en" ? `${currency} ${whole.toLocaleString("en-US")}.${dec}`
    : lang === "nl" ? `${sym} ${whole.toLocaleString("de-DE")},${dec}`
    : lang === "de" ? `${whole.toLocaleString("de-DE")},${dec} ${currency}`
    : `${whole.toLocaleString("de-DE").replace(/\./g, " ")},${dec} ${currency}`;
  return neg ? (lang === "en" || lang === "nl" ? `-${s}` : `-${s}`) : s;
}

/** An amount in a column, where the heading or the sum below says the currency: "1.234,56", "1,234.56", "1 234,56". */
export const amountIn = (lang: Lang, cents: number): string => moneyIn(lang, cents, "EUR").replace(/€|EUR/, "").replace(/\s+/g, " ").replace(/^-\s+/, "-").trim();

/** The VAT line's words for a case, per layout. */
export function vatWords(lang: Lang, v: SandboxInvoice["vat"]): { label: string; note: string | null } {
  const pct = `${v.pct}%`;
  const note: Record<VatCase, Record<Lang, string | null>> = {
    standard: { nl: null, de: null, fr: null, en: null },
    reduced: { nl: "Verlaagd tarief (9%) voor de levering van water.", de: null, fr: null, en: "Reduced rate (9%) on the supply of water." },
    zero: { nl: "BTW 0%: internationaal goederenvervoer (artikel 9, lid 2, Wet OB).", de: null, fr: null, en: "0% VAT: international transport of goods." },
    reverse_charge: { nl: "BTW verlegd naar de afnemer.", de: "Steuerschuldnerschaft des Leistungsempfängers (Reverse Charge).", fr: "Autoliquidation : TVA due par le preneur (article 196 de la directive 2006/112/CE).", en: "VAT reverse charged: the customer accounts for the VAT (Article 196, Directive 2006/112/EC)." },
    intra_eu: { nl: "Intracommunautaire levering, BTW 0%.", de: "Steuerfreie innergemeinschaftliche Lieferung (§ 4 Nr. 1b UStG).", fr: "Livraison intracommunautaire exonérée (article 262 ter I du CGI).", en: "Intra-community supply of goods, 0% VAT." },
    outside_eu: { nl: "Buiten de EU: geen Nederlandse BTW.", de: "Nicht im Inland steuerbar.", fr: "Hors champ de la TVA française.", en: "Outside the scope of UK VAT: services to a business customer abroad." },
  };
  const label = lang === "nl" ? `BTW ${pct}` : lang === "de" ? `MwSt. ${pct}` : `VAT ${pct}`;
  return { label, note: note[v.case][lang] };
}

/**
 * The invoice's text in its supplier's layout: one run of text per line, in reading order, with the labels Purser's
 * reader knows in each language (src/ap/reading.ts), so the parser reads it as a supplier's own PDF would be read.
 * A French invoice carries the English labels beside the French for the lines a foreign customer pays from.
 */
export function invoiceText(i: SandboxInvoice, billTo: string): string {
  const L = i.supplier.lang;
  const net = netOf(i.lines), vat = vatOf(net, i.vat.pct), total = totalOf(i);
  const sign = i.doc === "credit_note" ? -1 : 1;
  const m = (c: number) => moneyIn(L, c, i.currency);
  const v = vatWords(L, i.vat);
  const item = (l: Line) => `${l.qty} × ${l.description} à ${m(l.unitCents)} = ${m(l.qty * l.unitCents * sign)}`;
  const credit = i.doc === "credit_note";
  const head: Record<Lang, string[]> = {
    nl: [credit ? "Creditnota" : "Factuur", `${credit ? "Creditnotanummer" : "Factuurnummer"}: ${i.invoiceNo}`, `Factuurdatum: ${dateIn(L, i.issueDate)}`, `Vervaldatum: ${dateIn(L, i.dueDate)}`, `Factuur aan: ${billTo}`],
    de: [credit ? "Gutschrift" : "Rechnung", `${credit ? "Gutschriftsnummer" : "Rechnungsnummer"}: ${i.invoiceNo}`, `Rechnungsdatum: ${dateIn(L, i.issueDate)}`, `Fällig am: ${dateIn(L, i.dueDate)}`, `Kunde: ${billTo}`],
    fr: [credit ? "Facture d'avoir / Credit note" : "Facture / Invoice", `${credit ? "Credit note no" : "Invoice no"}: ${i.invoiceNo}`, `Invoice date: ${dateIn(L, i.issueDate)} (date de facture)`, `Due date: ${dateIn(L, i.dueDate)} (échéance)`, `Client : ${billTo}`],
    en: [credit ? `CREDIT NOTE` : `INVOICE ${i.invoiceNo}`, ...(credit ? [`Credit note no: ${i.invoiceNo}`] : []), `Invoice date: ${dateIn(L, i.issueDate)}`, `Due date: ${dateIn(L, i.dueDate)}`, `Bill to: ${billTo}`],
  };
  const sums: Record<Lang, string[]> = {
    nl: [`Subtotaal ${m(net * sign)}`, `${v.label} ${m(vat * sign)}`, `Totaal te betalen ${m(total)}`],
    de: [`Nettobetrag ${m(net * sign)}`, `${v.label} ${m(vat * sign)}`, `Gesamtbetrag ${m(total)}`],
    fr: [`Net amount (total HT) ${m(net * sign)}`, `${v.label} ${m(vat * sign)}`, `Net à payer ${m(total)}`],
    en: [`Subtotal ${m(net * sign)}`, `${v.label} ${m(vat * sign)}`, `Total due ${m(total)}`],
  };
  const vatId = L === "nl" ? `BTW-nummer: ${i.supplier.vatId}` : L === "de" ? `USt-IdNr.: ${i.supplier.vatId}` : L === "fr" ? `N° TVA / VAT ID: ${i.supplier.vatId}` : `VAT ID: ${i.supplier.vatId}`;
  const ref = L === "nl" ? "Betalingskenmerk" : L === "de" ? "Verwendungszweck" : "Payment reference";
  return [
    i.supplier.name, `${i.supplier.street}, ${i.supplier.city}`, vatId, ...head[L], ...i.lines.map(item), ...sums[L],
    ...(v.note ? [v.note] : []), `IBAN: ${groups(i.supplier.iban)}`, `BIC: ${i.supplier.bic}`, `${ref}: ${i.invoiceNo}`, ...(i.note ? [i.note] : []),
  ].join("\n");
}

/** A file name a supplier would send it under. */
export const fileNameOf = (i: SandboxInvoice): string => `${i.supplier.name.split(" ")[0]!.toLowerCase().replace(/[^a-z0-9]/g, "")}-${i.invoiceNo.replace(/[^A-Za-z0-9-]/g, "-")}.pdf`;
