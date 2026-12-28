// A made-up firm that does the pilot, for the walks of its whole month (test/browser/pilot-firms.check.ts): its documents
// drawn as a supplier would send them (PDF, photo, scan, e-invoice), a calendar that can be moved to the next day, people
// with their own phone or laptop and passkey, and a count of what a day costs them. No network, no model, test money.
//
//   the documents  fixtures/pilot-firms/*.json. Every name, address and account is invented; the accounts pass the IBAN
//                  checksum and name the bank TEST or 0000, so they can be nobody's. They are not on the sandbox's list of test
//                  IBANs either: to Purser they are what a real firm's own bills are.
//   the reader     a stand-in for Claude that always reads right (readWith("right")), or none ("parser"). A real model can
//                  misread a photo; then more waits for a person than these walks count, never less.
//   the cost       taps and keys as counted here; seconds with the published operators of the keystroke-level model (a tap 1.1 s,
//                  deciding what to tap 1.35 s, a key 0.28 s on a laptop and 0.4 s on a phone, Face ID 2 s), plus the
//                  waiting measured in this run. Reading the bill itself is left out on both sides (BY_HAND).
import { createHash } from "node:crypto";
import { readFileSync, mkdirSync } from "node:fs";
import { createServer } from "node:http";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium, type Browser, type BrowserContext, type CDPSession, type Locator, type Page } from "playwright";
import { handle } from "../../../cloud/src/app.js";
import { nodeEngines } from "../../../cloud/src/engine/node.js";
import type { DB } from "../../../src/db/open.js";
import { imageInfo, imageToPdf } from "../../../src/ap/scan.js";
import { parserOnly } from "../../../src/engine/host.js";
import { testCloud } from "../../support/cloud.js";
import { committedSanctionsText } from "../../support/sanctionsCloud.js";

export interface Supplier { name: string; cc: string; lang: "nl" | "en" | "de" | "fr"; street: string; postcode: string; city: string; vat: number; iban?: string; account?: string; currency?: string }
export interface Bill {
  day: number; supplier: string; no: string; net: string; via: "pdf" | "photo" | "scan" | "xml"; kind: "invoice" | "credit_note" | "reminder"; date: string; due: string;
  currency?: string; collects?: boolean; double_of?: string; credits?: string; new_iban?: string; change?: "false" | "honest"; words?: string; rev?: boolean; client?: number;
}
export interface Firm {
  key: string; name: string; about: string; lang: "nl" | "en"; device: "phone" | "laptop"; people: { name: string; role: string }[]; clients?: string[];
  ill: { days: [number, number]; who: string }; now: { bills: number; hours: number }; complains: string; suppliers: Record<string, Supplier>; documents: Bill[];
}
export const FIRMS = ["bakery", "builder", "webshop", "bookkeeper", "office"] as const;
export const firmOf = (key: string): Firm => JSON.parse(readFileSync(`fixtures/pilot-firms/${key}.json`, "utf8")) as Firm;

// ---- the calendar: this process, the cloud and each page stand on the same made-up day --------------------------------
const RealDate = Date;
let ahead = 0;
globalThis.Date = class extends RealDate { constructor(...a: unknown[]) { if (a.length) super(...(a as [number])); else super(RealDate.now() + ahead); } static override now() { return RealDate.now() + ahead; } } as DateConstructor;
/** Day 1 of every pilot: Monday 4 January 2027, nine in the morning in Amsterdam. */
export const DAY1 = RealDate.parse("2027-01-04T08:00:00Z");

// ---- the money of a bill ---------------------------------------------------------------------------------------------
export function amounts(f: Firm, b: Bill): { net: string; vat: string; total: string; rate: number; currency: string } {
  const s = f.suppliers[b.supplier]!, cents = Math.round(Number(b.net) * 100), rate = b.rev ? 0 : s.vat, vat = Math.round((cents * rate) / 100), t = (c: number) => (c / 100).toFixed(2);
  return { net: t(cents), vat: t(vat), total: t(cents + vat), rate, currency: b.currency ?? "EUR" };
}
const W = {
  nl: { invoice: "Factuur", credit_note: "Creditnota", reminder: "Herinnering", no: "Factuurnummer", date: "Factuurdatum", due: "Vervaldatum", to: "Aan", sub: "Subtotaal", vat: "BTW", total: "Totaal te betalen", rev: "BTW verlegd", ref: "Betalingskenmerk", vatid: "BTW-nummer", debit: "Dit bedrag wordt automatisch van uw rekening afgeschreven. U hoeft niets te doen.", credits: "Betreft factuur" },
  en: { invoice: "INVOICE", credit_note: "CREDIT NOTE", reminder: "REMINDER", no: "Invoice number", date: "Invoice date", due: "Due date", to: "Bill to", sub: "Subtotal", vat: "VAT", total: "Total due", rev: "VAT reverse charge", ref: "Payment reference", vatid: "VAT ID", debit: "This amount will be collected by direct debit.", credits: "Credits invoice" },
  de: { invoice: "Rechnung", credit_note: "Gutschrift", reminder: "Mahnung", no: "Rechnungsnummer", date: "Rechnungsdatum", due: "Fällig am", to: "An", sub: "Nettobetrag", vat: "MwSt.", total: "Gesamtbetrag", rev: "Steuerschuldnerschaft des Leistungsempfängers", ref: "Verwendungszweck", vatid: "USt-IdNr.", debit: "Der Betrag wird abgebucht.", credits: "Zu Rechnung" },
  fr: { invoice: "Facture", credit_note: "Avoir", reminder: "Rappel", no: "Numéro de facture", date: "Date de facture", due: "Date d'échéance", to: "À", sub: "Total HT", vat: "TVA", total: "Total TTC à payer", rev: "Autoliquidation de la TVA", ref: "Référence de paiement", vatid: "N° TVA", debit: "Le montant sera prélevé.", credits: "Concerne la facture" },
} as const;
const money = (s: string, lang: string) => { const [a, b] = s.split("."); const g = a!.replace(/\B(?=(\d{3})+$)/g, lang === "en" ? "," : "."); return `${g}${lang === "en" ? "." : ","}${b}`; };
const day_ = (iso: string, lang: string) => { const [y, m, d] = iso.split("-"); return lang === "en" ? iso : lang === "nl" ? `${d}-${m}-${y}` : lang === "de" ? `${d}.${m}.${y}` : `${d}/${m}/${y}`; };
const ibanOf = (f: Firm, b: Bill) => b.new_iban ?? f.suppliers[b.supplier]!.iban ?? "";

/** The bill as its supplier wrote it, line by line: what is drawn on the page, and what a model would copy off a photo. */
export function linesOf(f: Firm, b: Bill): string[] {
  const s = f.suppliers[b.supplier]!, w = W[s.lang], a = amounts(f, b), iban = ibanOf(f, b), minus = b.kind === "credit_note" ? "-" : "";
  return [s.name, `${s.street}, ${s.postcode} ${s.city}`, `${w.vatid}: ${s.cc}${"000000000"}`, w[b.kind], `${w.to}: ${b.client ? f.clients![b.client - 1] : f.name}`, `${w.no}: ${b.no}`, `${w.date}: ${day_(b.date, s.lang)}`, `${w.due}: ${day_(b.due, s.lang)}`,
    ...(b.credits ? [`${w.credits}: ${b.credits}`] : []), `${w.sub} ${a.currency} ${minus}${money(a.net, s.lang)}`, a.rate ? `${w.vat} ${a.rate}% ${a.currency} ${minus}${money(a.vat, s.lang)}` : `${w.rev} 0% ${a.currency} ${money("0.00", s.lang)}`,
    `${w.total} ${a.currency} ${minus}${money(a.total, s.lang)}`, ...(iban ? [`IBAN: ${iban.replace(/(.{4})/g, "$1 ").trim()}`] : [`Account number: ${s.account}`, "SWIFT: TESTUS00XXX"]), `${w.ref}: ${b.no}`, ...(b.words ? [b.words] : []), ...(b.collects ? [w.debit] : [])];
}
const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;");
function html(f: Firm, b: Bill): string {
  const l = linesOf(f, b), hue = (b.supplier.charCodeAt(0) * 47 + b.supplier.charCodeAt(b.supplier.length - 1) * 31) % 360, tail = l.slice(8);
  return `<!doctype html><meta charset="utf-8"><style>body{font:15px/1.5 Georgia,serif;margin:0;padding:54px 60px;color:#222;width:674px;background:#fff}h1{font:700 26px sans-serif;color:hsl(${hue} 45% 35%);margin:0}h2{font:600 20px sans-serif;margin:34px 0 6px}p{margin:0 0 3px}.t{border-top:2px solid hsl(${hue} 45% 35%);margin-top:28px;padding-top:12px}.t p{padding:3px 0}</style><h1>${esc(l[0]!)}</h1>${l.slice(1, 3).map((x) => `<p>${esc(x)}</p>`).join("")}<h2>${esc(l[3]!)}</h2>${l.slice(4, 8).map((x) => `<p>${esc(x)}</p>`).join("")}<div class="t">${tail.map((x) => `<p>${esc(x)}</p>`).join("")}</div>`;
}
function ubl(f: Firm, b: Bill): string {
  const s = f.suppliers[b.supplier]!, a = amounts(f, b), cat = `<cbc:ID>${a.rate ? "S" : "Z"}</cbc:ID><cbc:Percent>${a.rate}</cbc:Percent><cac:TaxScheme><cbc:ID>VAT</cbc:ID></cac:TaxScheme>`, m = (tag: string, v: string) => `<cbc:${tag} currencyID="${a.currency}">${v}</cbc:${tag}>`;
  const party = (name: string, cc: string, id: string, vat: string) => `<cac:Party><cbc:EndpointID schemeID="0106">${id}</cbc:EndpointID><cac:PostalAddress><cbc:CityName>Teststad</cbc:CityName><cac:Country><cbc:IdentificationCode>${cc}</cbc:IdentificationCode></cac:Country></cac:PostalAddress>${vat}<cac:PartyLegalEntity><cbc:RegistrationName>${esc(name)}</cbc:RegistrationName></cac:PartyLegalEntity></cac:Party>`;
  return `<?xml version="1.0" encoding="UTF-8"?><Invoice xmlns="urn:oasis:names:specification:ubl:schema:xsd:Invoice-2" xmlns:cac="urn:oasis:names:specification:ubl:schema:xsd:CommonAggregateComponents-2" xmlns:cbc="urn:oasis:names:specification:ubl:schema:xsd:CommonBasicComponents-2"><cbc:CustomizationID>urn:cen.eu:en16931:2017#compliant#urn:fdc:peppol.eu:2017:poacc:billing:3.0</cbc:CustomizationID><cbc:ProfileID>urn:fdc:peppol.eu:2017:poacc:billing:01:1.0</cbc:ProfileID><cbc:ID>${b.no}</cbc:ID><cbc:IssueDate>${b.date}</cbc:IssueDate><cbc:DueDate>${b.due}</cbc:DueDate><cbc:InvoiceTypeCode>380</cbc:InvoiceTypeCode><cbc:DocumentCurrencyCode>${a.currency}</cbc:DocumentCurrencyCode><cbc:BuyerReference>${b.no}</cbc:BuyerReference><cac:AccountingSupplierParty>${party(s.name, s.cc, "00000001", `<cac:PartyTaxScheme><cbc:CompanyID>${s.cc}000000000B00</cbc:CompanyID><cac:TaxScheme><cbc:ID>VAT</cbc:ID></cac:TaxScheme></cac:PartyTaxScheme>`)}</cac:AccountingSupplierParty><cac:AccountingCustomerParty>${party(f.name, "NL", "00000002", "")}</cac:AccountingCustomerParty><cac:PaymentMeans><cbc:PaymentMeansCode>58</cbc:PaymentMeansCode><cbc:PaymentID>${b.no}</cbc:PaymentID><cac:PayeeFinancialAccount><cbc:ID>${ibanOf(f, b)}</cbc:ID><cbc:Name>${esc(s.name)}</cbc:Name></cac:PayeeFinancialAccount></cac:PaymentMeans><cac:TaxTotal>${m("TaxAmount", a.vat)}<cac:TaxSubtotal>${m("TaxableAmount", a.net)}${m("TaxAmount", a.vat)}<cac:TaxCategory>${cat}</cac:TaxCategory></cac:TaxSubtotal></cac:TaxTotal><cac:LegalMonetaryTotal>${m("LineExtensionAmount", a.net)}${m("TaxExclusiveAmount", a.net)}${m("TaxInclusiveAmount", a.total)}${m("PayableAmount", a.total)}</cac:LegalMonetaryTotal><cac:InvoiceLine><cbc:ID>1</cbc:ID><cbc:InvoicedQuantity unitCode="C62">1</cbc:InvoicedQuantity>${m("LineExtensionAmount", a.net)}<cac:Item><cbc:Name>Levering</cbc:Name><cac:ClassifiedTaxCategory>${cat}</cac:ClassifiedTaxCategory></cac:Item><cac:Price>${m("PriceAmount", a.net)}</cac:Price></cac:InvoiceLine></Invoice>`;
}

// ---- the stand-in for Claude -------------------------------------------------------------------------------------------
/** What is on each paper handed in, by the start of its fingerprint (the engine names it in every task): the stand-in answers from it, as a model that never misreads would. */
// A photo reaches the reader inside a PDF, so that is what its fingerprint is taken of.
const papers = new Map<string, { f: Firm; b: Bill }>();
const sha16 = (bytes: Buffer): string => createHash("sha256").update(bytes).digest("hex").slice(0, 16);
const onPaper = (task: string) => papers.get(task.slice(task.lastIndexOf(":") + 1));
type Ask = (a: { task: string }, fallback: () => unknown) => Promise<unknown>;
const asked = parserOnly as unknown as { ask: Ask; askPdf?: Ask }, parserAsk = asked.ask;
const SMALL = "claude-haiku-stand-in", LARGER = "claude-sonnet-stand-in";
function truth(f: Firm, b: Bill) {
  const s = f.suppliers[b.supplier]!, a = amounts(f, b), iban = ibanOf(f, b);
  return { vendor: s.name, vat_id: `${s.cc}000000000`, invoice_no: b.no, issue_date: b.date, due_date: b.due, currency: a.currency, subtotal: a.net, tax: a.vat, total: a.total, iban, bic: "", account_number: iban ? "" : s.account ?? "", routing_type: "", routing_value: "", bank_country: "", reference: b.no, gl_account: "" };
}
/** "right": every document is read without a mistake, photos too. "parser": no model at all, so a photo is read by nobody. */
export function readWith(how: "right" | "parser"): void {
  if (how === "parser") { asked.ask = parserAsk; delete asked.askPdf; return; }
  asked.ask = async (a, fallback) => {
    const p = onPaper(a.task);
    if (p && a.task.startsWith("ap.read:")) return { value: truth(p.f, p.b), source: "claude", model: SMALL };
    if (p && a.task.startsWith("ap.reread:")) return { value: truth(p.f, p.b), source: "claude", model: LARGER };
    if (p && a.task.startsWith("ap.classify:")) return { value: { kind: p.b.kind }, source: "claude", model: SMALL };
    return parserAsk(a, fallback);
  };
  asked.askPdf = async (a, fallback) => {
    const p = onPaper(a.task);
    if (!p) return { value: fallback(), source: "fallback", model: null };
    const t = truth(p.f, p.b);
    if (a.task.startsWith("ap.scan:second")) return { value: { supplier: t.vendor, iban: t.iban, account_number: t.account_number, routing_value: "", amount: t.total, currency: t.currency, due_date: t.due_date }, source: "claude", model: LARGER };
    return { value: { ...t, doc_kind: p.b.kind, boxes: [], transcription: linesOf(p.f, p.b).join("\n") }, source: "claude", model: SMALL };
  };
}

// ---- what a day costs --------------------------------------------------------------------------------------------------
export interface Cost { taps: number; keys: number; faces: number; waited: number; screens: number }
const none = (): Cost => ({ taps: 0, keys: 0, faces: 0, waited: 0, screens: 0 });
export const plus = (a: Cost, b: Cost): Cost => ({ taps: a.taps + b.taps, keys: a.keys + b.keys, faces: a.faces + b.faces, waited: a.waited + b.waited, screens: a.screens + b.screens });
export const seconds = (c: Cost, device: Firm["device"]): number => Math.round(c.taps * (1.1 + 1.35) + c.keys * (device === "phone" ? 0.4 : 0.28) + c.faces * 2 + c.screens * 0.8 + c.waited);
/** The same bill in a bank's own app, step by step, with the same operators: none of it is measured in a real bank. */
export const BY_HAND = {
  /** Open the app, its Face ID, and the one confirmation at the end of the sitting. */
  sitting: (): Cost => ({ taps: 3, keys: 0, faces: 2, waited: 4, screens: 0 }),
  /** Open the bill, New transfer, pick the payee by three letters, amount, invoice number, Next, Add. */
  known: (total: string, no: string): Cost => ({ taps: 9, keys: 3 + total.length + no.length, faces: 0, waited: 2, screens: 1 }),
  /** The same with a name and an IBAN typed the first time. */
  fresh: (total: string, no: string, name: string, iban: string): Cost => ({ taps: 11, keys: name.length + (iban.length || 24) + total.length + no.length, faces: 0, waited: 3, screens: 1 }),
};

export interface Person { ctx: BrowserContext; page: Page; cdp: CDPSession; auth: string; cost: Cost; device: Firm["device"]; name: string }

/** One company of the pilot (a bookkeeper has one for each client), on a server of its own. */
export async function openCompany(browser: Browser, o: { slug: string; name: string; lang: "nl" | "en"; shots?: string; dark?: boolean; day?: number }) {
  ahead = DAY1 + ((o.day ?? 1) - 1) * 86_400_000 - RealDate.now();
  let ledger: DB | null = null;
  const c = testCloud({ engine: true, secureDefaults: true });
  c.clock.now = new Date();
  c.env.now = () => new Date();
  let origin = "";
  const server = createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const x of req) chunks.push(x as Buffer);
    busy++;
    const r = await handle(new Request(`${origin}${req.url}`, { method: req.method!, headers: req.headers as Record<string, string>, ...(chunks.length ? { body: Buffer.concat(chunks) } : {}) }), c.env);
    if (r.status >= 400) refused.push(`${r.status} ${req.method} ${req.url!.split("?")[0]} ${(await r.clone().text()).slice(0, 260)}`);
    res.writeHead(r.status, Object.fromEntries(r.headers)); res.end(Buffer.from(await r.arrayBuffer())); busy--;
  });
  let busy = 0;
  const refused: string[] = [], errors: string[] = [];
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", () => done()));
  origin = `http://localhost:${(server.address() as { port: number }).port}`;
  c.env.engine = nodeEngines({ sql: c.env.sql, blobs: c.env.blobs, rpId: "localhost", origin, onLedger: (_t, db) => { ledger = db; } });
  // The platform makes the company on the day the committed sanctions list was built (it is checked against a fresh one);
  // the key is then good for a week from the day the firm starts.
  const made = (JSON.parse(committedSanctionsText()) as { built_at: string }).built_at, start = ahead;
  ahead = RealDate.parse(made) + 3_600_000 - RealDate.now(); c.clock.now = new Date();
  const t = await c.tenant(o.slug, { pilot: true, bare: true });
  ahead = start; c.clock.now = new Date();
  await c.env.sql.run("UPDATE api_keys SET expires_at = ? WHERE tenant_id = ?", [new Date(Date.now() + 7 * 86_400_000).toISOString(), t.id]);
  await c.env.sql.exec("DROP TABLE IF EXISTS pilot_window");
  c.env.origin = origin; c.env.rpId = "localhost";
  await c.env.sql.run("UPDATE tenants SET name = ? WHERE id = ?", [o.name, t.id]);
  const asset = c.env.asset!;
  c.env.asset = async (path) => path === "/assets/pdfjs.mjs" ? new Response(readFileSync(fileURLToPath(import.meta.resolve("unpdf/pdfjs")))) : path === "/assets/mona-sans.woff2" ? new Response(readFileSync("src/ui/mona-sans.woff2")) : asset(path);
  if (o.shots) mkdirSync(o.shots, { recursive: true });
  const people: Person[] = [];

  async function person(name: string, device: Firm["device"]): Promise<Person> {
    const small = device === "phone";
    const ctx = await browser.newContext({ viewport: small ? { width: 390, height: 844 } : { width: 1440, height: 900 }, isMobile: small, hasTouch: small, deviceScaleFactor: o.shots ? 2 : 1, locale: o.lang === "nl" ? "nl-NL" : "en-GB", timezoneId: "Europe/Amsterdam", colorScheme: o.dark ? "dark" : "light", reducedMotion: "reduce", acceptDownloads: true });
    await ctx.route((u) => !u.toString().startsWith(origin), (r) => r.abort());
    await ctx.addInitScript(`(()=>{const R=Date;let a=${ahead};globalThis.__ahead=(x)=>{a=x};globalThis.Date=class extends R{constructor(...x){if(x.length)super(...x);else super(R.now()+a)}static now(){return R.now()+a}}})()`);
    const page = await ctx.newPage(), cdp = await ctx.newCDPSession(page);
    page.on("console", (m) => { if (m.type() === "error" && !m.text().startsWith("Failed to load resource")) errors.push(`${name}: ${m.text()}`); });
    page.on("pageerror", (e) => errors.push(`${name}: ${String(e)}`));
    await cdp.send("WebAuthn.enable");
    const { authenticatorId } = await cdp.send("WebAuthn.addVirtualAuthenticator", { options: { protocol: "ctap2", transport: "internal", hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true } });
    const p: Person = { ctx, page, cdp, auth: authenticatorId, cost: none(), device, name };
    cdp.on("WebAuthn.credentialAsserted", () => { p.cost.faces++; }); cdp.on("WebAuthn.credentialAdded", () => { p.cost.faces++; });
    people.push(p);
    return p;
  }
  /** Quiet: nothing asked of the server for a moment. What it took is what the person waited. */
  async function settle(p: Person, ms = 250): Promise<void> {
    const t0 = performance.now(); let last = t0;
    await p.page.waitForTimeout(60);
    while (performance.now() - t0 < 15_000) { if (busy > 0) last = performance.now(); if (performance.now() - last > 220) break; await p.page.waitForTimeout(40); }
    p.cost.waited += Math.max(0, (last - t0) / 1000);
    await p.page.waitForTimeout(ms);
  }
  /** One tap, with the screens a person scrolls to get to it. */
  async function tap(p: Person, at: string | Locator): Promise<void> {
    const l = (typeof at === "string" ? p.page.locator(at) : at).first();
    await l.waitFor({ state: "visible", timeout: 15_000 });
    const box = await l.boundingBox(), h = p.page.viewportSize()!.height;
    if (box && (box.y > h - 70 || box.y < 0)) p.cost.screens += Math.ceil(Math.abs(box.y < 0 ? box.y : box.y - h + 120) / (h * 0.8));
    await l.click(); p.cost.taps++;
    await settle(p);
  }
  async function type(p: Person, at: string | Locator, text: string): Promise<void> {
    const l = (typeof at === "string" ? p.page.locator(at) : at).first();
    await l.fill(text); p.cost.taps++; p.cost.keys += text.length;
  }
  const text = (p: Person) => p.page.evaluate(() => (document.querySelector("main") ?? document.body).innerText);
  /** The next button of a payment to sign: let it go, look again, or sign. False when there is none (the button that cancels is never pressed). */
  async function next(p: Person): Promise<boolean> {
    for (const at of ["#held-yes", "#held-look", "#pay .btn.primary", "#pay .btn"]) {
      const b = p.page.locator(`${at}:visible`, { hasNotText: /annuleren|cancel|kanaal|channel/i }).first(); if (!(await b.count())) continue;
      await p.page.waitForFunction((q) => ![...document.querySelectorAll<HTMLButtonElement>(q)].some((x) => x.disabled), at, { timeout: 8_000 }).catch(() => undefined);
      await tap(p, b); await p.page.waitForTimeout(900); return true;
    }
    return false;
  }
  /** Straight to a page, as a bookmark would: costs one tap. */
  async function go(p: Person, hash: string): Promise<void> { await p.page.goto(`${origin}/#/${hash}`); p.cost.taps++; await settle(p, 700); }
  async function shot(p: Person, name: string, full = false): Promise<void> {
    if (!o.shots) return;
    await p.page.waitForTimeout(250);
    await p.page.screenshot({ path: join(o.shots, `${name}.png`), fullPage: full });
  }
  /** What a step cost this person. */
  async function cost(p: Person, step: () => Promise<unknown>): Promise<Cost> { const was = { ...p.cost }; await step(); const x = p.cost; return { taps: x.taps - was.taps, keys: x.keys - was.keys, faces: x.faces - was.faces, waited: Math.round((x.waited - was.waited) * 10) / 10, screens: x.screens - was.screens }; }
  /** The morning of a day of the pilot (1 is the first), at an hour in Amsterdam. */
  async function day(n: number, hour = 9): Promise<void> {
    // Never back in time: a session made at five past nine is not valid at nine.
    ahead = Math.max(ahead, DAY1 + (n - 1) * 86_400_000 + (hour - 9) * 3_600_000 - RealDate.now());
    c.clock.now = new Date();
    for (const p of people) { await p.ctx.addInitScript(`globalThis.__ahead(${ahead})`); await p.page.evaluate((a) => (globalThis as unknown as { __ahead?: (x: number) => void }).__ahead?.(a), ahead).catch(() => undefined); }
  }
  const files = new Map<string, { name: string; mimeType: string; buffer: Buffer }>();
  async function paper(f: Firm, b: Bill): Promise<{ name: string; mimeType: string; buffer: Buffer }> {
    const key = `${b.day}/${b.no}/${b.kind}/${b.via}`, had = files.get(key); if (had) return had;
    const base = `${b.no.replace(/[^A-Za-z0-9-]/g, "_")}${b.kind === "reminder" ? "-herinnering" : b.double_of ? "-2" : ""}`;
    let out;
    if (b.via === "xml") out = { name: `${base}.xml`, mimeType: "application/xml", buffer: Buffer.from(ubl(f, b)) };
    else {
      const ctx = await browser.newContext({ viewport: { width: 794, height: 1123 }, deviceScaleFactor: b.via === "photo" ? 1.6 : 1.2 }), page = await ctx.newPage();
      await page.setContent(html(f, b));
      if (b.via === "pdf") out = { name: `${base}.pdf`, mimeType: "application/pdf", buffer: await page.pdf({ format: "A4", printBackground: true }) };
      else {
        // On the kitchen table, a little crooked; or through the office scanner, grey.
        await page.addStyleTag({ content: b.via === "photo" ? "html{background:#8a6f54}body{transform:rotate(-1.6deg) scale(.93);box-shadow:0 6px 30px #0008;filter:contrast(.86) brightness(.94) blur(.4px)}" : "body{filter:grayscale(1) contrast(1.3) blur(.3px);transform:rotate(.5deg)}" });
        out = { name: b.via === "photo" ? `IMG_${base.replace(/\D/g, "").slice(-4).padStart(4, "0")}.jpg` : `scan-${base}.jpg`, mimeType: "image/jpeg", buffer: await page.screenshot({ type: "jpeg", quality: 70 }) };
      }
      await ctx.close();
    }
    files.set(key, out); papers.set(sha16(out.mimeType === "image/jpeg" ? await imageToPdf(out.buffer, imageInfo(out.buffer)!) : out.buffer), { f, b }); return out;
  }
  const row = (no: string) => c.env.sql.first<{ id: string; status: string; total: string | null; vendor: string; invoice_no: string }>("SELECT id, status, total, vendor, invoice_no FROM invoices WHERE tenant_id = ? AND invoice_no = ? ORDER BY id DESC LIMIT 1", [t.id, no]);
  const rows = () => c.env.sql.all<{ id: string; status: string; total: string | null; vendor: string; invoice_no: string }>("SELECT id, status, total, vendor, invoice_no FROM invoices WHERE tenant_id = ? ORDER BY id", [t.id]);
  /** A bill handed in on the Invoices page: the button, then the phone's or laptop's own file window (four taps in all). Answers what the page said. */
  async function handIn(p: Person, f: Firm, b: Bill): Promise<{ ok: boolean; status: number; said: string; id: string | null; invoice: Record<string, unknown> | null }> {
    const input = await atInput(p);
    const answer = p.page.waitForResponse((r) => new URL(r.url()).pathname === "/v1/engine/documents" && r.request().method() === "POST" && r.status() !== 403, { timeout: 45_000 });
    answer.catch(() => undefined);
    const file = await paper(f, b), t0 = performance.now();
    await input.setInputFiles(file); p.cost.taps += 4;
    await askedForPasskey(p, answer);
    const r = await answer, j = await r.json() as { invoice?: { id: string }; error?: string; message?: string };
    p.cost.waited += (performance.now() - t0) / 1000;
    await settle(p, 500);
    return { ok: r.ok(), status: r.status(), said: j.message ?? j.error ?? "", id: j.invoice?.id ?? null, invoice: (j.invoice ?? null) as Record<string, unknown> | null };
  }
  async function atInput(p: Person): Promise<Locator> {
    if (!p.page.url().endsWith("#/invoices") || !(await p.page.locator("input[type=file]").count())) await go(p, "invoices");
    const input = p.page.locator("input[type=file]").first();
    await input.waitFor({ state: "attached", timeout: 15_000 });
    return input;
  }
  /** The bills of one sitting, picked together in the file window: a tap for each beside the three of the window. Answers what the page said under the button. */
  async function handInAll(p: Person, f: Firm, bills: readonly Bill[]): Promise<string> {
    const input = await atInput(p), files_ = [];
    for (const b of bills) files_.push(await paper(f, b));
    const was = await p.page.locator(".note-ok, .note, [role=status]").allInnerTexts();
    await input.setInputFiles(files_); p.cost.taps += 3 + bills.length;
    // They go in one after another, and the page counts them ("Uploading 3 of 5…"): done when it stops counting, however busy this machine is.
    await p.page.waitForTimeout(400);
    await p.page.waitForFunction(() => !/(Uploading|Uploaden) \d+ (of|van) \d+/.test(document.querySelector("main")?.innerText ?? ""), undefined, { timeout: 120_000 });
    await settle(p, 500);
    return flat((await p.page.locator(".note-ok, .note, [role=status]").allInnerTexts()).filter((x) => !was.includes(x)).join(" "));
  }
  /** The first step that needs a passkey opens a window for it: read, tick, press. Only then does the step go on. */
  async function askedForPasskey(p: Person, or: Promise<unknown>): Promise<boolean> {
    const first = await Promise.race([or.then(() => false, () => false), p.page.waitForSelector("dialog.pkdlg[open]", { timeout: 12_000 }).then(() => true, () => false)]);
    if (!first) return false;
    await shot(p, "first-passkey");
    await tap(p, "#privacy-ok"); await tap(p, "#pk-first");
    await p.page.waitForSelector("dialog.pkdlg", { state: "detached", timeout: 30_000 });
    return true;
  }
  /** Signed out by the quarter of an hour, or by the night: the sign-in page, the passkey, and back. Costs what it costs. */
  async function back(p: Person): Promise<void> {
    await p.page.reload(); await settle(p, 300);
    const again = p.page.locator("main .btn.primary:visible, main button.primary:visible").first();
    if (/#\/sign-in/.test(p.page.url()) && await again.count()) { await tap(p, again); await p.page.waitForURL((u) => !u.hash.startsWith("#/sign-in"), { timeout: 15_000 }); await settle(p, 300); }
  }
  const invite = `${origin}/#/start?c=${o.slug}&k=${t.starter}${o.lang === "nl" ? "&l=nl" : ""}`;
  /** Nothing is wider than the screen of this person. */
  const over = (p: Person) => p.page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
  const token = (p: Person) => p.page.evaluate(() => (JSON.parse(sessionStorage.getItem("purser.cloud.session") ?? "null") as { token: string } | null)?.token ?? null);
  async function close(): Promise<void> { for (const p of people) await p.ctx.close(); server.close(); c.close(); }
  return { c, t, origin, invite, person, settle, tap, next, type, text, go, shot, cost, day, paper, row, rows, handIn, handInAll, back, askedForPasskey, over, token, close, refused, errors, ledger: () => ledger, people };
}
export type Company = Awaited<ReturnType<typeof openCompany>>;
export const launch = (): Promise<Browser> => chromium.launch();
export const flat = (x: string): string => x.replace(/\s+/g, " ").trim();
