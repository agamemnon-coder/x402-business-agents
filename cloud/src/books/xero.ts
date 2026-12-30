// Bills to Xero (20 Nov): a company that connected its own Xero organisation (Settings, "Connect Xero"; cloud/src/connect.ts)
// sends its supplier invoices there as DRAFT bills (Xero's Invoices with Type ACCPAY), from Purser Cloud.
//
// A draft only: Purser never authorises a bill in Xero, never pays one and never marks one paid; a person in Xero checks
// and approves each draft there. Calls go to api.xero.com only, with the company's own token and its own organisation's id
// (xero-tenant-id): one company's push can never reach another company's Xero.
//
// No second bill for one invoice in one organisation: books_pushes says, per organisation, what was sent, and is written
// before the bill goes. After a sending whose answer is not known, Purser first looks at Xero for a bill with that number of
// that supplier and only sends again when there is none. Only one with the same amount and currency counts as arrived; one
// with another amount is not sent beside it and not taken for it, but shown with both amounts, for a person to decide. Xero's own Idempotency-Key helps for minutes only: it keeps a key
// 6 minutes from the first call (developer.xero.com/documentation/guides/idempotent-requests/idempotency, read 30 Dec 2026).
// What this does not do: a bill somebody typed into Xero by hand is not found at a first sending, and one whose number or
// supplier was changed in Xero is not found after a lost answer. The draft is for a person to check.
//
// Not sent: the invoice's PDF. Xero takes a file only from an app with the right accounting.attachments (its "Scopes" page,
// read 30 Dec 2026), which also opens the files on every other record; Purser does not ask for it, and the page says so.
//
// From Xero's documentation (developer.xero.com, Accounting API "Invoices" and "Connections", read 20 Nov and 30 Dec 2026):
//   POST https://api.xero.com/api.xro/2.0/Invoices?summarizeErrors=false   { Invoices: [ { Type: "ACCPAY", Contact: { Name },
//        InvoiceNumber, Reference, Date, DueDate, CurrencyCode, Status: "DRAFT", LineAmountTypes: "Exclusive",
//        LineItems: [ { Description, Quantity, UnitAmount, AccountCode, TaxType?, TaxAmount } ] } ] }
//   GET https://api.xero.com/api.xro/2.0/Invoices?InvoiceNumbers=…&summaryOnly=true&page=1: the bills with these numbers. A
//   bill's number is not unique in Xero (two suppliers may use the same one), so the supplier is compared here.
//   A contact named that does not exist yet is made by Xero. TaxType is left to the account's default tax rate unless
//   the company named its own for the VAT code, and TaxAmount carries Purser's VAT (Xero takes an override of its own calculation); the draft is for a person to check.
//   GET https://api.xero.com/connections: the organisations a token may call (id, tenantId, authEventId); DELETE
//        https://api.xero.com/connections/{connectionId} ends one of them.
// Status: built and tested against a stand-in shaped like these pages; not yet run against a Xero demo company.

import { accessToken, ConnectRefused, type ConnectEnv } from "../connect.js";
import { MESSAGES } from "../../../src/ui/i18n.js";
import { billLine, bookedBills, type BookedBill } from "../bookCodes.js";
import { fromB64, sha256Hex } from "../crypto.js";
import { logEvent } from "../log.js";
import type { Sql } from "../store.js";
import { TenantDb, WriteConflict } from "../tenant.js";

const API = "https://api.xero.com";
const GUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** Bills per push: one request each, or two after a lost answer: under Xero's 60 calls a minute per organisation. */
export const XERO_PUSH_MAX = 25;

interface XeroConnection { id: string; tenantId: string; tenantType?: unknown; authEventId?: unknown; updatedDateUtc?: unknown }
/** Every connection of the person this token is of to Purser's app (GET /connections); null: Xero did not say. */
async function connectionsAt(f: typeof fetch, token: string): Promise<XeroConnection[] | null> {
  const res = await f(`${API}/connections`, { method: "GET", headers: { authorization: `Bearer ${token}`, accept: "application/json" }, signal: AbortSignal.timeout(15_000) }).catch(() => null);
  const list: unknown = res?.ok ? await res.json().catch(() => null) : null;
  return Array.isArray(list) ? list as XeroConnection[] : null;
}

/** The organisation a fresh token was issued for: the connection of this consent (authEventId), else the newest one. */
export async function xeroTenantOf(f: typeof fetch, token: string): Promise<string | null> {
  const orgs = ((await connectionsAt(f, token)) ?? []).filter((c) => typeof c.tenantId === "string" && GUID.test(c.tenantId) && (c.tenantType === undefined || c.tenantType === "ORGANISATION"));
  let event: unknown = null;
  try { event = (JSON.parse(new TextDecoder().decode(fromB64(token.split(".")[1] ?? ""))) as { authentication_event_id?: unknown }).authentication_event_id; } catch { event = null; }
  const mine = orgs.find((c) => typeof event === "string" && c.authEventId === event);
  const newest = [...orgs].sort((x, y) => String(y.updatedDateUtc ?? "").localeCompare(String(x.updatedDateUtc ?? "")))[0];
  return (mine ?? newest)?.tenantId ?? null;
}

/**
 * Ends one organisation's connection to Purser and leaves the person's others (developer.xero.com, "Managing Connections",
 * read 30 Dec 2026: DELETE https://api.xero.com/connections/{connectionId}, the id from GET /connections). Then asks what this
 * login still has with Purser: "last" when nothing, "others" when something, null when Xero did not end it or did not say.
 * Only that something is left is used, never which organisation.
 */
export async function endXeroConnection(f: typeof fetch, token: string, org: string): Promise<"last" | "others" | null> {
  let list = await connectionsAt(f, token);
  for (const c of list?.filter((x) => x.tenantId === org) ?? []) {
    if (typeof c.id !== "string" || !GUID.test(c.id)) return null;
    const res = await f(`${API}/connections/${c.id}`, { method: "DELETE", headers: { authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(15_000) }).catch(() => null);
    if (!res?.ok) return null;
    list = await connectionsAt(f, token);
  }
  return !list || list.some((x) => x.tenantId === org) ? null : list.length ? "others" : "last";
}

const clean = (s: string, n = 200) => [...s].map((ch) => (ch.charCodeAt(0) < 32 || ch.charCodeAt(0) === 127 ? " " : ch)).join("").replace(/ +/g, " ").trim().slice(0, n);

/**
 * One Purser supplier invoice as a Xero draft bill: one line per line the ledger booked, in the company's own account.
 * TaxType is set only when the company named its own Xero tax rate for that VAT code (../bookCodes.ts).
 */
export function xeroBill(b: BookedBill): Record<string, unknown> {
  return {
    Type: "ACCPAY", Contact: { Name: clean(b.vendor, 255) || "Unknown supplier" }, InvoiceNumber: clean(b.invoice_no, 255), Reference: `Purser ${b.id}`,
    ...(b.issue_date ? { Date: b.issue_date.slice(0, 10) } : {}), DueDate: b.due_date.slice(0, 10), CurrencyCode: b.currency, Status: "DRAFT", LineAmountTypes: "Exclusive",
    LineItems: b.lines.map((l) => {
      // Without the company's own tax type for it, VAT that is no Dutch input VAT is part of the cost: a draft never claims it.
      const cost = l.claimed !== "yes" && !l.own_vat;
      return { Description: clean(billLine(b), 4000), Quantity: 1, UnitAmount: (l.net_cents + (cost ? l.vat_cents : 0)) / 100, ...(l.account ? { AccountCode: l.account } : {}), ...(l.own_vat ? { TaxType: l.vat_code } : {}), TaxAmount: cost ? 0 : l.vat_cents / 100 };
    }),
  };
}

/** Why a bill was not sent, or not yet, by its code. What Xero itself says about a bill stays in its own words. */
type Why = "taken" | "unseen" | "no_answer" | "refused" | "slow";

export interface XeroPushResult {
  organisation: string;
  status: "draft";
  pushed: { invoice_id: string; xero_invoice_id: string }[];
  already: number;
  /** `why`: the code of Purser's own reason (the words: src/ui/i18n.ts cs.conn.xero_why); absent when it is what Xero said. */
  failed: { invoice_id: string; reason: string; why?: Why }[];
  /** Bills not sent because Xero has one of the same number and supplier with another amount: a person decides which is right. */
  other_amount: { invoice_id: string; xero_invoice_id: string; in_purser: string; in_xero: string }[];
  /** Bills not sent because Purser still holds them (../connections.ts bills): named, so nobody takes the push for the whole. */
  held: string[];
  /** Invoices left for the next push (more than XERO_PUSH_MAX, or Xero asked to slow down). */
  remaining: number;
  /** Bills not sent because a line has no code yet (GET /v1/books/codes, `needs`). */
  needs_code: number;
}

type Row = { organisation: string; invoice_id: string; remote_id: string | null; pushed_at: string };
type XeroInvoice = { InvoiceID?: unknown; Type?: unknown; InvoiceNumber?: unknown; Status?: unknown; Contact?: { Name?: unknown }; Total?: unknown; CurrencyCode?: unknown };
/** A supplier's name as both sides may write it: case and spaces apart. */
const sameName = (a: string, b: string) => clean(a, 255).toLowerCase() === clean(b, 255).toLowerCase();
/** One page of what Xero answers: a full one may not be all there is. */
const LOOK_PAGE = 100;

const GONE = new Set<unknown>(["DELETED", "VOIDED"]);
const centsOf = (b: BookedBill) => b.lines.reduce((n, l) => n + l.net_cents + l.vat_cents, 0);
const money = (currency: unknown, amount: unknown) => `${String(currency ?? "?").slice(0, 3)} ${typeof amount === "number" ? amount.toFixed(2) : "?"}`;

/**
 * The bill Xero already holds for this invoice: the same number, of the same supplier, for the same amount in the same
 * currency. `id` null: there is none. `other`: one that stands there with another amount. "away": Xero did not say;
 * "unsure": it said too much to be sure. Then nothing is sent. The number is the supplier's own text: it goes as one
 * encoded parameter, never into Xero's filter language, and what comes back is compared here.
 */
async function billAtXero(call: (path: string, init?: RequestInit) => Promise<Response>, b: BookedBill): Promise<{ id: string | null; other?: XeroInvoice } | "away" | "unsure"> {
  const no = clean(b.invoice_no, 255), vendor = clean(b.vendor, 255) || "Unknown supplier";
  // InvoiceNumbers takes a list between commas: a number with a comma in it is searched by its longest plain part instead.
  const by = no.includes(",") ? `SearchTerm=${encodeURIComponent(no.split(/[^A-Za-z0-9]+/).sort((x, y) => y.length - x.length)[0] ?? "")}` : `InvoiceNumbers=${encodeURIComponent(no)}`;
  const res = await call(`/api.xro/2.0/Invoices?${by}&summaryOnly=true&page=1`).catch(() => null);
  const list = res?.ok ? ((await res.json().catch(() => null)) as { Invoices?: XeroInvoice[] } | null)?.Invoices : null;
  if (!Array.isArray(list)) return "away";
  const found = list.filter((x) => x.Type === "ACCPAY" && x.InvoiceNumber === no && typeof x.InvoiceID === "string" && GUID.test(x.InvoiceID) && typeof x.Contact?.Name === "string" && sameName(x.Contact.Name, vendor));
  if (!found.length && list.length >= LOOK_PAGE) return "unsure";
  const same = found.filter((x) => x.CurrencyCode === b.currency && typeof x.Total === "number" && Math.round(x.Total * 100) === centsOf(b));
  // One a person deleted in Xero did arrive: it is not sent again behind their back. One with another amount that they
  // deleted is their decision made: this one may go.
  const at = same.find((x) => !GONE.has(x.Status)) ?? same[0], other = found.find((x) => !GONE.has(x.Status));
  return at ? { id: at.InvoiceID as string } : { id: null, ...(other ? { other } : {}) };
}

/**
 * Sends the company's supplier invoices that its connected Xero organisation does not hold yet (issued between `from` and
 * `to` when given) as draft bills. Stops when Xero refuses the connection, asks to slow down or does not answer a look-up
 * (the rest wait for the next push).
 */
export async function pushBillsToXero(sql: Sql, env: ConnectEnv, a: { tenantId: string; by: string; from: string | null; to: string | null; now: Date }): Promise<XeroPushResult> {
  const tok = await accessToken(sql, a.tenantId, "xero", env, a.now);
  const org = tok.account;
  if (!org || !GUID.test(org)) throw new ConnectRefused(409, "the connected Xero organisation is not known; disconnect and connect Xero again");
  const db = new TenantDb(sql, a.tenantId), at = a.now.toISOString();
  const call = (path: string, init: RequestInit = {}) => env.fetch(`${API}${path}`, { method: "GET", ...init, signal: AbortSignal.timeout(20_000),
    headers: { authorization: `Bearer ${tok.access_token}`, "xero-tenant-id": org, accept: "application/json", ...(init.headers as Record<string, string> | undefined) } });
  // What is known of this organisation; and, by an empty name, bills sent before the organisation was kept: those are looked up first.
  const rows = await db.select<Row>("books_pushes", { provider: "xero", organisation: { in: [org, ""] } });
  const mine = new Map(rows.filter((r) => r.organisation === org).map((r) => [r.invoice_id, r])), before = new Set(rows.filter((r) => r.organisation === "").map((r) => r.invoice_id));
  const isDone = (id: string) => !!mine.get(id)?.remote_id;
  const { bills: all, needs, held } = await bookedBills(db, a.from, a.to);
  const todo = all.filter((b) => !isDone(b.id));
  const out: XeroPushResult = { organisation: org, status: "draft", pushed: [], already: all.length - todo.length, failed: [], other_amount: [], remaining: 0, needs_code: needs.filter((n) => !isDone(n.invoice_id)).length, held: held.filter((id) => !isDone(id)) };
  const key = (id: string) => ({ provider: "xero", organisation: org, invoice_id: id });
  const no = (id: string, why: Why) => out.failed.push({ invoice_id: id, reason: MESSAGES.en[`cs.conn.xero_why.${why}`], why });
  let i = 0;
  for (; i < todo.length && i < XERO_PUSH_MAX; i++) {
    const b = todo[i]!, row = mine.get(b.id);
    // The sending's own moment, kept before it goes: a retry after a lost answer carries the same key, one after a refusal a new one.
    let sent = row?.pushed_at ?? at;
    const lost = !!row && row.remote_id === null;
    const isIn = (remote_id: string) => db.apply([db.update("books_pushes", key(b.id), { remote_id })]);
    // Refused, so it did not arrive: only what this push itself started, never an earlier sending nobody knows the end of.
    const refused = async () => { if (!lost) await db.apply([db.update("books_pushes", { ...key(b.id), remote_id: null, pushed_at: sent }, { remote_id: "" })]); };
    let taken = lost;
    if (!row) {
      try { await db.apply([db.insert("books_pushes", { ...key(b.id), remote_id: null, pushed_at: at, pushed_by: a.by })]); taken = true; } catch (e) { if (!(e instanceof WriteConflict)) throw e; }
    } else if (!lost) {
      sent = at;
      taken = (await db.change(db.update("books_pushes", { ...key(b.id), remote_id: "", pushed_at: row.pushed_at }, { remote_id: null, pushed_at: at, pushed_by: a.by }))) === 1;
    }
    if (!taken) { no(b.id, "taken"); continue; }
    if (lost || (!row && before.has(b.id))) {
      const there = await billAtXero(call, b);
      if (typeof there === "string") {
        no(b.id, "unseen");
        if (there === "unsure") continue;
        i++; break;
      }
      if (there.id) { await isIn(there.id); out.already++; continue; }
      if (there.other) {
        out.other_amount.push({ invoice_id: b.id, xero_invoice_id: there.other.InvoiceID as string, in_purser: money(b.currency, centsOf(b) / 100), in_xero: money(there.other.CurrencyCode, there.other.Total) });
        continue;
      }
    }
    let res: Response;
    try {
      res = await call("/api.xro/2.0/Invoices?summarizeErrors=false", {
        method: "POST", headers: { "content-type": "application/json", "idempotency-key": await sha256Hex(`purser|${a.tenantId}|xero|${org}|${b.id}|${sent}`) },
        body: JSON.stringify({ Invoices: [xeroBill(b)] }),
      });
    } catch {
      no(b.id, "no_answer");
      continue;
    }
    if (res.status === 401 || res.status === 403) { await refused(); no(b.id, "refused"); i++; break; }
    if (res.status === 429) { await refused(); no(b.id, "slow"); i++; break; }
    const j = (await res.json().catch(() => ({}))) as { Invoices?: { InvoiceID?: unknown; StatusAttributeString?: unknown; ValidationErrors?: { Message?: unknown }[] }[]; Elements?: { ValidationErrors?: { Message?: unknown }[] }[]; Message?: unknown };
    const inv = j.Invoices?.[0];
    const id = typeof inv?.InvoiceID === "string" && GUID.test(inv.InvoiceID) && inv.StatusAttributeString !== "ERROR" ? inv.InvoiceID : null;
    if (res.ok && id) {
      await isIn(id);
      out.pushed.push({ invoice_id: b.id, xero_invoice_id: id });
      continue;
    }
    const errs = [...(inv?.ValidationErrors ?? []), ...(j.Elements?.[0]?.ValidationErrors ?? [])].map((v) => (typeof v.Message === "string" ? clean(v.Message) : "")).filter(Boolean);
    // Refused for what it says: it did not arrive. Any other answer leaves that open, and the next try looks first.
    if (errs.length) await refused();
    if (errs.length) out.failed.push({ invoice_id: b.id, reason: `Xero: ${errs.slice(0, 3).join("; ")}` });
    else no(b.id, "no_answer");
  }
  out.remaining = todo.length - i;
  logEvent("info", "xero.bills_pushed", { tenant: a.tenantId, pushed: out.pushed.length, failed: out.failed.length, held: out.held.length, remaining: out.remaining }, a.now);
  return out;
}
