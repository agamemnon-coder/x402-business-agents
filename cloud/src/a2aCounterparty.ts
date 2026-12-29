// A2A for a company's counterparties (21 Dec 2026, owner: "big focus on A2A"; docs/integrations/a2a.md). Another
// company's agent, a supplier's, works with this company's Purser over the Agent2Agent protocol (0.3, JSON-RPC 2.0):
//
//   POST /v1/a2a                      a supplier's agent key (./auth.ts A2A_SUPPLIER_PREFIX) and nothing else:
//     message/send  invoice_submit    its own invoice into the company's inbox (structured, parsed with zod as untrusted
//                                     data, test IBANs, a sandbox or pilot company), answered as an A2A Task
//     message/send  invoice_status    how one of its own tasks' invoices stands (the same as tasks/get)
//     message/send  <public skill>    any skill of the public endpoint (POST /v1/agents/a2a), answered the same
//     message/send  invoice_correct   the right invoice for one of its own tasks whose invoice was wrong
//                                     (./a2aCorrections.ts): the old one is not paid while a person decides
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
// failed only when nothing was certainly filed (its stages, and each way from one to the next: STAGE below). An invoice
// counts against the caps on the day it is filed, and once in the company's quota (adoptA2aTask, attempt). And
// a supplier is told one neutral state until its invoice is paid or rejected, and one fixed sentence when it is not taken:
// never a check's outcome, the CFO's limit or the company's quota.
import { z } from "zod";
import { A2A_ERRORS, NO_TASK_WORDS, readRpc, RpcEnvelope, rpcError, type RpcRequest } from "./a2aEnvelope.js";
import { ALREADY_SIGNED, correctionOf, CORRECTION_FILED, endCorrection, neverFiled, openCorrection, openRows, signedOrUnderWay } from "./a2aCorrections.js";
import { A2A_SUPPLIER_KEY_MAX_DAYS, A2A_SUPPLIER_PREFIX, AuthError, newApiKey, supplierOfA2aKey, withinRate, type A2aSupplierPurpose } from "./auth.js";
import { a2a as publicA2a, A2aBody, type AgentPassCtx } from "./agentPassRoutes.js";
import { A2A_SKILLS, COUNTERPARTY_SKILLS, onlyWords, readSkill, sendData, namedSkill, TASK_ID, wrongFields, type SkillRefusal } from "./a2aSkills.js";
import { canonicalJson } from "../../src/lib/canonicalJson.js";
import { sha256Hex } from "./crypto.js";
import { cardSigner, loadCardPq } from "./cardSignature.js";
import { agentCard } from "./discovery.js";
import type { EngineApi, InvoiceView } from "./engine/api.js";
import { inboxRefusal } from "./engine/inboxRefusal.js";
import { logEvent } from "./log.js";
import { companyMode, PilotRefused, reserveIntake } from "./pilot.js";
import { pilotWindow } from "./pilotWindow.js";
import { BadRequest } from "./read.js";
import { submittedInvoice, type SubmitInvoiceIn } from "./sandboxSubmit.js";
import { A2A_RETRIED, type A2aCaps } from "./tenant.js";
import type { SandboxInvoice } from "../../src/sandbox/generator.js";

/** The skills only a supplier's agent key asks, at POST /v1/a2a (the card's counterparty skills name these). */
export { COUNTERPARTY_SKILLS };
/** Every skill this address answers: a supplier's, and the public ones. */
const ALL_HERE = [...COUNTERPARTY_SKILLS, ...A2A_SKILLS] as const;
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
export const UNSURE = "Purser cannot tell yet whether this invoice was filed. To finish it, send the same message again with the same messageId: that is safe, it finishes this task, and the invoice is never filed twice. tasks/get finds an invoice that was filed, and files nothing.";

/** When a message names a context that is not its task's, or a context of its own (Purser gives each task its one). */
export const CONTEXT_WORDS = "Leave contextId out on a new message: Purser gives the task its own. For a task you already have, send its taskId and its contextId.";
export { A2A_ERRORS };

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

export const CounterpartyBody = RpcEnvelope;
const MESSAGE_ID = z.string().regex(/^[A-Za-z0-9._:-]{1,128}$/, "1 to 128 letters, digits, dots, dashes, colons or underscores");
const Part = z.object({ kind: z.string().max(20), data: z.unknown().optional(), text: z.string().max(2000).optional() }).passthrough();
const SendParams = z.object({
  message: z.object({ role: z.literal("user"), messageId: MESSAGE_ID, kind: z.literal("message").optional(), contextId: z.string().max(200).optional(), taskId: z.string().max(200).optional(), parts: z.array(Part).min(1).max(4), metadata: z.record(z.string(), z.unknown()).optional() }).passthrough(),
  configuration: z.record(z.string(), z.unknown()).optional(),
  metadata: z.record(z.string(), z.unknown()).optional(),
}).strict();
const TaskQuery = z.object({ id: z.string().max(200), historyLength: z.number().int().min(0).max(100).optional(), metadata: z.record(z.string(), z.unknown()).optional() }).strict();
interface TaskRow { id: string; counterparty: string; key_id: string; message_id: string; request_sha256: string; skill: string; state: "filing" | "filed" | "failed"; invoice_id: string | null; invoice_no: string; doc_sha256: string; filed_kind: string | null; failure: string | null; created_at: string; updated_at: string }

/** What this module needs of a request: the passport routes' context, the engine and the company's mail domain. */
export interface CounterpartyCtx extends AgentPassCtx {
  env: AgentPassCtx["env"] & { engine?: (tenantId: string) => EngineApi; mailDomain?: string; version?: string; agentCardKey?: string };
}
export interface CounterpartyKit<C extends CounterpartyCtx> {
  json(status: number, body: unknown): Response;
  body<T>(c: C, schema: z.ZodType<T>, maxBytes?: number): Promise<T>;
  stopped(c: C, tenantId: string): Promise<string | null>;
}
export interface CounterpartyRoute<C extends CounterpartyCtx> { method: "GET" | "POST"; path: string; summary: string; need: "read" | "admin"; run: (c: C) => Promise<Response> }

/** A JSON-RPC error, with a stable code word in data so an agent need not read the words. */
class RpcRefused extends Error {
  constructor(readonly code: number, readonly word: string, message: string, readonly data: Record<string, unknown> = {}) { super(message); }
}
/** A data part that does not fit its skill, as the JSON-RPC error that says which field and what to write (./a2aSkills.ts). */
const refusal = (r: SkillRefusal) => new RpcRefused(r.rpc, r.word, r.message, r.data);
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

/** The context of a task: its own, one per task. */
const contextOf = (taskId: string): string => `ctx_${taskId.slice(4)}`;
/** A task's status: its message's id comes from the task, the state and the words, so the same state asked twice is the same answer. */
async function statusView(taskId: string, state: string, timestamp: string, text: string) {
  const id = (await sha256Hex(`purser/a2a-status/v1\u0000${taskId}\u0000${state}\u0000${text}`)).slice(0, 32);
  return { state, timestamp, message: { kind: "message", role: "agent", messageId: `msg_${id}`, taskId, contextId: contextOf(taskId), parts: [{ kind: "text", text }] } };
}

/**
 * A task's stages, each one shape of its row (state, and filed_kind while it is filing), and every way from one to the next:
 * one guarded UPDATE each, so a request that read an older row changes nothing and looks again. The rule they keep: a
 * task is failed only when no try of it can still reach the engine.
 *
 *   (new)          -> first    reserveA2aTask     the task written under the caps; one request holds this first try
 *   first          -> failed   attempt            the first try refused before the engine, which does not hold the document
 *   first, open    -> open     tryAgain           sent again, reserved today: from now on more than one try may be under way,
 *                                                 so the task never goes to failed any more
 *   first, open    -> open     rereserveA2aTask   the same for one reserved on an earlier day, counted again under today's caps
 *   failed         -> first    rereserveA2aTask   sent again under the caps: a new first try
 *   failed         -> open     tryAgain           the engine holds its document after all
 *   first, open    -> filed    attempt, readHeld  the engine's answer: the invoice, or none in it
 *   any but filed  -> filed    adoptA2aTask       its invoice found in the engine by its document's SHA-256
 */
const STAGE = {
  first: { state: "filing", filed_kind: null },
  open: { state: "filing", filed_kind: A2A_RETRIED },
  filing: { state: "filing" },
  failed: { state: "failed" },
} as const;
const stageOf = (row: TaskRow): "first" | "open" | "failed" | "filed" => (row.state !== "filing" ? row.state : row.filed_kind === A2A_RETRIED ? "open" : "first");
/** One transition; false when the row was no longer in the stage it was read in. */
async function move(c: CounterpartyCtx, id: string, from: keyof typeof STAGE, set: Record<string, string | null>): Promise<boolean> {
  return (await c.db!.change(c.db!.update("a2a_tasks", { id, ...STAGE[from] }, { ...set, updated_at: c.now.toISOString() }))) === 1;
}
const reread = async (c: CounterpartyCtx, id: string): Promise<TaskRow> => (await c.db!.one<TaskRow>("a2a_tasks", { id }))!;

/**
 * A task not filed yet (a lost answer, a crash): its invoice adopted when the engine holds one read from exactly this
 * task's document (its SHA-256; the task's key is printed in it, so no other task or channel files those bytes). Never
 * by its number or name. Counted in the quota with it: the try that filed it gave its slot back. Otherwise it stays as
 * it is. A failed one is looked for too: no invoice the engine holds is ever answered as not filed.
 */
async function adopt(c: CounterpartyCtx, row: TaskRow): Promise<TaskRow> {
  const engine = c.env.engine?.(c.db!.tenantId);
  if (!engine || row.state === "filed") return row;
  const held = (await engine.invoices()).filter((v) => v.doc_sha256 === row.doc_sha256);
  if (held.length !== 1) return row;
  const quota = ((await companyMode(c.env.sql, c.db!.tenantId))?.invoice_quota ?? null) !== null;
  await c.db!.adoptA2aTask(row, held[0]!.id, c.now.toISOString(), quota);
  return reread(c, row.id);
}

/** One task as A2A 0.3 shapes it, its state read from the company's record now. */
async function taskView(c: CounterpartyCtx, given: TaskRow): Promise<Record<string, unknown>> {
  const row = await adopt(c, given);
  const base = { kind: "task", id: row.id, contextId: contextOf(row.id), metadata: { skill: row.skill, message_id: row.message_id, created_at: row.created_at, test_money: true, approves_payments: false } };
  // The time of the state, never of the question: the row's last change, and for a paid invoice when it was paid.
  const status = (state: string, text: string, at = row.updated_at) => statusView(row.id, state, at, text);
  if (row.state === "failed") return { ...base, status: await status("failed", NOT_TAKEN) };
  if (row.state === "filing") return { ...base, status: await status("submitted", UNSURE) };
  // No invoice was read in it: when it was a correction, the old invoice is as it was.
  if (!row.invoice_id) await neverFiled(c.db!, row.id, c.now);
  if (!row.invoice_id) return { ...base, status: await status("rejected", "The company's Purser read this document and found no invoice in it; nothing waits for payment.") };
  const engine = c.env.engine?.(c.db!.tenantId);
  const inv = engine ? await engine.invoice(row.invoice_id) : null;
  if (!inv) return { ...base, status: await status("working", "Filed; the company's record cannot be read right now. Ask again later.") };
  const facts = supplierInvoiceView(inv);
  const told = facts.status as SupplierStatus;
  const link = await correctionFacts(c, engine!, row, told);
  return {
    ...base,
    status: await status(stateOf(told), `${link.words ?? STATUS_WORDS[told]} ${NO_APPROVAL}`, typeof facts.paid_at === "string" ? facts.paid_at : link.at ?? row.updated_at),
    artifacts: [{ artifactId: `inv_${row.id.slice(4)}`, name: "invoice", description: "The invoice as the company's record has it now. Amounts are integer cents.", parts: [{ kind: "data", data: { task_id: row.id, ...facts, ...(link.words ? { status_words: link.words } : {}), ...link.facts, approval: NO_APPROVAL } }] }],
  };
}

/** How a task and the one that corrects it name each other, to the supplier that made both; nothing for any other task. */
async function correctionFacts(c: CounterpartyCtx, engine: EngineApi, row: TaskRow, told: SupplierStatus): Promise<{ facts: Record<string, unknown>; words?: string; at?: string }> {
  const by = await correctionOf(c.db!, "old_task_id", row.id), of = await correctionOf(c.db!, "new_task_id", row.id);
  if (by && by.counterparty === row.counterparty) {
    const facts = { corrected_by_task: by.new_task_id };
    // Ended by an owner who rejected the correction: this invoice stands as it was.
    if (by.ended_at !== null || told !== "processing") return { facts };
    return { facts: { ...facts, status: "correction_open" }, words: "You sent a correction of this invoice. The company does not pay this one while a person there decides.", at: by.created_at };
  }
  if (of && of.counterparty === row.counterparty) {
    const facts = { replaces_task: of.old_task_id };
    if (of.ended_at !== null || told !== "processing") return { facts };
    const old = await engine.invoice(of.old_invoice_id);
    if (old?.status === "rejected") return { facts };
    return { facts: { ...facts, status: "waiting_for_the_company" }, words: old?.status === "paid" ? "The company paid the old invoice before this correction was decided. Contact the company." : CORRECTION_FILED, at: of.created_at };
  }
  return { facts: {} };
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
  if (!row) throw new RpcRefused(A2A_ERRORS.taskNotFound, "task_not_found", NO_TASK_WORDS);
  return row;
}

/**
 * invoice_status by the supplier's own number: its one task, or each of them, newest first (a correction has the number of
 * the invoice it corrects). A number of another supplier's reads as one nobody sent.
 */
async function byNumber(c: CounterpartyCtx, supplier: string, invoiceNo: string): Promise<Record<string, unknown>> {
  const rows = await c.db!.select<TaskRow>("a2a_tasks", { counterparty: supplier, invoice_no: invoiceNo }, { order: ["created_at", "id"], desc: true, limit: 10 });
  if (!rows.length) throw new RpcRefused(A2A_ERRORS.taskNotFound, "task_not_found", NO_TASK_WORDS);
  if (rows.length === 1) return askedAgain(c, rows[0]!);
  const tasks: Record<string, unknown>[] = [];
  for (const row of rows) {
    const t = await askedAgain(c, row) as { status: { state: string }; artifacts?: { parts: { data: Record<string, unknown> }[] }[] };
    const facts = t.artifacts?.[0]?.parts[0]?.data;
    tasks.push({ task_id: row.id, skill: row.skill, state: t.status.state, created_at: row.created_at, ...(facts ? { invoice: { ...facts, approval: undefined } } : {}) });
  }
  return { kind: "message", role: "agent", messageId: `msg_${Buffer.from(crypto.getRandomValues(new Uint8Array(16))).toString("hex")}`,
    parts: [{ kind: "text", text: `${rows.length} of your tasks have this number, newest first. Ask tasks/get for one of them. ${NO_APPROVAL}` }, { kind: "data", data: { tasks, approval: NO_APPROVAL } }] };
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

/** Not known whether a try filed it: the task stays as it is, and the same message again (or tasks/get) finds out. */
async function unsure(c: CounterpartyCtx, row: TaskRow, e: unknown): Promise<Record<string, unknown>> {
  logEvent("warn", "a2a.filing_unsure", { task: row.id, stage: stageOf(row), error: e instanceof Error ? e.message.slice(0, 120) : "unknown" }, c.now);
  return taskView(c, await reread(c, row.id));
}

/**
 * One try at filing a task's invoice, by the request that just moved it to `row`'s stage (first or open). A refusal says
 * failed only from the first stage, and only when the engine, asked again, holds no document of the task: from the open
 * stage another try may be under way (money-path review A1, the third and the fourth). The quota's slot ("upload": handed
 * in through the API, counted like any other) is kept only by the try that writes the invoice down as filed.
 */
async function attempt(c: CounterpartyCtx, engine: EngineApi, row: TaskRow, inv: SandboxInvoice): Promise<Record<string, unknown>> {
  let give: (() => Promise<void>) | null = null;
  try {
    give = await reserveIntake(c.env.sql, c.db!.tenantId, "upload", c.now);
    const out = await engine.fileSandbox(inv, undefined, row.doc_sha256);
    await engine.sync().catch(() => undefined);
    // A duplicate with no invoice is this task's document filed and not read (A3): never recorded as filed.
    const read = out.kind !== "duplicate_document" || out.invoice !== null;
    // From here the slot goes back only when this try is known not to be the one that wrote the invoice down.
    const slot = give;
    if (read) give = null;
    const written = read && (await move(c, row.id, "filing", { state: "filed", invoice_id: out.invoice?.id ?? null, filed_kind: out.kind.slice(0, 40) }));
    if (!written || !out.invoice) await slot();
  } catch (e) {
    await give?.().catch(() => undefined);
    const refused = e instanceof PilotRefused || (e instanceof Error && inboxRefusal(e) !== null);
    if (refused && stageOf(row) === "first") {
      const absent = await engine.sandboxDocument(inv, row.doc_sha256).then((d) => !d.filed && !d.earlier_filed, () => false);
      // The detail is the company's (its quota, its pilot): kept on the row, never told to the supplier.
      if (absent && (await move(c, row.id, "first", { state: "failed", failure: e.message.slice(0, 300) }))) throw notTaken();
    }
    return unsure(c, row, e);
  }
  return taskView(c, await reread(c, row.id));
}

/**
 * The engine holds this task's document, read or not: its invoice, read now if it was not, then adopted (taskView). Past
 * the caps and the quota's limit too: it is in already.
 */
async function readHeld(c: CounterpartyCtx, engine: EngineApi, row: TaskRow): Promise<Record<string, unknown>> {
  try {
    const out = await engine.readFiled(row.doc_sha256);
    if (out.filed) await engine.sync().catch(() => undefined);
    if (out.filed && !out.invoice && out.kind !== "duplicate_document") await move(c, row.id, "filing", { state: "filed", invoice_id: null, filed_kind: out.kind.slice(0, 40) });
    return await taskView(c, await reread(c, row.id));
  } catch (e) {
    return unsure(c, row, e);
  }
}

/** tasks/get and invoice_status: a task not filed yet whose document the engine holds is read, if it was not, and adopted. Files nothing. */
async function askedAgain(c: CounterpartyCtx, row: TaskRow): Promise<Record<string, unknown>> {
  const engine = row.state === "filed" ? undefined : c.env.engine?.(c.db!.tenantId);
  return engine ? readHeld(c, engine, row) : taskView(c, row);
}

/**
 * A task not filed yet, sent again. The caps promise how many invoices a supplier files in a day and in the company's
 * period, so an invoice counts when it is filed: a task reserved on an earlier day (and a month is made of days), or
 * failed, is reserved again under today's caps first; past them it stays as it is. It is tried only by a request whose
 * own UPDATE just moved it; one that lost a race reads the row again.
 */
async function tryAgain(c: CounterpartyCtx, engine: EngineApi, id: string, inv: SandboxInvoice): Promise<Record<string, unknown>> {
  for (let round = 0; round < 5; round++) {
    const row = await reread(c, id), stage = stageOf(row);
    if (stage === "filed") break;
    const doc = await engine.sandboxDocument(inv, row.doc_sha256);
    // The engine holds the document of an earlier try (as it is now, or as it was before the company was renamed): that one, never a second.
    const held = doc.earlier_filed ? row.doc_sha256 : doc.filed ? doc.sha256 : null;
    if (held) {
      if (await move(c, id, stage, { state: "filing", filed_kind: A2A_RETRIED, failure: null, doc_sha256: held })) return readHeld(c, engine, await reread(c, id));
      continue;
    }
    const caps = await capsOf(c, c.db!.tenantId);
    const counted = stage !== "failed" && row.created_at >= caps.day;
    const moved = counted
      ? await move(c, id, stage, { filed_kind: A2A_RETRIED, doc_sha256: doc.sha256 })
      : await c.db!.rereserveA2aTask({ id, counterparty: row.counterparty, from: stage === "failed" ? "failed" : "filing", doc_sha256: doc.sha256 }, c.now.toISOString(), caps);
    if (moved) return attempt(c, engine, { ...row, state: "filing", filed_kind: stage === "failed" ? null : A2A_RETRIED, doc_sha256: doc.sha256 }, inv);
    if (counted) continue;
    // Not reserved: over the caps, unless another copy of this message reserved it (then it is of today) or filed it.
    const now = await reread(c, id);
    if (now.state === "failed") throw notTaken();
    if (now.state === "filing" && now.created_at < caps.day) break;
  }
  return taskView(c, await reread(c, id));
}

/** invoice_submit: the supplier's own invoice into the company's inbox, once per messageId. */
async function submit(c: CounterpartyCtx, supplier: string, messageId: string, invoice: SubmitInvoiceIn, fix?: { replaces: string; reason: string }): Promise<Record<string, unknown>> {
  const caller = c.caller!;
  const db = c.db!;
  // A correction's message is also what it replaces and why: anything of it changed is another message.
  const sha = await sha256Hex(canonicalJson(fix ? { corrects: fix, invoice } : invoice));
  // The same messageId again: the same task; another message under it is refused (a replay).
  const seen = await db.one<TaskRow>("a2a_tasks", { counterparty: supplier, message_id: messageId });
  if (seen && seen.request_sha256 !== sha) throw new RpcRefused(A2A_ERRORS.invalidParams, "message_replayed", "this messageId was already used for another message; nothing was filed. A new invoice needs a new messageId");
  // Its own document looked for first, before any quota or pilot check (A1).
  if (seen) {
    const found = await adopt(c, seen);
    if (found.state === "filed") return taskView(c, found);
  }
  // The key speaks for one supplier, by its exact name: another name (a look-alike, another script) is refused.
  if ((await supplierBinding(invoice.supplier.name)) !== supplier) throw new RpcRefused(A2A_ERRORS.invalidParams, "another_supplier", "this key speaks for one supplier: the invoice names another; nothing was filed");
  if (!(await companyMode(c.env.sql, caller.tenantId))?.sandbox) {
    if (seen?.state === "filing") return taskView(c, seen);
    throw new RpcRefused(A2A_ERRORS.invalidParams, "sandbox_only", "this company takes invoices over A2A in its sandbox or pilot only (test money); nothing was filed");
  }
  const engine = c.env.engine?.(caller.tenantId);
  if (!engine) throw new RpcRefused(A2A_ERRORS.invalidParams, "sandbox_only", "the engine is not switched on for this cloud; nothing was filed");
  // A correction's task id comes from its message: its row is written before its task, so after a stop in between the same
  // message finds its own open row and takes it up. Anything of the message changed is another id.
  const id = seen?.id ?? `tsk_${fix ? (await sha256Hex(["purser/a2a-correction-task/v1", caller.tenantId, supplier, messageId, sha].join("\u0000"))).slice(0, 32) : Buffer.from(crypto.getRandomValues(new Uint8Array(16))).toString("hex")}`;
  let inv: SandboxInvoice;
  try { inv = submittedInvoice(invoice, "a2a", `a2a-${id}`); } catch (e) {
    const at = fix ? "invoice_correct" : "invoice_submit";
    if (e instanceof PilotRefused) throw refusal(wrongFields(at, [e.code === "sandbox_second_account" ? { path: "invoice.supplier.bic", problem: "the BIC of the IBAN's own bank, or none" } : { path: "invoice.supplier.iban", problem: "a published test IBAN, for example DE02120300000000202051" }], e.code, `${e.message}; nothing was filed`));
    if (e instanceof BadRequest) throw refusal(wrongFields(at, [{ path: "invoice.lines", problem: e.message.replace(/^lines: /, "") }], "invalid_invoice"));
    throw e;
  }
  const file = async (): Promise<Record<string, unknown>> => {
    if (seen) return tryAgain(c, engine, id, inv);
    // The document's SHA-256 as the engine will file it (deterministic; the task's key is in it): what a later try adopts by.
    const doc = await engine.sandboxDocument(inv);
    const caps = await capsOf(c, caller.tenantId);
    // The task and the supplier's caps in one statement, before the engine is called: two at once file one invoice, and
    // no supplier takes more than its share of the company's invoices.
    const got = await db.reserveA2aTask({ id, counterparty: supplier, key_id: caller.principal, message_id: messageId, request_sha256: sha, invoice_no: invoice.invoice_no, doc_sha256: doc.sha256, at: c.now.toISOString() }, caps);
    if (got === "capped") throw notTaken();
    if (got === "conflict") {
      const other = await db.one<TaskRow>("a2a_tasks", { counterparty: supplier, message_id: messageId });
      if (other && other.request_sha256 === sha) return taskView(c, other);
      throw new RpcRefused(A2A_ERRORS.invalidParams, "message_replayed", "this messageId was already used for another message; nothing was filed");
    }
    return attempt(c, engine, await reread(c, id), inv);
  };
  if (!fix && !seen) await notSentBefore(c, engine, supplier, invoice.invoice_no, messageId);
  if (fix) {
    const twin = await correcting(c, engine, supplier, { id, started: !!seen }, fix, invoice, () => db.one<TaskRow>("a2a_tasks", { counterparty: supplier, message_id: messageId, request_sha256: sha }));
    if (twin) return taskView(c, twin);
  }
  try { return await file(); } catch (e) {
    // Certainly not filed (no task, or a failed one): the old invoice is as it was. Anything else stays open.
    const now = fix ? await db.one<TaskRow>("a2a_tasks", { id }) : null;
    if (fix && (!now || now.state === "failed")) await neverFiled(db, id, c.now);
    throw e;
  }
}

/**
 * A number this supplier already sent, whose invoice is neither paid nor rejected: its own earlier task, and nothing is
 * filed. Looked for in this supplier's own tasks only, so it never says what the company received another way.
 */
async function notSentBefore(c: CounterpartyCtx, engine: EngineApi, supplier: string, no: string, messageId: string): Promise<void> {
  for (const t of await c.db!.select<TaskRow>("a2a_tasks", { counterparty: supplier, invoice_no: no }, { order: ["created_at"], limit: 50 })) {
    // The same message, twice at once: its own task, which file() answers.
    if (t.message_id === messageId || t.state === "failed" || (t.state === "filed" && !t.invoice_id)) continue;
    const s = t.invoice_id ? (await engine.invoice(t.invoice_id))?.status : null;
    if (s === "paid" || s === "rejected") continue;
    throw new RpcRefused(A2A_ERRORS.invalidParams, "already_sent", `You already sent ${no} as ${t.id}. To put it right, call invoice_correct with replaces_task_id. Nothing was filed.`, { task_id: t.id });
  }
}

/**
 * Whether this correction may be filed, and its row, written before the new document is (./a2aCorrections.ts): the
 * supplier's own filed task, the same number and currency, no signature on the old payment (asked again once the row
 * stands), one open correction for an invoice. Answers the same message's own task when a copy of it was first. A row
 * this message wrote before a stop is taken up; the old payment is then asked for again, as after writing one.
 */
async function correcting(c: CounterpartyCtx, engine: EngineApi, supplier: string, { id, started }: { id: string; started: boolean }, fix: { replaces: string; reason: string }, inv: SubmitInvoiceIn, twin: () => Promise<TaskRow | null>): Promise<TaskRow | null> {
  const db = c.db!, no = (word: string, message: string, data?: Record<string, unknown>) => new RpcRefused(A2A_ERRORS.invalidParams, word, message, data);
  const old = await adopt(c, await ownTask(c, supplier, fix.replaces));
  // The row stands: from here every door is shut. A signature that came just before it is found now.
  const shut = async (row: string, invoice: string): Promise<null> => {
    const still = await engine.invoice(invoice);
    if (!still || signedOrUnderWay(still)) { await endCorrection(db, row, "not_filed", c.now); throw no("already_signed", ALREADY_SIGNED); }
    return null;
  };
  const own = (await openRows(db, { new_task_id: id })).find((r) => r.old_task_id === old.id);
  if (own) return started ? null : shut(own.id, own.old_invoice_id);
  const was = old.state === "filed" && old.invoice_id ? await engine.invoice(old.invoice_id) : null;
  if (!was) throw no("not_filed", "That task has no invoice the company holds. Finish it first with the same message, or send a new invoice with invoice_submit. Nothing was filed.");
  if (inv.invoice_no !== old.invoice_no) throw no("another_number", "A correction keeps the number of the invoice it replaces. For another number, send a new invoice with invoice_submit. Nothing was filed.");
  if ((inv.currency ?? "EUR") !== was.currency) throw no("another_currency", "A correction keeps the currency of the invoice it replaces. Contact the company to change it. Nothing was filed.");
  if (was.status === "rejected") throw no("already_rejected", "The company already rejected that invoice. Send the right one with invoice_submit, as a new message. Nothing was filed.");
  if (signedOrUnderWay(was)) throw no("already_signed", ALREADY_SIGNED);
  // One whose task was never written (a stop in between) is not named as a task nobody can ask for.
  const busy = async (task: string) => (await db.one<TaskRow>("a2a_tasks", { id: task }))
    ? no("correction_open", `A correction of this invoice is already with the company, as ${task}. Wait for the company's decision. Nothing was filed.`, { task_id: task })
    : no("correction_open", "A correction of this invoice was started and not finished. Send exactly that message again, with its messageId, or wait for the company's decision. Nothing was filed.");
  const open = (await openRows(db, { old_task_id: old.id }))[0];
  if (open) { const t = await twin(); if (t) return t; throw await busy(open.new_task_id); }
  const mine = (await openRows(db, { new_task_id: old.id }))[0];
  if (mine && (await engine.invoice(mine.old_invoice_id))?.status !== "rejected") throw await busy(old.id);
  const row = `cor_${Buffer.from(crypto.getRandomValues(new Uint8Array(16))).toString("hex")}`;
  if (!(await openCorrection(db, { id: row, counterparty: supplier, old_task_id: old.id, old_invoice_id: was.id, new_task_id: id, reason: fix.reason, created_at: c.now.toISOString() }))) {
    const t = await twin();
    if (t) return t;
    throw await busy((await openRows(db, { old_task_id: old.id }))[0]?.new_task_id ?? old.id);
  }
  return shut(row, was.id);
}

/** The authenticated extended card (A2A 0.3): the card at this key's own address, and whom the key speaks for; signed as the public card is, or it says it is unsigned. */
async function extendedCard(c: CounterpartyCtx, supplier: string): Promise<Record<string, unknown>> {
  const company = await c.env.sql.first<{ slug: string; name: string }>("SELECT slug, name FROM tenants WHERE id = ?", [c.db!.tenantId]);
  const key = await c.db!.one<{ name: string }>("api_keys", { id: c.caller!.principal });
  if (c.env.agentCardKey) await loadCardPq();
  return agentCard(c.env.origin, c.env.version ?? "dev", cardSigner(c.env.agentCardKey), { company: company ? { slug: company.slug, name: company.name } : null, supplier: key?.name.replace(/^A2A: /, "") ?? null, supplier_id: supplier, key_expires_at: c.caller!.expiresAt ?? null, endpoint: `${c.env.origin}/v1/a2a`, skills: [...COUNTERPARTY_SKILLS], approves_payments: false });
}

/** Seconds until this minute's window ends (./auth.ts withinRate counts in fixed windows). */
const secondsLeft = (now: Date, windowSec = 60): number => windowSec - (Math.floor(now.getTime() / 1000) % windowSec);

/**
 * The task and context a message names, held to what is there (A2A 0.3): an unknown task and another supplier's are one
 * answer; a context that is not the task's, or one of the client's own on a new message, is refused, never renamed.
 */
async function namedTask(c: CounterpartyCtx, supplier: string, m: { taskId?: string; contextId?: string }): Promise<TaskRow | null> {
  const mismatch = () => new RpcRefused(A2A_ERRORS.invalidParams, "context_mismatch", CONTEXT_WORDS);
  if (m.taskId === undefined) { if (m.contextId !== undefined) throw mismatch(); return null; }
  const row = await ownTask(c, supplier, m.taskId);
  if (m.contextId !== undefined && m.contextId !== contextOf(row.id)) throw mismatch();
  return row;
}

/** One JSON-RPC request of a supplier's agent at POST /v1/a2a: its answer, always a JSON-RPC message (HTTP 200). */
export async function counterpartyA2a(c: CounterpartyCtx, b: RpcRequest, stopped: (tenantId: string) => Promise<string | null>): Promise<Record<string, unknown>> {
  const ok = (result: unknown) => ({ jsonrpc: "2.0", id: b.id, result });
  const fail = (code: number, word: string, msg: string, data?: Record<string, unknown>) => rpcError(b.id, code, word, msg, data);
  const supplier = boundSupplier(c);
  if (!(await withinRate(c.env.sql, `a2a-cp:${c.caller!.tenantId}:${c.caller!.principal}`, c.now, { windowSec: 60, max: COUNTERPARTY_PER_MINUTE }))) {
    const n = secondsLeft(c.now);
    return fail(A2A_ERRORS.notTaken, "rate_limited", `At most ${COUNTERPARTY_PER_MINUTE} requests a minute with one key. Try again in ${n} seconds; nothing was filed.`, { retry_after_seconds: n });
  }
  try {
    switch (b.method) {
      case "message/send": {
        const p = SendParams.safeParse(b.params);
        if (!p.success) return fail(A2A_ERRORS.invalidParams, "invalid_params", "params: { message: { role: user, messageId, parts: [one data part naming a skill] } }");
        const parts = p.data.message.parts, data = parts.find((x) => x.kind === "data")?.data, skill = namedSkill(data);
        if (onlyWords(parts)) return ok(sendData("invoice_status", ALL_HERE));
        // A public skill: the public endpoint's own answer, the same function (./agentPassRoutes.ts a2a).
        if (skill && (A2A_SKILLS as readonly string[]).includes(skill)) {
          const pub = A2aBody.safeParse({ jsonrpc: "2.0", id: b.id, method: "message/send", params: { message: { role: "user", messageId: p.data.message.messageId, ...(p.data.message.taskId === undefined ? {} : { taskId: p.data.message.taskId }), parts } } });
          if (!pub.success) return fail(A2A_ERRORS.invalidParams, "invalid_params", "the message does not read");
          return await publicA2a(c, pub.data, stopped);
        }
        const read = readSkill(data, COUNTERPARTY_SKILLS, ALL_HERE);
        if ("refused" in read) throw refusal(read.refused);
        const ask = { data: read.ask };
        const named = await namedTask(c, supplier, p.data.message);
        if (ask.data.skill === "invoice_status") {
          const { task_id, invoice_no } = ask.data;
          if (named && (task_id === undefined ? named.invoice_no !== invoice_no : named.id !== task_id)) return fail(A2A_ERRORS.invalidParams, "context_mismatch", CONTEXT_WORDS);
          if (named) return ok(await askedAgain(c, named));
          return ok(task_id === undefined ? await byNumber(c, supplier, invoice_no!) : await askedAgain(c, await ownTask(c, supplier, task_id)));
        }
        if (ask.data.skill === "invoice_correct") {
          if (named && named.id !== ask.data.replaces_task_id && named.message_id !== p.data.message.messageId) return fail(A2A_ERRORS.invalidParams, "context_mismatch", CONTEXT_WORDS);
          return ok(await submit(c, supplier, p.data.message.messageId, ask.data.invoice, { replaces: ask.data.replaces_task_id, reason: ask.data.reason }));
        }
        // An invoice under a task is that task's own message sent again; a new invoice is a new message, without a task.
        if (named && named.message_id !== p.data.message.messageId) return fail(A2A_ERRORS.invalidParams, "context_mismatch", CONTEXT_WORDS);
        return ok(await submit(c, supplier, p.data.message.messageId, ask.data.invoice));
      }
      case "tasks/get": {
        const q = TaskQuery.safeParse(b.params);
        if (!q.success) return fail(A2A_ERRORS.invalidParams, "invalid_params", "params: { id }");
        return ok(await askedAgain(c, await ownTask(c, supplier, q.data.id)));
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
    if (e instanceof RpcRefused) return fail(e.code, e.word, e.message, e.data);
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
    { method: "POST", path: "/v1/a2a", summary: `A supplier's agent, over A2A (Agent2Agent 0.3, JSON-RPC 2.0), with its supplier's agent key as Authorization: Bearer and no other caller. message/send with one data part naming a skill: invoice_submit { invoice: { supplier: { name (the key's supplier), iban (a test IBAN), ... }, invoice_no, issue_date, due_date, lines, ... } } files the supplier's own invoice into the company's inbox (a sandbox or pilot company; untrusted data, parsed strictly, the same checks as an e-mailed invoice; once per messageId) and answers an A2A Task; invoice_status { task_id or invoice_no }, or tasks/get { id }, answers how that invoice stands now: processing until it is paid or rejected, never whether a check held it or it waits for the CFO (amounts in integer cents from the company's record), only for the key's own supplier: another supplier's or company's task is -32001; invoice_correct { replaces_task_id, reason, invoice } sends the right invoice for one of its own tasks (the same number and currency, its payment not signed yet): the old one is then not proposed or approved until a person at the company rejects it, or the correction (409 correction_open at the engine's doors); a number sent before and still open answers already_sent with its task_id. A supplier files at most ${A2A_SUPPLIER_CAPS.perDay} a day and a quarter of the company's allowance (at most ${A2A_SUPPLIER_CAPS.perPeriod}), all suppliers together half; past a cap, the quota or the pilot it is -32000 not_taken, one fixed sentence. After a lost answer the same message again files nothing more. Any public skill of POST /v1/agents/a2a is answered too. tasks/cancel is -32002; agent/getAuthenticatedExtendedCard answers the card and whom the key speaks for. ${NO_APPROVAL} At most ${COUNTERPARTY_PER_MINUTE} requests a minute per key (-32000 rate_limited, with Retry-After).`, need: "read", run: async (c) => {
      const got = await readRpc(kit, c, 40_000);
      if ("refused" in got) return kit.json(200, got.refused);
      const out = await counterpartyA2a(c, got.ask, (t) => kit.stopped(c, t));
      const r = kit.json(200, out);
      const wait = (out.error as { data?: { retry_after_seconds?: number } } | undefined)?.data?.retry_after_seconds;
      if (wait !== undefined) r.headers.set("retry-after", String(wait));
      return r;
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
