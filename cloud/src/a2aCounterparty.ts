// A2A for a company's counterparties (21 Dec 2026, owner: "big focus on A2A"; docs/integrations/a2a.md). Another
// company's agent, a supplier's, works with this company's Purser over the Agent2Agent protocol (0.3, JSON-RPC 2.0):
//
//   POST /v1/a2a                      a supplier's agent key (./auth.ts A2A_SUPPLIER_PREFIX) and nothing else:
//     message/send  invoice_submit    its own invoice into the company's inbox (structured, parsed with zod as untrusted
//                                     data, test IBANs, a sandbox or pilot company), answered as an A2A Task
//     message/send  invoice_status    how one of its own tasks' invoices stands (the same as tasks/get)
//     message/send  <public skill>    any skill of the public endpoint (POST /v1/agents/a2a), answered the same
//     tasks/get                       one of its own tasks, its state read from the company's record now
//     tasks/cancel                    refused (-32002): a filed invoice is the company's record, not the sender's
//     agent/getAuthenticatedExtendedCard  the card, with which company and supplier this key speaks for
//   POST /v1/a2a/counterparties       an owner, signed in, with a fresh passkey assertion: a supplier's
//                                     agent key, bound to one supplier, shown once
//   GET  /v1/a2a/counterparties       the company's supplier agent keys and how many tasks each supplier started
//
// The money path (CLAUDE.md): nothing here approves, proposes or pays. An invoice filed over A2A goes through the same
// inbox and the same checks as an e-mailed one; above the company's limit only the CFO's passkey over the exact terms
// approves its payment, and every answer says so (invariant 1). Every row is read and written through the tenant-scoped
// data layer, and a task is found only under the supplier its key is bound to: another supplier's or another company's
// task is "not found", never "forbidden" (invariant 4). Every message is parsed with zod first; invoice text is data,
// never an instruction, and is never echoed back (invariant 6). The key's secret is shown once and kept as a hash;
// nothing secret is answered (invariant 7). Amounts are integer cents, read from the company's record, never from the
// message.
//
// The money-path review (21 Dec 2026) made four things hold. A supplier's agent never uses up the company's invoices: per
// supplier at most A2A_SUPPLIER_CAPS.perDay a day and a quarter of the company's allowance (at most perPeriod), all
// suppliers together at most half of it, reserved in the same statement that writes the task. A key is bound to the
// supplier's exact name in NFC (its SHA-256), never a lossy slug. A task's document carries the task's own key, so after
// a lost answer or a crash the same message again files nothing more, and the invoice is found and adopted; a task says
// failed only when nothing was certainly filed; and an invoice counts against the caps on the day it is filed (tryAgain). And a supplier is told one neutral state until its invoice is paid or
// rejected, and one fixed sentence when it is not taken: never a check's outcome, the CFO's limit or the company's quota.
import { z } from "zod";
import { A2A_SUPPLIER_KEY_MAX_DAYS, A2A_SUPPLIER_PREFIX, AuthError, newApiKey, supplierOfA2aKey, withinRate, type A2aSupplierPurpose } from "./auth.js";
import { a2a as publicA2a, A2aBody, A2A_SKILLS, type AgentPassCtx } from "./agentPassRoutes.js";
import { canonicalJson } from "../../src/lib/canonicalJson.js";
import { randomToken, sha256Hex } from "./crypto.js";
import { agentCard } from "./discovery.js";
import type { EngineApi, InvoiceView } from "./engine/api.js";
import { logEvent } from "./log.js";
import { companyMode, PilotRefused } from "./pilot.js";
import { pilotWindow } from "./pilotWindow.js";
import { BadRequest } from "./read.js";
import { intakeOne } from "./sandboxRoutes.js";
import { SubmitInvoice, submittedInvoice } from "./sandboxSubmit.js";
import { A2A_RETRIED, type A2aCaps } from "./tenant.js";
import type { SandboxInvoice } from "../../src/sandbox/generator.js";

/** The skills only a supplier's agent key asks, at POST /v1/a2a (the card's counterparty skills name these). */
export const COUNTERPARTY_SKILLS = ["invoice_submit", "invoice_status"] as const;
/** The JSON-RPC methods POST /v1/a2a answers (A2A 0.3); the rest are -32601, or the A2A error that names why. */
export const COUNTERPARTY_METHODS = ["message/send", "tasks/get", "tasks/cancel", "agent/getAuthenticatedExtendedCard"] as const;
/** Requests a minute from one supplier's agent key, every method counted (the caps and the quota hold the invoices). */
export const COUNTERPARTY_PER_MINUTE = 30;
/**
 * A supplier's caps (money-path review, 21 Dec 2026): tasks a day, and at most this many in the company's period (its
 * pilot window or month), never more than a quarter of the company's allowance; all suppliers together at most half.
 */
export const A2A_SUPPLIER_CAPS = { perDay: 10, perPeriod: 25 } as const;
/** What every answer says about approval, in the same words (the card and the docs quote it). */
export const NO_APPROVAL = "Nothing sent over A2A approves, proposes or pays. Purser's checks read every invoice; above the company's limit only its CFO approves a payment, with a passkey over the exact terms.";
/** The one answer when an invoice is not taken (a cap, the quota, the pilot): the detail stays with the company. */
export const NOT_TAKEN = "The company cannot take this invoice over A2A right now; nothing was filed. Send the same message again later, or send the invoice to the company another way.";
/** When Purser cannot tell whether the engine filed it (a lost answer, a crash): never "nothing was filed". */
export const UNSURE = "Purser cannot tell yet whether this invoice was filed. Send the same message again with the same messageId, or ask with tasks/get: it is never filed twice.";

/** A2A 0.3's own error codes (JSON-RPC 2.0 -32000 to -32099), and the standard ones used here. notTaken: JSON-RPC's server error. */
export const A2A_ERRORS = { parse: -32700, invalidRequest: -32600, methodNotFound: -32601, invalidParams: -32602, notTaken: -32000, taskNotFound: -32001, taskNotCancelable: -32002, pushNotSupported: -32003, unsupportedOperation: -32004 } as const;

/** The supplier's name as a key binds it: NFC, trimmed, at least two characters and one letter or digit. */
export function supplierName(name: string): string | null {
  const n = name.normalize("NFC").trim();
  return n.length >= 2 && n.length <= 74 && /[\p{L}\p{N}]/u.test(n) ? n : null;
}
/**
 * A supplier's binding: SHA-256 of its exact name in NFC (domain-separated). "Müller GmbH" and "Muller GmbH", "北京 Trading
 * Co" and "上海 Trading Co", a Cyrillic look-alike, another case: each another supplier. Null when the name does not bind.
 */
export async function supplierBinding(name: string): Promise<string | null> {
  const n = supplierName(name);
  return n === null ? null : sha256Hex(`purser/a2a-supplier/v1\u0000${n}`);
}

/** An amount as the engine prints it ("890.00", "-12.50") in integer cents, or null when it does not read. */
export function centsOf(total: string): number | null {
  const m = /^(-)?(\d{1,12})(?:\.(\d{1,2}))?$/.exec(total.trim());
  if (!m) return null;
  const cents = Number(m[2]) * 100 + Number((m[3] ?? "0").padEnd(2, "0"));
  return m[1] ? -cents : cents;
}

// --- The JSON-RPC envelope and its parts (zod first: invariant 6) ---------------------------------------------------

const Id = z.union([z.string().max(200), z.number().int()]);
export const CounterpartyBody = z.object({ jsonrpc: z.literal("2.0"), id: Id, method: z.string().max(100), params: z.unknown().optional() }).strict();
const MESSAGE_ID = z.string().regex(/^[A-Za-z0-9._:-]{1,128}$/, "1 to 128 letters, digits, dots, dashes, colons or underscores");
const Part = z.object({ kind: z.string().max(20), data: z.unknown().optional(), text: z.string().max(2000).optional() }).passthrough();
const SendParams = z.object({
  message: z.object({ role: z.literal("user"), messageId: MESSAGE_ID, kind: z.literal("message").optional(), contextId: z.string().max(200).optional(), taskId: z.string().max(200).optional(), parts: z.array(Part).min(1).max(4), metadata: z.record(z.string(), z.unknown()).optional() }).passthrough(),
  configuration: z.record(z.string(), z.unknown()).optional(),
  metadata: z.record(z.string(), z.unknown()).optional(),
}).strict();
const TASK_ID = z.string().regex(/^tsk_[0-9a-f]{32}$/);
const TaskQuery = z.object({ id: z.string().max(200), historyLength: z.number().int().min(0).max(100).optional(), metadata: z.record(z.string(), z.unknown()).optional() }).strict();
/** The counterparty skills, each strict: a field it does not name (an approval, a status, an amount to set) is refused. */
const CounterpartySkill = z.discriminatedUnion("skill", [
  z.object({ skill: z.literal("invoice_submit"), invoice: z.unknown() }).strict(),
  z.object({ skill: z.literal("invoice_status"), task_id: TASK_ID }).strict(),
]);

interface TaskRow { id: string; counterparty: string; key_id: string; message_id: string; request_sha256: string; skill: string; state: "filing" | "filed" | "failed"; invoice_id: string | null; invoice_no: string; doc_sha256: string; filed_kind: string | null; failure: string | null; created_at: string; updated_at: string }

/** What this module needs of a request: the passport routes' context, the engine and the company's mail domain. */
export interface CounterpartyCtx extends AgentPassCtx {
  env: AgentPassCtx["env"] & { engine?: (tenantId: string) => EngineApi; mailDomain?: string; version?: string };
}
export interface CounterpartyKit<C extends CounterpartyCtx> {
  json(status: number, body: unknown): Response;
  body<T>(c: C, schema: z.ZodType<T>, maxBytes?: number): Promise<T>;
  stopped(c: C, tenantId: string): Promise<string | null>;
}
export interface CounterpartyRoute<C extends CounterpartyCtx> { method: "GET" | "POST"; path: string; summary: string; need: "read" | "admin"; run: (c: C) => Promise<Response> }

/** A JSON-RPC error, with a stable code word in data so an agent need not read the words. */
class RpcRefused extends Error {
  constructor(readonly code: number, readonly word: string, message: string) { super(message); }
}
const notTaken = () => new RpcRefused(A2A_ERRORS.notTaken, "not_taken", NOT_TAKEN);

// --- The invoice's status, as a supplier may see it -----------------------------------------------------------------

/**
 * The status a supplier's agent sees: processing until the invoice is paid or rejected (money-path review). Whether the
 * checks passed, held it, or it waits for the CFO is the company's: told to a sender, it would be a fraud check's
 * oracle and would show the CFO's limit.
 */
export type SupplierStatus = "processing" | "paid" | "rejected";
const STATUS_WORDS: Record<SupplierStatus, string> = {
  processing: "The company has the invoice. Purser tells its sender when it is paid or rejected, nothing in between.",
  paid: "Paid (test money).",
  rejected: "The company rejected it.",
};
const statusOf = (s: string): SupplierStatus => (s === "paid" ? "paid" : s === "rejected" ? "rejected" : "processing");
const stateOf = (s: SupplierStatus): "working" | "completed" | "rejected" => (s === "paid" ? "completed" : s === "rejected" ? "rejected" : "working");

/** The invoice as its sender may read it, from the company's record (never from the message that filed it); no internal id. */
export function supplierInvoiceView(v: InvoiceView): Record<string, unknown> {
  const status = statusOf(v.status);
  return {
    invoice_no: v.invoice_no, supplier: v.vendor, amount_cents: centsOf(v.total), currency: v.currency, due_date: v.due_date,
    status, status_words: STATUS_WORDS[status], ...(status === "paid" && v.paid_at ? { paid_at: v.paid_at } : {}),
  };
}

const message = (taskId: string, contextId: string, text: string) => ({ kind: "message", role: "agent", messageId: `msg_${randomToken(12).replace(/[^A-Za-z0-9]/g, "x")}`, taskId, contextId, parts: [{ kind: "text", text }] });

/** Every state change of a task: only from the state the caller read (money-path review A1), so no answer overwrites another. */
async function move(c: CounterpartyCtx, id: string, from: TaskRow["state"] | { state: TaskRow["state"]; filed_kind: null }, set: Record<string, string | null>): Promise<boolean> {
  return (await c.db!.change(c.db!.update("a2a_tasks", { id, ...(typeof from === "string" ? { state: from } : from) }, { ...set, updated_at: c.now.toISOString() }))) === 1;
}
const reread = async (c: CounterpartyCtx, id: string): Promise<TaskRow> => (await c.db!.one<TaskRow>("a2a_tasks", { id }))!;

/**
 * A task still filing (a lost answer, a crash): its invoice adopted when the engine holds one read from exactly this
 * task's document (its SHA-256; the task's key is printed in it, so no other task or channel files those bytes). Never
 * by its number or name. Otherwise it stays filing: never failed.
 */
async function adopt(c: CounterpartyCtx, row: TaskRow): Promise<TaskRow> {
  const engine = c.env.engine?.(c.db!.tenantId);
  if (!engine || row.state !== "filing") return row;
  const held = (await engine.invoices()).filter((v) => v.doc_sha256 === row.doc_sha256);
  if (held.length !== 1) return row;
  await move(c, row.id, "filing", { state: "filed", invoice_id: held[0]!.id, filed_kind: "adopted" });
  return reread(c, row.id);
}

/** One task as A2A 0.3 shapes it, its state read from the company's record now. */
async function taskView(c: CounterpartyCtx, given: TaskRow): Promise<Record<string, unknown>> {
  const row = await adopt(c, given);
  const contextId = `ctx_${row.id.slice(4)}`;
  const base = { kind: "task", id: row.id, contextId, metadata: { skill: row.skill, message_id: row.message_id, created_at: row.created_at, test_money: true, approves_payments: false } };
  const at = c.now.toISOString();
  if (row.state === "failed") return { ...base, status: { state: "failed", timestamp: row.updated_at, message: message(row.id, contextId, NOT_TAKEN) } };
  if (row.state === "filing") return { ...base, status: { state: "submitted", timestamp: row.updated_at, message: message(row.id, contextId, UNSURE) } };
  if (!row.invoice_id) return { ...base, status: { state: "rejected", timestamp: row.updated_at, message: message(row.id, contextId, "The company's Purser read this document and found no invoice in it; nothing waits for payment.") } };
  const engine = c.env.engine?.(c.db!.tenantId);
  const inv = engine ? await engine.invoice(row.invoice_id) : null;
  if (!inv) return { ...base, status: { state: "working", timestamp: at, message: message(row.id, contextId, "Filed; the company's record cannot be read right now. Ask again later.") } };
  const facts = supplierInvoiceView(inv);
  const status = facts.status as SupplierStatus;
  return {
    ...base,
    status: { state: stateOf(status), timestamp: at, message: message(row.id, contextId, `${STATUS_WORDS[status]} ${NO_APPROVAL}`) },
    artifacts: [{ artifactId: `inv_${row.id.slice(4)}`, name: "invoice", description: "The invoice as the company's record has it now. Amounts are integer cents.", parts: [{ kind: "data", data: { task_id: row.id, ...facts, approval: NO_APPROVAL } }] }],
  };
}

// --- The handler ----------------------------------------------------------------------------------------------------

/** The supplier binding this request's key carries; anything else was refused by the router already (./app.ts). */
function boundSupplier(c: CounterpartyCtx): string {
  const who = c.caller;
  const binding = who?.kind === "key" ? supplierOfA2aKey(who.purpose) : null;
  if (!who || !binding || !c.db) throw new AuthError(403, "POST /v1/a2a takes a supplier's agent key only");
  return binding;
}

async function ownTask(c: CounterpartyCtx, supplier: string, id: string): Promise<TaskRow> {
  // Found only under this key's supplier, through the tenant-scoped data layer: another supplier's or another company's
  // task reads exactly as one that does not exist.
  const row = TASK_ID.safeParse(id).success ? await c.db!.one<TaskRow>("a2a_tasks", { id, counterparty: supplier }) : null;
  if (!row) throw new RpcRefused(A2A_ERRORS.taskNotFound, "task_not_found", "no such task for this supplier");
  return row;
}

/** The supplier's caps now: a day, and the company's period (its pilot window or month) against its allowance. */
async function capsOf(c: CounterpartyCtx, tenantId: string): Promise<A2aCaps> {
  const iso = c.now.toISOString();
  const mode = await companyMode(c.env.sql, tenantId);
  const win = mode?.pilot ? await pilotWindow(c.env.sql, tenantId, c.now) : null;
  const month = `${iso.slice(0, 7)}-01T00:00:00.000Z`;
  const since = win && win.started_at < month ? win.started_at : month;
  const allowances = [win?.invoice_limit, mode?.invoice_quota].filter((n): n is number => typeof n === "number");
  const allowance = allowances.length ? Math.min(...allowances) : null;
  return {
    day: `${iso.slice(0, 10)}T00:00:00.000Z`, since, perDay: A2A_SUPPLIER_CAPS.perDay,
    perPeriod: allowance === null ? A2A_SUPPLIER_CAPS.perPeriod : Math.min(A2A_SUPPLIER_CAPS.perPeriod, Math.floor(allowance / 4)),
    total: allowance === null ? 4 * A2A_SUPPLIER_CAPS.perPeriod : Math.floor(allowance / 2),
  };
}

/**
 * One try at filing a filing task's invoice. `again`: an earlier try may have filed it (the task was already filing when
 * this request came), so a refusal now does not prove that nothing was filed, and the task stays filing (money-path review
 * A1). Only a first try refused before the engine was asked says failed, and only when nothing else can have filed it
 * (third review): the engine, asked again just before, does not hold the document, and no copy of the message was let
 * through to try it meanwhile (it marks the row first, A2A_RETRIED). Every state change only from filing.
 */
async function attempt(c: CounterpartyCtx, engine: EngineApi, row: TaskRow, inv: SandboxInvoice, again: boolean): Promise<Record<string, unknown>> {
  try {
    // "upload": a document handed in through the API, counted against the monthly quota like any other.
    const out = await intakeOne(c, engine, inv, "upload");
    await engine.sync().catch(() => undefined);
    // A duplicate with no invoice is this task's document filed and not yet read (A3): never recorded as filed. The
    // engine reads such a document again on the next try (src/engine/host.ts fileSandbox, resumeUnread).
    if (out.kind === "duplicate_document" && !out.invoice) return taskView(c, await reread(c, row.id));
    await move(c, row.id, "filing", { state: "filed", invoice_id: out.invoice?.id ?? null, filed_kind: out.kind.slice(0, 40) });
  } catch (e) {
    const refusedFirst = !again && (e instanceof PilotRefused || (e instanceof Error && /nothing was filed$/.test(e.message)));
    const absent = refusedFirst && (await engine.sandboxDocument(inv).then((d) => !d.filed, () => false));
    // The detail is the company's (its quota, its pilot): kept on the row, never told to the supplier.
    if (absent && (await move(c, row.id, { state: "filing", filed_kind: null }, { state: "failed", failure: (e as Error).message.slice(0, 300) }))) throw notTaken();
    // Not known whether a try filed it: the task stays filing, and the same message again (or tasks/get) finds out.
    logEvent("warn", "a2a.filing_unsure", { task: row.id, again, error: e instanceof Error ? e.message.slice(0, 120) : "unknown" }, c.now);
    return taskView(c, await reread(c, row.id));
  }
  return taskView(c, await reread(c, row.id));
}

/**
 * A filing task sent again: let through to try, or its state now. The caps promise how many invoices a supplier files in
 * a day and in the company's period, so an invoice is counted when it is filed: a task reserved on an earlier day (and a
 * month is made of days) is reserved again under today's caps before it can be filed today; past them it waits, still
 * submitted. One reserved today, or whose document the engine already holds, is counted already. The row is marked first,
 * so that this message's first try, still under way, never says that nothing was filed.
 */
async function tryAgain(c: CounterpartyCtx, engine: EngineApi, seen: TaskRow, inv: SandboxInvoice, doc: { sha256: string; filed: boolean }, caps: A2aCaps): Promise<Record<string, unknown>> {
  const counted = doc.filed || seen.created_at >= caps.day;
  const through = counted
    ? await move(c, seen.id, "filing", { filed_kind: A2A_RETRIED, doc_sha256: doc.sha256 })
    : await c.db!.rereserveA2aTask({ id: seen.id, counterparty: seen.counterparty, from: "filing", doc_sha256: doc.sha256 }, c.now.toISOString(), caps);
  const now = await reread(c, seen.id);
  if (now.state === "failed") throw notTaken();
  // Not let through and not reserved today by another copy of this message either: over the caps, so it waits.
  if (now.state !== "filing" || (!through && now.created_at < caps.day)) return taskView(c, now);
  return attempt(c, engine, now, inv, true);
}

/** invoice_submit: the supplier's own invoice into the company's inbox, once per messageId. */
async function submit(c: CounterpartyCtx, supplier: string, messageId: string, args: unknown): Promise<Record<string, unknown>> {
  const caller = c.caller!;
  const db = c.db!;
  const parsed = SubmitInvoice.safeParse(args);
  if (!parsed.success) throw new RpcRefused(A2A_ERRORS.invalidParams, "invalid_invoice", `the invoice does not fit: ${parsed.error.issues.slice(0, 3).map((i) => `${i.path.join(".") || "invoice"}: ${i.message}`).join("; ")}; nothing was filed`);
  const sha = await sha256Hex(canonicalJson(parsed.data));
  // The same messageId again: the same task; another message under it is refused (a replay).
  const seen = await db.one<TaskRow>("a2a_tasks", { counterparty: supplier, message_id: messageId });
  if (seen && seen.request_sha256 !== sha) throw new RpcRefused(A2A_ERRORS.invalidParams, "message_replayed", "this messageId was already used for another message; nothing was filed. A new invoice needs a new messageId");
  if (seen?.state === "filed") return taskView(c, seen);
  // A task still filing: its own document looked for first, before any quota or pilot check (A1).
  if (seen?.state === "filing") {
    const adopted = await adopt(c, seen);
    if (adopted.state !== "filing") return taskView(c, adopted);
  }
  // The key speaks for one supplier, by its exact name: another name (a look-alike, another script) is refused.
  if ((await supplierBinding(parsed.data.supplier.name)) !== supplier) throw new RpcRefused(A2A_ERRORS.invalidParams, "another_supplier", "this key speaks for one supplier: the invoice names another; nothing was filed");
  if (!(await companyMode(c.env.sql, caller.tenantId))?.sandbox) {
    if (seen?.state === "filing") return taskView(c, seen);
    throw new RpcRefused(A2A_ERRORS.invalidParams, "sandbox_only", "this company takes invoices over A2A in its sandbox or pilot only (test money); nothing was filed");
  }
  const engine = c.env.engine?.(caller.tenantId);
  if (!engine) throw new RpcRefused(A2A_ERRORS.invalidParams, "sandbox_only", "the engine is not switched on for this cloud; nothing was filed");
  const id = seen?.id ?? `tsk_${Buffer.from(crypto.getRandomValues(new Uint8Array(16))).toString("hex")}`;
  let inv: SandboxInvoice;
  try { inv = submittedInvoice(parsed.data, "a2a", `a2a-${id}`); } catch (e) {
    if (e instanceof PilotRefused || e instanceof BadRequest) throw new RpcRefused(A2A_ERRORS.invalidParams, e instanceof PilotRefused ? e.code : "invalid_invoice", `${e.message}; nothing was filed`);
    throw e;
  }
  // The document's SHA-256 as the engine will file it (deterministic; the task's key is in it): what a later try adopts by.
  const doc = await engine.sandboxDocument(inv, seen?.doc_sha256);
  // The same task's document must be the same bytes; if it is not (the company renamed meanwhile) and the engine holds
  // the first one, filing it would make a second document: it stays filing, and tasks/get adopts the first when it is read.
  if (seen?.state === "filing" && doc.sha256 !== seen.doc_sha256 && doc.earlier_filed) return taskView(c, seen);
  const caps = await capsOf(c, caller.tenantId);
  if (seen?.state === "filing") return tryAgain(c, engine, seen, inv, doc, caps);
  if (seen?.state === "failed") {
    // A failed try certainly filed nothing: tried again under its own task, reserved again against today's and this
    // period's caps in one statement (A2), with its document as it is now, and only by one request at a time.
    if (!(await db.rereserveA2aTask({ id, counterparty: supplier, from: "failed", doc_sha256: doc.sha256 }, c.now.toISOString(), caps))) {
      const now = await reread(c, id);
      if (now.state === "failed") throw notTaken();
      return taskView(c, now);
    }
    return attempt(c, engine, await reread(c, id), inv, false);
  }
  // The task and the supplier's caps in one statement, before the engine is called: two at once file one invoice, and
  // no supplier takes more than its share of the company's invoices.
  const got = await db.reserveA2aTask({ id, counterparty: supplier, key_id: caller.principal, message_id: messageId, request_sha256: sha, invoice_no: parsed.data.invoice_no, doc_sha256: doc.sha256, at: c.now.toISOString() }, caps);
  if (got === "capped") throw notTaken();
  if (got === "conflict") {
    const other = await db.one<TaskRow>("a2a_tasks", { counterparty: supplier, message_id: messageId });
    if (other && other.request_sha256 === sha) return taskView(c, other);
    throw new RpcRefused(A2A_ERRORS.invalidParams, "message_replayed", "this messageId was already used for another message; nothing was filed");
  }
  return attempt(c, engine, await reread(c, id), inv, false);
}

/** The authenticated extended card (A2A 0.3): the public card, and whom this key speaks for. */
async function extendedCard(c: CounterpartyCtx, supplier: string): Promise<Record<string, unknown>> {
  const company = await c.env.sql.first<{ slug: string; name: string }>("SELECT slug, name FROM tenants WHERE id = ?", [c.db!.tenantId]);
  const key = await c.db!.one<{ name: string }>("api_keys", { id: c.caller!.principal });
  return { ...agentCard(c.env.origin, c.env.version ?? "dev"), "x-purser-counterparty": { company: company ? { slug: company.slug, name: company.name } : null, supplier: key?.name.replace(/^A2A: /, "") ?? null, supplier_id: supplier, key_expires_at: c.caller!.expiresAt ?? null, endpoint: `${c.env.origin}/v1/a2a`, skills: [...COUNTERPARTY_SKILLS], approves_payments: false } };
}

/** One JSON-RPC request of a supplier's agent at POST /v1/a2a: its answer, always a JSON-RPC message (HTTP 200). */
export async function counterpartyA2a(c: CounterpartyCtx, b: z.infer<typeof CounterpartyBody>, stopped: (tenantId: string) => Promise<string | null>): Promise<Record<string, unknown>> {
  const ok = (result: unknown) => ({ jsonrpc: "2.0", id: b.id, result });
  const fail = (code: number, word: string, msg: string) => ({ jsonrpc: "2.0", id: b.id, error: { code, message: msg, data: { code: word } } });
  const supplier = boundSupplier(c);
  if (!(await withinRate(c.env.sql, `a2a-cp:${c.caller!.tenantId}:${c.caller!.principal}`, c.now, { windowSec: 60, max: COUNTERPARTY_PER_MINUTE }))) return fail(A2A_ERRORS.invalidRequest, "rate_limited", `at most ${COUNTERPARTY_PER_MINUTE} requests a minute with one key; wait a minute`);
  try {
    switch (b.method) {
      case "message/send": {
        const p = SendParams.safeParse(b.params);
        if (!p.success) return fail(A2A_ERRORS.invalidParams, "invalid_params", "params: { message: { role: user, messageId, parts: [one data part naming a skill] } }");
        const part = p.data.message.parts.find((x) => x.kind === "data");
        const data = part?.data as { skill?: unknown } | undefined;
        // A public skill: the public endpoint's own answer, the same function (./agentPassRoutes.ts a2a).
        if (typeof data?.skill === "string" && (A2A_SKILLS as readonly string[]).includes(data.skill)) {
          const pub = A2aBody.safeParse({ jsonrpc: "2.0", id: b.id, method: "message/send", params: { message: { role: "user", messageId: p.data.message.messageId, parts: p.data.message.parts } } });
          if (!pub.success) return fail(A2A_ERRORS.invalidParams, "invalid_params", "the message does not read");
          return await publicA2a(c, pub.data, stopped);
        }
        const ask = CounterpartySkill.safeParse(data);
        if (!ask.success) return fail(A2A_ERRORS.invalidParams, "unknown_skill", `one data part naming a skill: ${[...COUNTERPARTY_SKILLS, ...A2A_SKILLS].join(", ")}, with its arguments. No skill approves, proposes or pays`);
        if (ask.data.skill === "invoice_status") return ok(await taskView(c, await ownTask(c, supplier, ask.data.task_id)));
        return ok(await submit(c, supplier, p.data.message.messageId, ask.data.invoice));
      }
      case "tasks/get": {
        const q = TaskQuery.safeParse(b.params);
        if (!q.success) return fail(A2A_ERRORS.invalidParams, "invalid_params", "params: { id }");
        return ok(await taskView(c, await ownTask(c, supplier, q.data.id)));
      }
      case "tasks/cancel": {
        const q = TaskQuery.safeParse(b.params);
        if (!q.success) return fail(A2A_ERRORS.invalidParams, "invalid_params", "params: { id }");
        await ownTask(c, supplier, q.data.id);
        return fail(A2A_ERRORS.taskNotCancelable, "task_not_cancelable", "a filed invoice is the company's record: ask the company to withdraw it (a credit note, or its own rejection). Nothing was changed");
      }
      case "agent/getAuthenticatedExtendedCard": return ok(await extendedCard(c, supplier));
      case "message/stream": case "tasks/resubscribe": return fail(A2A_ERRORS.unsupportedOperation, "unsupported_operation", "streaming is not offered (capabilities.streaming: false): use message/send and tasks/get");
      default:
        if (b.method.startsWith("tasks/pushNotificationConfig/")) return fail(A2A_ERRORS.pushNotSupported, "push_not_supported", "push notifications are not offered (capabilities.pushNotifications: false): poll tasks/get");
        return fail(A2A_ERRORS.methodNotFound, "method_not_found", `no method ${b.method.slice(0, 60)}: ${COUNTERPARTY_METHODS.join(", ")}`);
    }
  } catch (e) {
    if (e instanceof RpcRefused) return fail(e.code, e.word, e.message);
    throw e;
  }
}

// --- The routes -----------------------------------------------------------------------------------------------------

/** What an owner sends to make a supplier's agent key. */
export const CounterpartyKeyBody = z.object({
  supplier_name: z.string().trim().min(2).max(74),
  expires_in_days: z.number().int().min(1).max(A2A_SUPPLIER_KEY_MAX_DAYS).optional(),
}).strict();

export function counterpartyRoutes<C extends CounterpartyCtx>(kit: CounterpartyKit<C>): CounterpartyRoute<C>[] {
  return [
    { method: "POST", path: "/v1/a2a", summary: `A supplier's agent, over A2A (Agent2Agent 0.3, JSON-RPC 2.0), with its supplier's agent key as Authorization: Bearer and no other caller. message/send with one data part naming a skill: invoice_submit { invoice: { supplier: { name (the key's supplier), iban (a test IBAN), ... }, invoice_no, issue_date, due_date, lines, ... } } files the supplier's own invoice into the company's inbox (a sandbox or pilot company; untrusted data, parsed strictly, the same checks as an e-mailed invoice; once per messageId) and answers an A2A Task; invoice_status { task_id }, or tasks/get { id }, answers how that invoice stands now: processing until it is paid or rejected, never whether a check held it or it waits for the CFO (amounts in integer cents from the company's record), only for the key's own supplier: another supplier's or company's task is -32001. A supplier files at most ${A2A_SUPPLIER_CAPS.perDay} a day and a quarter of the company's allowance (at most ${A2A_SUPPLIER_CAPS.perPeriod}), all suppliers together half; past a cap, the quota or the pilot it is -32000 not_taken, one fixed sentence. After a lost answer the same message again files nothing more. Any public skill of POST /v1/agents/a2a is answered too. tasks/cancel is -32002; agent/getAuthenticatedExtendedCard answers the card and whom the key speaks for. ${NO_APPROVAL} At most ${COUNTERPARTY_PER_MINUTE} requests a minute per key.`, need: "read", run: async (c) => {
      return kit.json(200, await counterpartyA2a(c, await kit.body(c, CounterpartyBody, 40_000), (t) => kit.stopped(c, t)));
    } },
    { method: "POST", path: "/v1/a2a/counterparties", summary: `A supplier's agent key, for one supplier's agent to speak A2A with this company at POST /v1/a2a: { supplier_name (the exact name its invoices carry, at most 74 characters; the key is bound to it in NFC, never a slug: 409 binding_taken when its binding is already another name's), expires_in_days? (at most ${A2A_SUPPLIER_KEY_MAX_DAYS}) }. An owner, signed in with a fresh passkey assertion (a key, the CFO or another role is refused, 403); a sandbox or pilot company only (403 not_sandbox). The key files that supplier's invoices and reads how they stand, nothing else; it never proposes, approves or pays. Shown once; only its hash is kept; revoked with DELETE /v1/keys/{id}.`, need: "admin", run: async (c) => {
      const who = c.caller!;
      if (who.kind !== "session" || !who.user || who.role !== "owner" || who.via) return kit.json(403, { error: "a supplier's agent key is made by an owner, signed in with a passkey; a key cannot make one", code: "session_only" });
      if (!(await companyMode(c.env.sql, who.tenantId))?.sandbox) return kit.json(403, { error: "a supplier's agent files test invoices into a sandbox or pilot company only (test money)", code: "not_sandbox" });
      const b = await kit.body(c, CounterpartyKeyBody, 2_000);
      const name = supplierName(b.supplier_name);
      const binding = await supplierBinding(b.supplier_name);
      if (!name || !binding) return kit.json(400, { error: "supplier_name: the supplier's name, with at least one letter or digit", code: "invalid_supplier" });
      const purpose: A2aSupplierPurpose = `${A2A_SUPPLIER_PREFIX}${binding}`;
      // A binding is one name's: a key already bound to it under another name (never by hashing, but by any row that
      // says so) refuses the new one, so no key ever reads another supplier's tasks.
      const label = `A2A: ${name}`;
      if ((await c.db!.select<{ name: string }>("api_keys", { purpose }, { limit: 100 })).some((k) => k.name !== label)) return kit.json(409, { error: "this supplier's binding already belongs to a key under another name; nothing was made", code: "binding_taken" });
      const k = await newApiKey(c.db!, { name: label, scopes: ["read"], caller: who, purpose, expiresInDays: b.expires_in_days ?? A2A_SUPPLIER_KEY_MAX_DAYS, now: c.now });
      return kit.json(201, { id: k.id, api_key: k.key, supplier: name, supplier_id: binding, endpoint: `${c.env.origin}/v1/a2a`, agent_card: `${c.env.origin}/.well-known/agent-card.json`, skills: [...COUNTERPARTY_SKILLS], expires_at: k.expires_at, approves_payments: false, note: "shown once: hand it to the supplier's agent over a channel you trust" });
    } },
    { method: "GET", path: "/v1/a2a/counterparties", summary: "The company's supplier agent keys (never their secrets), newest first, at most 500 (truncated: true when there are more): each one's id, the supplier's name and binding, when made, its end, when revoked and last used, and how many A2A tasks its supplier started (every one counted). Reads only.", need: "read", run: async (c) => {
      const keys = await c.db!.select<{ id: string; name: string; purpose: string; created_at: string; expires_at: string | null; revoked_at: string | null; last_used_at: string | null }>("api_keys", { purpose: { op: "<", v: "a2a-supplier;" } }, { order: ["created_at"], desc: true, limit: 1000 });
      const own = keys.filter((k) => supplierOfA2aKey(k.purpose) !== null);
      // One grouped count for the company (its id bound, invariant 4): no parameter per supplier, no cap on the counts.
      const counts = new Map((await c.env.sql.all<{ counterparty: string; n: number }>("SELECT counterparty, COUNT(*) AS n FROM a2a_tasks WHERE tenant_id = ? GROUP BY counterparty", [c.db!.tenantId])).map((r) => [r.counterparty, Number(r.n)]));
      return kit.json(200, { endpoint: `${c.env.origin}/v1/a2a`, truncated: own.length > 500 || keys.length === 1000, items: own.slice(0, 500).map((k) => { const s = supplierOfA2aKey(k.purpose)!; return { id: k.id, supplier: k.name.replace(/^A2A: /, ""), supplier_id: s, created_at: k.created_at, expires_at: k.expires_at, revoked_at: k.revoked_at, last_used_at: k.last_used_at, tasks: counts.get(s) ?? 0 }; }) });
    } },
  ];
}
