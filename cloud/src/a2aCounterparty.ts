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
//   POST /v1/a2a/counterparties       an owner or the CFO, signed in, with a fresh passkey assertion: a supplier's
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
import { z } from "zod";
import { A2A_SUPPLIER_KEY_MAX_DAYS, A2A_SUPPLIER_PREFIX, AuthError, newApiKey, SUPPLIER_REF, supplierOfA2aKey, withinRate, type A2aSupplierPurpose } from "./auth.js";
import { a2a as publicA2a, A2aBody, A2A_SKILLS, type AgentPassCtx } from "./agentPassRoutes.js";
import { canonicalJson } from "../../src/lib/canonicalJson.js";
import { randomToken, sha256Hex } from "./crypto.js";
import { agentCard } from "./discovery.js";
import type { EngineApi, InvoiceView } from "./engine/api.js";
import { companyMode, PilotRefused } from "./pilot.js";
import { BadRequest } from "./read.js";
import { intakeOne } from "./sandboxRoutes.js";
import { SubmitInvoice, submittedInvoice } from "./sandboxSubmit.js";
import { WriteConflict } from "./tenant.js";

/** The skills only a supplier's agent key asks, at POST /v1/a2a (the card's counterparty skills name these). */
export const COUNTERPARTY_SKILLS = ["invoice_submit", "invoice_status"] as const;
/** The JSON-RPC methods POST /v1/a2a answers (A2A 0.3); the rest are -32601, or the A2A error that names why. */
export const COUNTERPARTY_METHODS = ["message/send", "tasks/get", "tasks/cancel", "agent/getAuthenticatedExtendedCard"] as const;
/** Requests a minute from one supplier's agent key, every method counted (the monthly quota holds the invoices). */
export const COUNTERPARTY_PER_MINUTE = 30;
/** What every answer says about approval, in the same words (the card and the docs quote it). */
export const NO_APPROVAL = "Nothing sent over A2A approves, proposes or pays. Purser's checks read every invoice; above the company's limit only its CFO approves a payment, with a passkey over the exact terms.";

/** A2A 0.3's own error codes (JSON-RPC 2.0 -32000 to -32099), and the standard ones used here. */
export const A2A_ERRORS = { parse: -32700, invalidRequest: -32600, methodNotFound: -32601, invalidParams: -32602, taskNotFound: -32001, taskNotCancelable: -32002, pushNotSupported: -32003, unsupportedOperation: -32004 } as const;

/**
 * A supplier's ref from its name: NFKD, the Latin letters and digits kept, every other run of characters one dash, at
 * most 64. A look-alike name (another script's letter for a Latin one) makes another ref, so it is refused. Null when
 * fewer than two characters are left.
 */
export function supplierRef(name: string): string | null {
  const r = name.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 64).replace(/-+$/, "");
  return r.length >= 2 && SUPPLIER_REF.test(r) ? r : null;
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

interface TaskRow { id: string; counterparty: string; key_id: string; message_id: string; request_sha256: string; skill: string; state: "filing" | "filed" | "failed"; invoice_id: string | null; filed_kind: string | null; failure: string | null; created_at: string; updated_at: string }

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

// --- The invoice's status, as a supplier may see it -----------------------------------------------------------------

/** The status a supplier's agent sees: never why an invoice is held (a fraud finding is the company's, not the sender's). */
export type SupplierStatus = "received" | "in_review" | "awaiting_cfo" | "ready_to_pay" | "paid" | "rejected";
const STATUS_OF: Record<string, SupplierStatus> = { received: "received", needs_review: "in_review", needs_vendor: "in_review", blocked: "in_review", waiting_cfo: "awaiting_cfo", ready: "ready_to_pay", paid: "paid", rejected: "rejected" };
const STATUS_WORDS: Record<SupplierStatus, string> = {
  received: "Received; Purser's checks are reading it.",
  in_review: "The company is reviewing it. Purser does not say why to the sender.",
  awaiting_cfo: "Checked; above the company's limit it waits for the CFO, who approves with a passkey over its exact terms.",
  ready_to_pay: "Checked and ready to pay; it is paid within the company's limits or once its CFO approves.",
  paid: "Paid (test money).",
  rejected: "The company rejected it.",
};
/** The A2A task state for an invoice's status: paid completes the task, rejected rejects it, the rest are still working. */
const stateOf = (s: SupplierStatus): "working" | "completed" | "rejected" => (s === "paid" ? "completed" : s === "rejected" ? "rejected" : "working");

/** The invoice as its sender may read it, from the company's record (never from the message that filed it). */
export function supplierInvoiceView(v: InvoiceView): Record<string, unknown> {
  const status = STATUS_OF[v.status] ?? "in_review";
  return {
    invoice_id: v.id, invoice_no: v.invoice_no, supplier: v.vendor, amount_cents: centsOf(v.total), currency: v.currency, due_date: v.due_date,
    status, status_words: STATUS_WORDS[status], ...(status === "paid" && v.paid_at ? { paid_at: v.paid_at } : {}),
  };
}

const message = (taskId: string, contextId: string, text: string) => ({ kind: "message", role: "agent", messageId: `msg_${randomToken(12).replace(/[^A-Za-z0-9]/g, "x")}`, taskId, contextId, parts: [{ kind: "text", text }] });

/** One task as A2A 0.3 shapes it, its state read from the company's record now. */
async function taskView(c: CounterpartyCtx, row: TaskRow): Promise<Record<string, unknown>> {
  const contextId = `ctx_${row.id.slice(4)}`;
  const base = { kind: "task", id: row.id, contextId, metadata: { skill: row.skill, message_id: row.message_id, created_at: row.created_at, test_money: true, approves_payments: false } };
  const at = c.now.toISOString();
  if (row.state === "failed") return { ...base, status: { state: "failed", timestamp: row.updated_at, message: message(row.id, contextId, `Nothing was filed: ${row.failure ?? "the filing failed"}. Send the invoice again with a new messageId.`) } };
  if (row.state === "filing") return { ...base, status: { state: "submitted", timestamp: row.updated_at, message: message(row.id, contextId, "The invoice is being filed; ask again with tasks/get.") } };
  if (!row.invoice_id) return { ...base, status: { state: "rejected", timestamp: row.updated_at, message: message(row.id, contextId, "The same invoice document was filed before; nothing new was filed. Ask the company about the earlier one.") } };
  const engine = c.env.engine?.(c.db!.tenantId);
  const inv = engine ? await engine.invoice(row.invoice_id) : null;
  if (!inv) return { ...base, status: { state: "working", timestamp: at, message: message(row.id, contextId, "Filed; the company's record cannot be read right now. Ask again later.") } };
  const facts = supplierInvoiceView(inv);
  const status = facts.status as SupplierStatus;
  return {
    ...base,
    status: { state: stateOf(status), timestamp: at, message: message(row.id, contextId, `${STATUS_WORDS[status]} ${NO_APPROVAL}`) },
    artifacts: [{ artifactId: `inv_${row.id.slice(4)}`, name: "invoice", description: "The invoice as the company's record has it now. Amounts are integer cents.", parts: [{ kind: "data", data: { ...facts, approval: NO_APPROVAL } }] }],
  };
}

// --- The handler ----------------------------------------------------------------------------------------------------

/** The supplier this request's key is bound to; anything else was refused by the router already (./app.ts). */
function boundSupplier(c: CounterpartyCtx): string {
  const who = c.caller;
  const ref = who?.kind === "key" ? supplierOfA2aKey(who.purpose) : null;
  if (!who || !ref || !c.db) throw new AuthError(403, "POST /v1/a2a takes a supplier's agent key only");
  return ref;
}

async function ownTask(c: CounterpartyCtx, supplier: string, id: string): Promise<TaskRow> {
  // Found only under this key's supplier, through the tenant-scoped data layer: another supplier's or another company's
  // task reads exactly as one that does not exist.
  const row = TASK_ID.safeParse(id).success ? await c.db!.one<TaskRow>("a2a_tasks", { id, counterparty: supplier }) : null;
  if (!row) throw new RpcRefused(A2A_ERRORS.taskNotFound, "task_not_found", "no such task for this supplier");
  return row;
}

/** invoice_submit: the supplier's own invoice into the company's inbox, once per messageId. */
async function submit(c: CounterpartyCtx, supplier: string, messageId: string, args: unknown): Promise<Record<string, unknown>> {
  const caller = c.caller!;
  const db = c.db!;
  const parsed = SubmitInvoice.safeParse(args);
  if (!parsed.success) throw new RpcRefused(A2A_ERRORS.invalidParams, "invalid_invoice", `the invoice does not fit: ${parsed.error.issues.slice(0, 3).map((i) => `${i.path.join(".") || "invoice"}: ${i.message}`).join("; ")}; nothing was filed`);
  const sha = await sha256Hex(canonicalJson(parsed.data));
  // The same messageId again: the same task, nothing filed again; another message under it is refused (a replay).
  const seen = await db.one<TaskRow>("a2a_tasks", { counterparty: supplier, message_id: messageId });
  if (seen) {
    if (seen.request_sha256 !== sha) throw new RpcRefused(A2A_ERRORS.invalidParams, "message_replayed", "this messageId was already used for another message; nothing was filed. A new invoice needs a new messageId");
    return taskView(c, seen);
  }
  // The key speaks for one supplier: an invoice in another's name (a look-alike too) is refused before anything is kept.
  if (supplierRef(parsed.data.supplier.name) !== supplier) throw new RpcRefused(A2A_ERRORS.invalidParams, "another_supplier", "this key speaks for one supplier: the invoice names another; nothing was filed");
  if (!(await companyMode(c.env.sql, caller.tenantId))?.sandbox) throw new RpcRefused(A2A_ERRORS.invalidParams, "sandbox_only", "this company takes invoices over A2A in its sandbox or pilot only (test money); nothing was filed");
  const engine = c.env.engine?.(caller.tenantId);
  if (!engine) throw new RpcRefused(A2A_ERRORS.invalidParams, "sandbox_only", "the engine is not switched on for this cloud; nothing was filed");
  let inv;
  try { inv = submittedInvoice(parsed.data, "a2a"); } catch (e) {
    if (e instanceof PilotRefused || e instanceof BadRequest) throw new RpcRefused(A2A_ERRORS.invalidParams, e instanceof PilotRefused ? e.code : "invalid_invoice", `${e.message}; nothing was filed`);
    throw e;
  }
  // The task is written (filing) before the engine is called: two of the same message at once file one invoice.
  const id = `tsk_${Buffer.from(crypto.getRandomValues(new Uint8Array(16))).toString("hex")}`;
  const iso = c.now.toISOString();
  try {
    await db.apply([db.insert("a2a_tasks", { id, counterparty: supplier, key_id: caller.principal, message_id: messageId, request_sha256: sha, skill: "invoice_submit", state: "filing", invoice_id: null, filed_kind: null, failure: null, created_at: iso, updated_at: iso })]);
  } catch (e) {
    if (!(e instanceof WriteConflict)) throw e;
    const other = await db.one<TaskRow>("a2a_tasks", { counterparty: supplier, message_id: messageId });
    if (other && other.request_sha256 === sha) return taskView(c, other);
    throw new RpcRefused(A2A_ERRORS.invalidParams, "message_replayed", "this messageId was already used for another message; nothing was filed");
  }
  // "upload": a document handed in through the API, counted against the monthly quota like any other.
  try {
    const out = await intakeOne(c, engine, inv, "upload");
    await engine.sync().catch(() => undefined);
    const filed = out.invoice && out.kind !== "duplicate_document" ? out.invoice.id : null;
    await db.apply([db.update("a2a_tasks", { id }, { state: "filed", invoice_id: filed, filed_kind: out.kind.slice(0, 40), updated_at: c.now.toISOString() })]);
  } catch (e) {
    const said = e instanceof PilotRefused ? e.message : e instanceof Error && /nothing was filed$/.test(e.message) ? e.message : null;
    if (said === null) {
      await db.apply([db.update("a2a_tasks", { id }, { state: "failed", failure: "the filing failed", updated_at: c.now.toISOString() })]).catch(() => undefined);
      throw e;
    }
    await db.apply([db.update("a2a_tasks", { id }, { state: "failed", failure: said.replace(/;? ?nothing was filed$/, "").slice(0, 300), updated_at: c.now.toISOString() })]);
  }
  return taskView(c, (await db.one<TaskRow>("a2a_tasks", { id }))!);
}

/** The authenticated extended card (A2A 0.3): the public card, and whom this key speaks for. */
async function extendedCard(c: CounterpartyCtx, supplier: string): Promise<Record<string, unknown>> {
  const company = await c.env.sql.first<{ slug: string; name: string }>("SELECT slug, name FROM tenants WHERE id = ?", [c.db!.tenantId]);
  return { ...agentCard(c.env.origin, c.env.version ?? "dev"), "x-purser-counterparty": { company: company ? { slug: company.slug, name: company.name } : null, supplier, key_expires_at: c.caller!.expiresAt ?? null, endpoint: `${c.env.origin}/v1/a2a`, skills: [...COUNTERPARTY_SKILLS], approves_payments: false } };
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

/** What an owner or the CFO sends to make a supplier's agent key. */
export const CounterpartyKeyBody = z.object({
  supplier_name: z.string().trim().min(2).max(80),
  expires_in_days: z.number().int().min(1).max(A2A_SUPPLIER_KEY_MAX_DAYS).optional(),
}).strict();

export function counterpartyRoutes<C extends CounterpartyCtx>(kit: CounterpartyKit<C>): CounterpartyRoute<C>[] {
  return [
    { method: "POST", path: "/v1/a2a", summary: `A supplier's agent, over A2A (Agent2Agent 0.3, JSON-RPC 2.0), with its supplier's agent key as Authorization: Bearer and no other caller. message/send with one data part naming a skill: invoice_submit { invoice: { supplier: { name (the key's supplier), iban (a test IBAN), ... }, invoice_no, issue_date, due_date, lines, ... } } files the supplier's own invoice into the company's inbox (a sandbox or pilot company; untrusted data, parsed strictly, the same checks as an e-mailed invoice; once per messageId) and answers an A2A Task; invoice_status { task_id }, or tasks/get { id }, answers how that invoice stands now (received, in_review, awaiting_cfo, ready_to_pay, paid, rejected; amounts in integer cents from the company's record), only for the key's own supplier: another supplier's or company's task is -32001. Any public skill of POST /v1/agents/a2a is answered too. tasks/cancel is -32002; agent/getAuthenticatedExtendedCard answers the card and whom the key speaks for. ${NO_APPROVAL} At most ${COUNTERPARTY_PER_MINUTE} requests a minute per key.`, need: "read", run: async (c) => {
      return kit.json(200, await counterpartyA2a(c, await kit.body(c, CounterpartyBody, 40_000), (t) => kit.stopped(c, t)));
    } },
    { method: "POST", path: "/v1/a2a/counterparties", summary: `A supplier's agent key, for one supplier's agent to speak A2A with this company at POST /v1/a2a: { supplier_name (the name its invoices carry; it makes the key's supplier ref), expires_in_days? (at most ${A2A_SUPPLIER_KEY_MAX_DAYS}) }. An owner or the CFO, signed in with a fresh passkey assertion (a key is refused, 403); a sandbox or pilot company only (403 not_sandbox). The key files that supplier's invoices and reads how they stand, nothing else; it never proposes, approves or pays. Shown once; only its hash is kept; revoked with DELETE /v1/keys/{id}.`, need: "admin", run: async (c) => {
      const who = c.caller!;
      if (who.kind !== "session" || !who.user || (who.role !== "owner" && who.role !== "cfo") || who.via) return kit.json(403, { error: "a supplier's agent key is made by an owner or the CFO, signed in with a passkey; a key cannot make one", code: "session_only" });
      if (!(await companyMode(c.env.sql, who.tenantId))?.sandbox) return kit.json(403, { error: "a supplier's agent files test invoices into a sandbox or pilot company only (test money)", code: "not_sandbox" });
      const b = await kit.body(c, CounterpartyKeyBody, 2_000);
      const ref = supplierRef(b.supplier_name);
      if (!ref) return kit.json(400, { error: "supplier_name: at least two Latin letters or digits", code: "invalid_supplier" });
      const purpose: A2aSupplierPurpose = `${A2A_SUPPLIER_PREFIX}${ref}`;
      const k = await newApiKey(c.db!, { name: `A2A: ${b.supplier_name}`, scopes: ["read"], caller: who, purpose, expiresInDays: b.expires_in_days ?? A2A_SUPPLIER_KEY_MAX_DAYS, now: c.now });
      return kit.json(201, { id: k.id, api_key: k.key, supplier: ref, endpoint: `${c.env.origin}/v1/a2a`, agent_card: `${c.env.origin}/.well-known/agent-card.json`, skills: [...COUNTERPARTY_SKILLS], expires_at: k.expires_at, approves_payments: false, note: "shown once: hand it to the supplier's agent over a channel you trust" });
    } },
    { method: "GET", path: "/v1/a2a/counterparties", summary: "The company's supplier agent keys (never their secrets): each one's id, supplier ref, when made, its end, when revoked and last used, and how many A2A tasks its supplier started. Reads only.", need: "read", run: async (c) => {
      const keys = await c.db!.select<{ id: string; name: string; purpose: string; created_at: string; expires_at: string | null; revoked_at: string | null; last_used_at: string | null }>("api_keys", { purpose: { op: "<", v: "a2a-supplier;" } }, { order: ["created_at"], desc: true, limit: 500 });
      const own = keys.filter((k) => supplierOfA2aKey(k.purpose) !== null);
      const tasks = await c.db!.select<{ counterparty: string }>("a2a_tasks", { counterparty: { in: [...new Set(own.map((k) => supplierOfA2aKey(k.purpose)!))] } }, { limit: 1000 });
      return kit.json(200, { endpoint: `${c.env.origin}/v1/a2a`, items: own.map((k) => { const s = supplierOfA2aKey(k.purpose)!; return { id: k.id, name: k.name, supplier: s, created_at: k.created_at, expires_at: k.expires_at, revoked_at: k.revoked_at, last_used_at: k.last_used_at, tasks: tasks.filter((t) => t.counterparty === s).length }; }) });
    } },
  ];
}
