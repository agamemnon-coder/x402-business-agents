// "Check your last year", step 1: a Dutch audit file (XML Auditfile Financieel, XAF) read into typed facts.
//
// Built from the Belastingdienst's own files, read on 24 December 2026: XAF 4.0.3 (schema and message guide of
// 6 February 2025, test file of 10 April 2025; the link is in docs/auditfile.md) and, for 3.2,
// the same download's guide that marks every difference with it. The tax office takes only 4.0 from 1 January 2027.
// Element names are the same in 3.0 to 4.0, so one reader serves them; version 2 (CLAIR2) is refused.
//
// The file is untrusted and stays where it is: this module opens nothing, sends nothing and keeps nothing. It has no
// import, because the page runs this very source in the visitor's browser (src/redesign/browserCode.ts).
//   - No doctype, no entity but XML's own five and character numbers: nothing can be fetched or blown up.
//   - A limit on size, depth, the length of one tag or text, and the number of lines. Time is linear in the size.
//   - Every value is text until it is parsed: a date must be a real date, an amount becomes whole cents without a float.

export type Lang = "nl" | "en";
export type Both = Record<Lang, string>;

export interface AuditSupplier { id: string; name: string; type: string; vat: string; kvk: string; /** Postcode and house number, to compare. */ place: string; accounts: string[]; openCents: number | null }
export interface AuditAccount { id: string; name: string; type: string; rgs: string }
export interface AuditJournal { id: string; name: string; type: string }
export interface AuditLine {
  journal: AuditJournal; nr: string; line: string; account: string; booked: string; date: string; docRef: string; text: string;
  /** Debit positive, credit negative, in whole cents. */
  cents: number; supplier: string; invoice: string; ownAccount: string; otherAccount: string;
}
interface SubLine { key: string; supplier: string; invoice: string; date: string; cents: number; opening: boolean; /** Which subledger of the file it stands in. */ book: number }

export interface AuditFile {
  version: string; year: string; start: string; end: string; currency: string; software: string; company: string;
  suppliers: AuditSupplier[]; accounts: AuditAccount[]; lines: AuditLine[]; subLines: SubLine[];
  /** What the file says it holds, and lines whose amount or date could not be read. */
  saysLines: number | null; readLines: number; unread: number;
}

/** A bill (cents above 0) or a credit note or correction (below 0), as booked on the creditors' account. */
export interface Bill { supplier: string; number: string; cents: number; date: string; booking: string; docRef: string; kind: "bill" | "credit" | "correction" }
/** Money out to a supplier (cents above 0) or back from one (below 0). */
export interface Payment { supplier: string; number: string; cents: number; date: string; booking: string; account: string }
export interface Facts {
  year: string; start: string; end: string; currency: string; software: string; company: string; version: string;
  suppliers: AuditSupplier[]; bills: Bill[]; payments: Payment[];
  /** What was still open at the start of the year; `known` is false when the file does not say per supplier. */
  opening: { known: boolean; /** Suppliers whose balance at the start the file leaves out. */ unknown: string[]; items: { supplier: string; number: string; cents: number }[] };
  ownAccounts: string[];
  /** Counts for "what could not be checked". */
  seen: { lines: number; saysLines: number | null; unread: number; creditorAccounts: string[]; guessedAccounts: boolean; withoutSupplier: number };
}

export class AuditFileError extends Error {
  constructor(readonly code: string, readonly say: Both) { super(say.en); this.name = "AuditFileError"; }
}

export const LIMITS = { bytes: 300 * 1024 * 1024, depth: 32, token: 256 * 1024, text: 2_000, lines: 1_500_000, suppliers: 200_000 };

const REFUSALS: Record<string, Both> = {
  empty: { nl: "Het bestand is leeg.", en: "The file is empty." },
  zip: { nl: "Dit is een zip-bestand. Pak het uit en kies het XAF-bestand dat erin zit.", en: "This is a zip file. Unpack it and choose the XAF file inside." },
  notxml: { nl: "Dit is geen XML-bestand. Kies de auditfile (XAF) uit je boekhoudpakket.", en: "This is not an XML file. Choose the audit file (XAF) from your bookkeeping package." },
  notxaf: { nl: "Dit is geen Auditfile Financieel. Kies in je pakket de export 'auditfile' of 'XAF'.", en: "This is not a financial audit file. In your package, choose the export called 'auditfile' or 'XAF'." },
  old: { nl: "Dit is een oude versie van de auditfile. Kies in je pakket versie 3.2 of 4.0.", en: "This is an old version of the audit file. In your package, choose version 3.2 or 4.0." },
  doctype: { nl: "Dit bestand heeft onderdelen die niet in een auditfile horen. Het is niet gelezen.", en: "This file has parts that do not belong in an audit file. It was not read." },
  encoding: { nl: "De tekens in dit bestand zijn niet te lezen. Exporteer het opnieuw als UTF-8.", en: "The characters in this file cannot be read. Export it again as UTF-8." },
  broken: { nl: "Het bestand is beschadigd of niet compleet. Exporteer het opnieuw.", en: "The file is damaged or not complete. Export it again." },
  big: { nl: "Het bestand is te groot voor deze pagina. Exporteer een kortere periode.", en: "The file is too big for this page. Export a shorter period." },
  part: { nl: "Dit is een vervolgdeel van een gesplitste auditfile. Exporteer een kortere periode, dan komt het in één bestand.", en: "This is a later part of an audit file that was split. Export a shorter period, so it fits in one file." },
  nothing: { nl: "Er staan geen boekingen in dit bestand. Exporteer het met mutaties.", en: "There are no bookings in this file. Export it with transactions." },
};
const refuse = (code: string) => new AuditFileError(code, REFUSALS[code]!);

/** Text as text: no control characters, none that turn the direction of the words, spaces made single, cut at a limit. */
export const plain = (s: string, max = 255) => s.replace(/[\p{Cc}\p{Cf}]+/gu, " ").replace(/\s+/g, " ").trim().slice(0, max);

/** A real calendar date (YYYY-MM-DD, a time after it is dropped), or "". */
export function dateOf(s: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})(?:$|[T+Z-])/.exec(s.trim());
  if (!m) return "";
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  return d.getUTCMonth() === Number(m[2]) - 1 && d.getUTCDate() === Number(m[3]) ? `${m[1]}-${m[2]}-${m[3]}` : "";
}

/** Whole cents from "1234.5", without a float; null when it is no plain amount. More than two decimals are rounded. */
export function centsOf(s: string): number | null {
  const m = /^([+-]?)(\d{0,13})(?:\.(\d{0,10})|,(\d{1,2}))?$/.exec(s.trim());
  // "1,234" could be a thousand or one and a bit: not read, and counted as such.
  if (!m || !/\d/.test(s)) return null;
  const d = `${m[3] ?? m[4] ?? ""}000`;
  const c = Number(m[2]) * 100 + Number(d.slice(0, 2)) + (d.charCodeAt(2) >= 53 ? 1 : 0);
  return c === 0 ? 0 : m[1] === "-" ? -c : c;
}

/** The standard (RGS) code of an account, such as BSchCreHac; a code of the package's own is not one. */
const rgsOf = (...xs: (string | undefined)[]) => xs.map((x) => plain(x ?? "", 60)).find((x) => /^[BW][A-Z][a-z]{2}/.test(x)) ?? "";
const accountOf = (s: string) => s.replace(/[^0-9A-Za-z]/g, "").toUpperCase().slice(0, 35);

/** The file's own text encoding, from its first bytes. */
export function encodingOf(head: Uint8Array): string {
  if (head.length === 0) throw refuse("empty");
  if (head[0] === 0x50 && head[1] === 0x4b) throw refuse("zip");
  if (head[0] === 0xff && head[1] === 0xfe) return "utf-16le";
  if (head[0] === 0xfe && head[1] === 0xff) return "utf-16be";
  if (head[0] === 0x3c && head[1] === 0) return "utf-16le";
  if (head[0] === 0 && head[1] === 0x3c) return "utf-16be";
  let ascii = "";
  for (let i = 0; i < Math.min(head.length, 200); i++) ascii += String.fromCharCode(head[i]!);
  const said = (/^[^<]{0,4}<\?xml[^>]*\sencoding\s*=\s*["']([\w.:-]{1,30})["']/.exec(ascii)?.[1] ?? "utf-8").toLowerCase();
  if (["utf-8", "utf8", "us-ascii", "ascii"].includes(said)) return "utf-8";
  if (["iso-8859-1", "iso-8859-15", "windows-1252", "cp1252", "latin1"].includes(said)) return "windows-1252";
  throw refuse("encoding");
}

type Rec = Record<string, string>;

/** Takes the text in pieces of any size and gives the file when it has ended. */
export function auditReader(limits = LIMITS): { push(text: string): void; end(): AuditFile } {
  const out: AuditFile = { version: "", year: "", start: "", end: "", currency: "", software: "", company: "", suppliers: [], accounts: [], lines: [], subLines: [], saysLines: null, readLines: 0, unread: 0 };
  const stack: string[] = [];
  /** How deep the reader stands in an element with a card's or account's earlier versions (3.2); 0 is outside. */
  let past = 0, book = 0;
  let buf = "", text = "", rooted = false, done = false;
  let journal: AuditJournal = { id: "", name: "", type: "" }, tx: Rec = {}, txLines: Rec[] = [], rec: Rec = {}, banks: string[] = [], place: Rec = {};

  function open(name: string): void {
    if (!rooted) {
      if (name !== "auditfile") throw refuse("notxaf");
      rooted = true;
    } else if (!stack.length) throw refuse("broken");
    if (stack.push(name) > limits.depth) throw refuse("broken");
    text = "";
    if (past || name.endsWith("History")) { past++; return; }
    if (name === "customerSupplier") { rec = {}; banks = []; place = {}; }
    else if (name === "ledgerAccount" || name === "trLine" || name === "sbLine" || name === "obSbLine") rec = {};
    else if (name === "journal") journal = { id: "", name: "", type: "" };
    else if (name === "transaction") { tx = {}; txLines = []; }
    else if (name === "subledger") book++;
  }

  function close(name: string): void {
    if (stack.pop() !== name) throw refuse("broken");
    const parent = stack[stack.length - 1] ?? "";
    const value = text;
    text = "";
    if (past) { past--; return; }
    switch (parent) {
      case "header":
        if (name === "fiscalYear") out.year = plain(value, 9);
        else if (name === "startDate") out.start = dateOf(value);
        else if (name === "endDate") out.end = dateOf(value);
        else if (name === "curCode") out.currency = plain(value, 3).toUpperCase();
        else if (name === "softwareDesc") out.software = plain(value, 60);
        // Only version 2 has these in its header.
        else if (name === "auditfileVersion") throw refuse("old");
        break;
      case "company": if (name === "companyName") out.company = plain(value, 100); break;
      case "customerSupplier": case "ledgerAccount": case "trLine": case "sbLine": case "obSbLine": if (value) rec[name] = value; break;
      case "bankAccount": if (name === "bankAccNr" && stack[stack.length - 2] === "customerSupplier" && banks.length < 50) { const a = accountOf(value); if (a) banks.push(a); } break;
      case "streetAddress": case "postalAddress": if ((name === "postalCode" || name === "number") && !place[name] && stack[stack.length - 2] === "customerSupplier") place[name] = accountOf(value); break;
      case "journal":
        if (name === "jrnID") journal.id = plain(value, 35);
        else if (name === "desc") journal.name = plain(value, 100);
        else if (name === "jrnTp") journal.type = plain(value, 2).toUpperCase();
        break;
      case "transaction": if (name !== "trLine" && value) tx[name] = value; break;
      case "transactions": if (name === "linesCount" && /^\d{1,10}$/.test(value.trim())) out.saysLines = Number(value.trim()); break;
    }
    if (name === "customerSupplier") {
      if (out.suppliers.length >= limits.suppliers) throw refuse("big");
      const open = centsOf(rec.opBalDesc ?? "");
      out.suppliers.push({
        id: plain(rec.custSupID ?? "", 35), name: plain(rec.custSupName ?? "", 100), type: plain(rec.custSupTp ?? "", 1).toUpperCase(), vat: accountOf(rec.taxRegIdent ?? ""), kvk: accountOf(rec.commerceNr ?? ""),
        place: place.postalCode && place.number ? `${place.postalCode} ${place.number}` : "", accounts: [...new Set(banks)], openCents: open === null ? null : (rec.opBalTp ?? "").trim() === "D" ? -open || 0 : open,
      });
    } else if (name === "ledgerAccount") {
      if (out.accounts.length >= limits.suppliers) throw refuse("big");
      out.accounts.push({ id: plain(rec.accID ?? "", 35), name: plain(rec.accDesc ?? "", 255), type: plain(rec.accTp ?? "", 2).toUpperCase(), rgs: rgsOf(rec.RGScode, rec.leadReference, rec.leadCode) });
    } else if (name === "trLine") {
      if (++out.readLines > limits.lines) throw refuse("big");
      txLines.push(rec);
    } else if (name === "transaction") {
      const nr = plain(tx.nr ?? "", 35), booked = dateOf(tx.trDt ?? "");
      for (const l of txLines) {
        const cents = signed(l), date = dateOf(l.effDate ?? "") || booked;
        if (cents === null || !date) { out.unread++; continue; }
        out.lines.push({
          journal, nr, line: plain(l.nr ?? "", 35), account: plain(l.accID ?? "", 35), booked: booked || date, date, docRef: plain(l.docRef ?? "", 60), text: plain(l.desc ?? tx.desc ?? "", 120), cents,
          supplier: plain(l.custSupID ?? "", 35), invoice: plain(l.invRef ?? "", 60), ownAccount: accountOf(l.bankAccNr ?? ""), otherAccount: accountOf(l.offsetBankAccNr ?? ""),
        });
      }
    } else if (name === "sbLine" || name === "obSbLine") {
      if (out.subLines.length >= limits.lines) throw refuse("big");
      const cents = signed(rec);
      if (cents !== null) out.subLines.push({ key: keyOf(rec.jrnID, rec.trNr, rec.trLineNr), supplier: plain(rec.custSupID ?? "", 35), invoice: plain(rec.invRef ?? "", 60), date: dateOf(rec.invDt ?? ""), cents, opening: name === "obSbLine", book });
    }
  }

  const signed = (r: Rec): number | null => {
    const c = centsOf(r.amnt ?? ""), side = (r.amntTp ?? "").trim().toUpperCase();
    return c === null || (side !== "D" && side !== "C") ? null : side === "D" ? c : -c || 0;
  };
  const add = (raw: string) => { if (text.length < limits.text) text += raw.slice(0, limits.text - text.length); };

  /** Reads what is complete in `buf`. A tag or comment cut in two waits for the next piece, up to a limit. */
  function run(last: boolean): void {
    let at = 0;
    const rest = () => { if (last || buf.length - at > limits.token) throw refuse("broken"); };
    for (;;) {
      const lt = buf.indexOf("<", at);
      if (lt < 0) {
        // Text without a tag yet: kept whole (an entity can be cut in two), and too long is no audit file.
        if (at < buf.length) { if (last ? buf.slice(at).trim() !== "" : buf.length - at > limits.token) throw refuse(rooted ? "broken" : "notxml"); }
        break;
      }
      if (lt > at) {
        const t = buf.slice(at, lt);
        if (stack.length) add(entities(t));
        else if (t.replace(/^\ufeff/, "").trim() !== "") throw refuse(rooted ? "broken" : "notxml");
        at = lt;
      }
      const next = buf[at + 1];
      if (next === undefined) { rest(); break; }
      if (next === "?") {
        const e = buf.indexOf("?>", at + 2);
        if (e < 0) { rest(); break; }
        at = e + 2;
      } else if (next === "!") {
        if (buf.length - at < 9 && !last) break;
        if (buf.startsWith("<!--", at)) {
          const e = buf.indexOf("-->", at + 4);
          if (e < 0) { rest(); break; }
          // A large export can come in parts; a later part has no suppliers and no accounts.
          if (/vervolgbestand/i.test(buf.slice(at, Math.min(e, at + 200)))) throw refuse("part");
          at = e + 3;
        } else if (buf.startsWith("<![CDATA[", at)) {
          const e = buf.indexOf("]]>", at + 9);
          if (e < 0) { rest(); break; }
          if (!stack.length) throw refuse("broken");
          add(buf.slice(at + 9, e));
          at = e + 3;
        } else throw refuse("doctype");
      } else {
        const e = tagEnd(at + 1);
        if (e < 0) { rest(); break; }
        if (next === "/") close(local(buf.slice(at + 2, e).trim()));
        else {
          const inner = buf.slice(at + 1, e), empty = inner.endsWith("/");
          const name = /^[^\s/]+/.exec(inner)?.[0] ?? "";
          if (!rooted) versionOf(inner);
          open(local(name));
          if (empty) close(local(name));
        }
        at = e + 1;
        if (rooted && !stack.length) done = true;
      }
    }
    buf = buf.slice(at);
  }
  /** Where this tag ends: a ">" inside a quoted value does not count. */
  function tagEnd(from: number): number {
    const gt = buf.indexOf(">", from);
    if (gt < 0) return -1;
    let quote = "";
    for (let i = from; i < buf.length; i++) {
      const c = buf[i]!;
      if (quote) { if (c === quote) quote = ""; } else if (c === '"' || c === "'") quote = c; else if (c === ">") return i; else if (c === "<") throw refuse("broken");
    }
    return -1;
  }
  const names = new Map<string, string>();
  function local(name: string): string {
    let n = names.get(name);
    if (n === undefined) {
      if (!/^(?:[\w.-]+:)?[A-Za-z_][\w.-]*$/.test(name) || name.length > 100) throw refuse(rooted ? "broken" : "notxml");
      n = name.slice(name.indexOf(":") + 1);
      if (names.size < 2_000) names.set(name, n);
    }
    return n;
  }
  function versionOf(root: string): void {
    if (/CLAIR2|XAF[/_]2\.\d/i.test(root)) throw refuse("old");
    const v = /XAF[/_](\d\.\d)/i.exec(root)?.[1];
    if (v) out.version = v;
  }
  function entities(t: string): string {
    if (!t.includes("&")) return t;
    return t.replace(/&([^;&]{0,12})(;?)/g, (_m, e: string, semi: string) => {
      const known: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };
      if (semi && Object.hasOwn(known, e)) return known[e]!;
      const n = semi ? /^#(?:x([0-9a-f]{1,6})|(\d{1,7}))$/i.exec(e) : null;
      const code = n ? (n[1] ? parseInt(n[1], 16) : Number(n[2])) : 0;
      // Any other name would need a doctype to mean something.
      if (!code || code > 0x10ffff) throw refuse("doctype");
      return code >= 0xd800 && code <= 0xdfff ? " " : String.fromCodePoint(code);
    });
  }

  return {
    push(piece) { buf += piece; run(false); },
    end() {
      run(true);
      if (!rooted) throw refuse("notxml");
      if (!done || stack.length) throw refuse("broken");
      if (!out.lines.length) throw refuse("nothing");
      return out;
    },
  };
}

const keyOf = (journal: string | undefined, nr: string | undefined, line: string | undefined) => [journal, nr, line].map((x) => plain(x ?? "", 35)).join("\u0000");

/** The bookkeeping in terms of suppliers: which lines are bills, which are payments. What cannot be told is counted. */
export function factsOf(f: AuditFile): Facts {
  const accounts = new Map(f.accounts.map((a) => [a.id, a]));
  // Prepaid to a supplier, or still to come, is not the creditors' account; nor is anything of customers.
  const isCreditors = (a: AuditAccount) => (a.rgs ? /^BSchCre/i.test(a.rgs) : a.type !== "P" && /crediteur|creditor|leverancier|accounts? payable|trade payable/i.test(a.name) && !/debiteur|debtor|vooruit|prepa|te ontvangen|korting/i.test(a.name));
  const isBank = (a: AuditAccount | undefined) => !!a && (a.rgs ? /^BLim/i.test(a.rgs) : a.type !== "P" && /\bbank|\bkas\b|\bgiro|liquide|spaarrek|kruispost|\bcash\b|paypal|mollie/i.test(a.name) && !/bankkosten|lening|krediet/i.test(a.name));
  const isTransit = (a: AuditAccount | undefined) => !!a && (/^BLimKru/i.test(a.rgs) || /kruispost|onderweg|betaal(opdracht|batch)|payments? in transit/i.test(a.name));
  const journalType = (j: AuditJournal) => {
    // Business Central has no journal types and keeps the opening balance in a journal with this code.
    if (/^(beginbalans|opening)/i.test(j.id)) return "O";
    if (/^[BCPSMOY]$/.test(j.type)) return j.type;
    if (/inkoop|purchase/i.test(j.name)) return "P";
    if (/verkoop|sales/i.test(j.name)) return "S";
    if (/opening|beginbalans/i.test(j.name)) return "O";
    if (/\bbank|\bgiro/i.test(j.name)) return "B";
    if (/\bkas\b|\bcash\b/i.test(j.name)) return "C";
    if (/memoriaal|\bmemo\b/i.test(j.name)) return "M";
    return "";
  };

  // The same number can stand for a customer and for a supplier: on the creditors' account it is the supplier.
  const suppliers = new Map<string, AuditSupplier>();
  for (const s of f.suppliers) {
    const had = suppliers.get(s.id);
    if (!s.id || (had && !(had.type === "C" && s.type !== "C"))) continue;
    suppliers.set(s.id, s);
  }

  const sub = new Map<string, SubLine[]>();
  for (const s of f.subLines) if (!s.opening) {
    // The same booking can stand in more than one subledger: the first one that names it counts.
    const l = sub.get(s.key);
    if (!l) sub.set(s.key, [s]); else if (l[0]!.book === s.book) l.push(s);
  }

  // Every booking's lines together, in the file's order.
  const bookings: { type: string; lines: AuditLine[] }[] = [];
  let last: AuditLine | null = null;
  for (const l of f.lines) {
    if (last && last.journal === l.journal && last.nr === l.nr && last.booked === l.booked) bookings[bookings.length - 1]!.lines.push(l);
    else bookings.push({ type: journalType(l.journal), lines: [l] });
    last = l;
  }

  const creditors = new Set(f.accounts.filter(isCreditors).map((a) => a.id));
  let guessed = false;
  if (!f.lines.some((l) => creditors.has(l.account))) {
    // No account says it is the creditors' one: the balance account that purchase bookings credit most often.
    const n = new Map<string, number>();
    let purchases = 0;
    for (const b of bookings) if (b.type === "P") {
      purchases++;
      for (const id of new Set(b.lines.filter((l) => l.cents < 0 && accounts.get(l.account)?.type !== "P").map((l) => l.account))) n.set(id, (n.get(id) ?? 0) + 1);
    }
    const top = [...n].sort((a, b) => b[1] - a[1])[0];
    if (top && top[1] * 2 >= purchases) { creditors.clear(); creditors.add(top[0]); guessed = true; }
  }

  const bills: Bill[] = [], payments: Payment[] = [], own = new Set<string>();
  const opening: Facts["opening"] = { known: false, unknown: [], items: [] };
  for (const s of f.subLines) if (s.opening && s.supplier && suppliers.get(s.supplier)?.type !== "C") { opening.known = true; opening.items.push({ supplier: s.supplier, number: s.invoice, cents: -s.cents || 0 }); }
  const booked: Facts["opening"]["items"] = [];
  let withoutSupplier = 0;

  for (const b of bookings) {
    for (const l of b.lines) if (l.ownAccount) own.add(l.ownAccount);
    const mine = b.lines.filter((l) => creditors.has(l.account));
    if (!mine.length) continue;
    const named = new Set(b.lines.map((l) => l.supplier).filter(Boolean));
    const others = new Set(b.lines.map((l) => l.otherAccount).filter(Boolean));
    const moneyMoves = b.type === "B" || b.type === "C" || (b.type !== "P" && b.type !== "S" && b.lines.some((l) => !creditors.has(l.account) && (isBank(accounts.get(l.account)) || isTransit(accounts.get(l.account)))));
    // Version 3.2 can keep the supplier and the invoice in a subledger only: those lines then stand in for this one.
    const parts = mine.flatMap((l) => {
      const key = keyOf(l.journal.id, l.nr, l.line), s = sub.get(key) ?? [];
      // Once only: a file can give many lines the same number.
      sub.delete(key);
      if (s.length > 1 && !l.invoice && s.reduce((n, x) => n + x.cents, 0) === l.cents) return s.map((x) => ({ l, supplier: x.supplier || l.supplier, invoice: x.invoice, date: x.date || l.date, cents: x.cents }));
      return [{ l, supplier: l.supplier || s[0]?.supplier || (named.size === 1 ? [...named][0]! : ""), invoice: l.invoice || s[0]?.invoice || "", date: s[0]?.date || l.date, cents: l.cents }];
    });
    const suppliersHere = new Set(parts.map((p) => p.supplier)).size;
    const groups = new Map<string, Bill>();
    for (const p of parts) {
      if (p.cents === 0) continue;
      if (!p.supplier) { withoutSupplier++; continue; }
      const booking = plain(`${p.l.journal.id} ${p.l.nr}`, 71);
      if (b.type === "O") { opening.known = true; booked.push({ supplier: p.supplier, number: p.invoice, cents: -p.cents }); continue; }
      if (moneyMoves) {
        payments.push({ supplier: p.supplier, number: p.invoice, cents: p.cents, date: p.l.booked, booking, account: p.l.otherAccount || (suppliersHere === 1 && others.size === 1 ? [...others][0]! : "") });
        continue;
      }
      // One bill can be split over lines with the same number; lines without a number are bills of their own.
      const key = p.invoice ? `${p.supplier}\u0000${p.invoice}\u0000${p.l.docRef}` : `\u0000${groups.size}`;
      const g = groups.get(key);
      if (g) g.cents -= p.cents;
      else groups.set(key, { supplier: p.supplier, number: p.invoice, cents: -p.cents, date: p.date, booking, docRef: p.l.docRef, kind: b.type === "M" ? "correction" : "bill" });
    }
    for (const g of groups.values()) if (g.cents !== 0) bills.push(g.kind === "bill" && g.cents < 0 ? { ...g, kind: "credit" } : g);
  }
  // Some files hold the opening twice, in a subledger and as a booking: the bookings count then.
  if (booked.length) opening.items = booked;
  // Version 4.0 gives each supplier's balance at the start instead of the open bills.
  if (!opening.known && f.suppliers.some((s) => s.type !== "C" && s.openCents !== null)) {
    opening.known = true;
    opening.unknown = f.suppliers.filter((s) => s.type !== "C" && s.openCents === null).map((s) => s.id);
    for (const s of f.suppliers) if (s.type !== "C" && s.openCents) opening.items.push({ supplier: s.id, number: "", cents: s.openCents });
  }

  const start = f.start || f.lines.reduce((m, l) => (l.booked < m ? l.booked : m), "9999-12-31");
  return {
    year: f.year, start, end: f.end, currency: f.currency || "EUR", software: f.software, company: f.company, version: f.version,
    suppliers: [...suppliers.values()].filter((s) => s.type !== "C"), bills, payments, opening, ownAccounts: [...own],
    seen: { lines: f.readLines, saysLines: f.saysLines, unread: f.unread, creditorAccounts: [...creditors], guessedAccounts: guessed, withoutSupplier },
  };
}

/** A whole file, piece by piece, so a page stays usable while it reads. */
export async function readAuditFile(size: number, pieces: AsyncIterable<Uint8Array>, limits = LIMITS): Promise<Facts> {
  if (size > limits.bytes) throw refuse("big");
  const reader = auditReader(limits);
  let decoder: TextDecoder | null = null, total = 0;
  for await (const p of pieces) {
    if (!p.length) continue;
    if ((total += p.length) > limits.bytes) throw refuse("big");
    decoder ??= new TextDecoder(encodingOf(p));
    reader.push(decoder.decode(p, { stream: true }));
  }
  if (!decoder) throw refuse("empty");
  reader.push(decoder.decode());
  return factsOf(reader.end());
}
