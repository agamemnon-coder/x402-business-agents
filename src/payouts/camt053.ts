// camt.053 intake (the bank file rail's counterpart): an ISO 20022 BankToCustomerStatement (camt.053.001.02 to .13) that
// the company's bank sends back, read strictly so Purser can see what the bank actually booked for the pain.001 files it
// wrote (src/payouts/bankFile.ts). This file only reads; matching against the payouts is src/payouts/statementRecon.ts.
//
// A statement is untrusted data (CLAUDE.md, invariant 6): it is parsed by src/ap/xmlStrict.ts (no DOCTYPE, no entity
// beyond XML's five, UTF-8 only, caps on size, depth and element count), the fields are lifted out of the tree by their
// ISO 20022 places only, and the lifted object is then checked with zod (every amount a plain decimal with a currency,
// every code from its list, every text capped) before anything uses it. Nothing in a statement is ever an instruction:
// the remittance and the return's additional information are kept as text and never read for meaning (./statementRecon.ts looks in it for one of our own terms hashes, nothing else).
//
// What is read, per entry (Ntry) and per transaction in it (NtryDtls/TxDtls): the amount in integer cents and its
// currency, credit or debit (CdtDbtInd), reversal (RvslInd), the status (BOOK, PDNG, INFO; Sts or Sts/Cd), the booking
// date, the bank's entry reference (AcctSvcrRef), the EndToEndId, the creditor's and the debtor's IBAN (RltdPties), the
// remittance (Ustrd, Strd/CdtrRefInf/Ref) and the return information (RtrInf: its reason code and additional text).
// Of the statement: the message id, the statement id and the account (its IBAN) the statement is of.
//
// Not covered: camt.052 (intraday) and camt.054 (notifications), the XSD itself (no camt.053 schema is vendored here),
// batch bookings whose transactions carry no amount of their own (refused, never guessed), and amounts in currencies
// with other than two decimals (refused when they carry more than two).

import { z } from "zod";
import { child, kids, parseXmlStrict, XmlRefused, type XmlElement, type XmlLimits } from "../ap/xmlStrict.js";
import { ibanValid } from "../lib/iban.js";

/** The largest statement read: far above a day's statement of a company's own account. */
export const CAMT053_MAX_BYTES = 4 * 1024 * 1024;
/** Entries and transactions a statement may hold; past these it is refused, never truncated. */
export const CAMT053_MAX_ENTRIES = 5_000;
const LIMITS: XmlLimits = { maxBytes: CAMT053_MAX_BYTES, maxDepth: 32, maxElements: 150_000, maxAttrs: 16, maxNameLength: 128, maxTextLength: 4096 };
const NS = /^urn:iso:std:iso:20022:tech:xsd:camt\.053\.001\.(0[2-9]|1[0-3])$/;

/** A document that is not a camt.053 statement Purser can read: nothing is recorded. */
export class Camt053Refused extends Error {
  constructor(readonly code: string, message: string) {
    super(message);
    this.name = "Camt053Refused";
  }
}

export type EntryStatus = "BOOK" | "PDNG" | "INFO";
export type CreditDebit = "CRDT" | "DBIT";

export interface StatementTx {
  /** The EndToEndId as the bank reports it; null when absent or NOTPROVIDED. */
  endToEndId: string | null;
  amountCents: number;
  currency: string;
  creditorIban: string | null;
  debtorIban: string | null;
  /** Unstructured and structured remittance, joined, at most 280 characters. Data only. */
  remittance: string;
  /** Set when the transaction is a return (RtrInf): its reason code (ISO external code or proprietary) and text. */
  returnInfo: { reason: string | null; additional: string } | null;
}

export interface StatementEntry {
  /** 0-based position of the entry within its statement. */
  index: number;
  /** The bank's own reference of the entry (AcctSvcrRef), or null. */
  ref: string | null;
  amountCents: number;
  currency: string;
  creditDebit: CreditDebit;
  reversal: boolean;
  status: EntryStatus;
  bookingDate: string | null;
  transactions: StatementTx[];
}

export interface StatementPart { id: string; accountIban: string; accountCurrency: string | null; entries: StatementEntry[] }
export interface Camt053 { version: string; msgId: string; createdAt: string; statements: StatementPart[] }

// ── The fields lifted from the tree, as strings, then held to zod ──

const AMOUNT = /^(0|[1-9]\d{0,14})(\.\d{1,5})?$/;
const CCY = /^[A-Z]{3}$/;
/** Characters nobody sees (controls, direction marks, zero-width): in no identifier, and taken out of a text (24 Dec 2026). */
const UNSEEN = /[\p{Cc}\p{Cf}\p{Default_Ignorable_Code_Point}]/gu;
const ID35 = z.string().min(1).max(35, { abort: true }).regex(/^[^\s<>&]+(?: [^\s<>&]+)*$/, "an identifier without markup or line breaks").refine((s) => s.search(UNSEEN) < 0, "an identifier without hidden characters");
const IBAN = z.string().regex(/^[A-Z]{2}\d{2}[A-Z0-9]{1,30}$/, "an IBAN").refine(ibanValid, "an IBAN with a valid checksum");
const DATE = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "a date").refine((s) => !Number.isNaN(Date.parse(`${s}T00:00:00Z`)) && new Date(`${s}T00:00:00Z`).toISOString().startsWith(s), "a real date");
const Amt = z.object({ value: z.string().regex(AMOUNT, "an amount as a plain decimal"), ccy: z.string().regex(CCY, "a currency as an ISO 4217 code") }).strict();
const Text = (max: number) => z.string().max(max * 4).transform((s) => s.replace(/\s+/g, " ").replace(UNSEEN, "").trim().slice(0, max));

const RawTx = z.object({
  endToEndId: ID35.nullable(),
  amt: Amt.nullable(),
  creditorIban: IBAN.nullable(),
  debtorIban: IBAN.nullable(),
  remittance: z.array(Text(140)).max(10),
  returnInfo: z.object({ reason: z.string().regex(/^[A-Za-z0-9]{1,35}$/, "a return reason code").nullable(), additional: z.array(Text(105)).max(5) }).strict().nullable(),
}).strict();
const RawEntry = z.object({
  ref: ID35.nullable(),
  amt: Amt,
  creditDebit: z.enum(["CRDT", "DBIT"]),
  reversal: z.enum(["true", "false"]).nullable(),
  status: z.enum(["BOOK", "PDNG", "INFO"]),
  bookingDate: DATE.nullable(),
  txs: z.array(RawTx).max(CAMT053_MAX_ENTRIES),
}).strict();
const RawStatement = z.object({
  msgId: ID35,
  createdAt: z.string().min(1).max(40),
  statements: z.array(z.object({ id: ID35, accountIban: IBAN, accountCurrency: z.string().regex(CCY).nullable(), entries: z.array(RawEntry).max(CAMT053_MAX_ENTRIES) }).strict()).min(1).max(50),
}).strict();

/** A decimal amount as integer cents: at most two decimals that are not zero, never a float. */
function cents(value: string, where: string): number {
  const m = AMOUNT.exec(value)!;
  const frac = (m[2] ?? "").slice(1);
  if (frac.length > 2 && /[1-9]/.test(frac.slice(2))) throw new Camt053Refused("amount", `${where}: the amount ${value} has fractions of a cent; it is not read`);
  const c = Number(m[1]) * 100 + Number(frac.slice(0, 2).padEnd(2, "0"));
  if (!Number.isSafeInteger(c)) throw new Camt053Refused("amount", `${where}: the amount ${value} is too large`);
  return c;
}

/** Parses and checks a camt.053 statement; throws Camt053Refused when it cannot be read as one. */
export function parseCamt053(input: Uint8Array | string): Camt053 {
  let root: XmlElement;
  try {
    root = parseXmlStrict(input, LIMITS);
  } catch (e) {
    if (e instanceof XmlRefused) throw new Camt053Refused(`xml_${e.code}`, `not read: ${e.message}`);
    throw e;
  }
  const version = NS.exec(root.ns);
  if (!version || root.local !== "Document") throw new Camt053Refused("not_camt053", `not a camt.053 statement: the root is {${root.ns.slice(0, 80)}}${root.local.slice(0, 40)}`);
  const ns = root.ns;
  const at = (el: XmlElement | null | undefined, ...path: string[]): XmlElement | null => {
    let cur: XmlElement | null = el ?? null;
    for (const local of path) cur = child(cur, ns, local);
    return cur;
  };
  const text = (el: XmlElement | null | undefined): string | null => (el ? el.text.trim() : null);
  const amt = (el: XmlElement | null): { value: string; ccy: string } | null => (el ? { value: el.text.trim(), ccy: el.attrs.find((a) => a.ns === "" && a.local === "Ccy")?.value ?? "" } : null);

  const stmt = at(root, "BkToCstmrStmt");
  if (!stmt) throw new Camt053Refused("not_camt053", "not a camt.053 statement: no BkToCstmrStmt");
  let count = 0;
  const raw = {
    msgId: text(at(stmt, "GrpHdr", "MsgId")) ?? "",
    createdAt: text(at(stmt, "GrpHdr", "CreDtTm")) ?? "",
    statements: kids(stmt, ns, "Stmt").map((s) => ({
      id: text(at(s, "Id")) ?? "",
      accountIban: (text(at(s, "Acct", "Id", "IBAN")) ?? "").replace(/\s+/g, "").toUpperCase(),
      accountCurrency: text(at(s, "Acct", "Ccy")),
      entries: kids(s, ns, "Ntry").map((n) => {
        if (++count > CAMT053_MAX_ENTRIES) throw new Camt053Refused("too_many", `more than ${CAMT053_MAX_ENTRIES} entries and transactions; nothing is read`);
        const sts = at(n, "Sts");
        const bookDate = text(at(n, "BookgDt", "Dt")) ?? (text(at(n, "BookgDt", "DtTm"))?.slice(0, 10) ?? null);
        return {
          ref: text(at(n, "AcctSvcrRef")),
          amt: amt(at(n, "Amt")) ?? { value: "", ccy: "" },
          creditDebit: text(at(n, "CdtDbtInd")) ?? "",
          reversal: text(at(n, "RvslInd")),
          status: (sts && sts.children.length ? text(at(sts, "Cd")) : text(sts)) ?? "",
          bookingDate: bookDate,
          txs: kids(at(n, "NtryDtls"), ns, "TxDtls").map((tx) => {
            if (++count > CAMT053_MAX_ENTRIES) throw new Camt053Refused("too_many", `more than ${CAMT053_MAX_ENTRIES} entries and transactions; nothing is read`);
            const e2e = text(at(tx, "Refs", "EndToEndId"));
            const rtr = at(tx, "RtrInf");
            const iban = (el: XmlElement | null) => { const v = text(el); return v === null ? null : v.replace(/\s+/g, "").toUpperCase(); };
            return {
              endToEndId: e2e === null || e2e === "" || e2e === "NOTPROVIDED" ? null : e2e,
              amt: amt(at(tx, "Amt")) ?? amt(at(tx, "AmtDtls", "TxAmt", "Amt")),
              creditorIban: iban(at(tx, "RltdPties", "CdtrAcct", "Id", "IBAN")),
              debtorIban: iban(at(tx, "RltdPties", "DbtrAcct", "Id", "IBAN")),
              remittance: [...kids(at(tx, "RmtInf"), ns, "Ustrd").map((u) => u.text), ...kids(at(tx, "RmtInf"), ns, "Strd").map((s) => text(at(s, "CdtrRefInf", "Ref")) ?? "").filter(Boolean)],
              returnInfo: rtr ? { reason: text(at(rtr, "Rsn", "Cd")) ?? text(at(rtr, "Rsn", "Prtry")), additional: kids(rtr, ns, "AddtlInf").map((a) => a.text) } : null,
            };
          }),
        };
      }),
    })),
  };

  const parsed = RawStatement.safeParse(raw);
  if (!parsed.success) {
    const i = parsed.error.issues[0]!;
    throw new Camt053Refused("invalid", `not a statement Purser can read: ${i.path.join(".") || "statement"}: ${i.message}`);
  }
  const p = parsed.data;
  // The same bank reference twice in the document (in one statement or across two), for the same status: refused.
  const refs = new Set<string>();
  const statements: StatementPart[] = p.statements.map((s, si) => {
    return {
      id: s.id, accountIban: s.accountIban, accountCurrency: s.accountCurrency,
      entries: s.entries.map((n, ni) => {
        const where = `statement ${si + 1}, entry ${ni + 1}`;
        if (n.ref !== null) {
          // The same bank reference twice in one statement, for the same status, is not one entry booked: refused.
          const k = `${s.accountIban}\u0000${n.ref}\u0000${n.status}`;
          if (refs.has(k)) throw new Camt053Refused("invalid", `${where}: the bank's entry reference ${n.ref} appears twice in the document`);
          refs.add(k);
        }
        const entryCents = cents(n.amt.value, where);
        const txs: StatementTx[] = n.txs.map((t, ti) => {
          const amount = t.amt ?? (n.txs.length === 1 ? n.amt : null);
          if (!amount) throw new Camt053Refused("invalid", `${where}, transaction ${ti + 1}: a batch booking's transaction has no amount of its own; it is not guessed`);
          if (amount.ccy !== n.amt.ccy) throw new Camt053Refused("invalid", `${where}, transaction ${ti + 1}: in ${amount.ccy}, the entry in ${n.amt.ccy}`);
          return {
            endToEndId: t.endToEndId, amountCents: cents(amount.value, `${where}, transaction ${ti + 1}`), currency: amount.ccy,
            creditorIban: t.creditorIban, debtorIban: t.debtorIban, remittance: t.remittance.filter(Boolean).join(" / ").slice(0, 280),
            returnInfo: t.returnInfo ? { reason: t.returnInfo.reason, additional: t.returnInfo.additional.filter(Boolean).join(" ").slice(0, 210) } : null,
          };
        });
        if (txs.length > 0) {
          const total = txs.reduce((a, t) => a + t.amountCents, 0);
          if (total !== entryCents) throw new Camt053Refused("invalid", `${where}: its transactions add up to ${total} cents, the entry is ${entryCents}`);
        }
        return {
          index: ni, ref: n.ref, amountCents: entryCents, currency: n.amt.ccy, creditDebit: n.creditDebit, reversal: n.reversal === "true",
          status: n.status, bookingDate: n.bookingDate, transactions: txs,
        };
      }),
    };
  });
  return { version: `camt.053.001.${version[1]!}`, msgId: p.msgId, createdAt: p.createdAt, statements };
}
