// A supplier's own tasks, listed (A2A 1.0 ListTasks, 3.1.4; tasks/list in 0.3's words): only those of the supplier the key is
// bound to, in its company, newest change first, by cursor. A line says no more than tasks/get says of that task one
// by one (../a2aCounterparty.ts): processing until the invoice is paid or rejected, never that it is held, in review or
// waiting for the CFO.
//
// The task's state is the company's record's, read from the engine on every answer. What is kept here
// (a2a_task_states) is only when a change was first seen: the list is ordered by it and a poll for changes asks it.
// That moment is when Purser looked, not when the company decided. Reads only: nothing is filed, approved or paid.
import { z } from "zod";
import { NO_APPROVAL, NOT_TAKEN, supplierInvoiceView, UNSURE, type SupplierStatus } from "../a2aCounterparty.js";
import { randomToken } from "../crypto.js";
import type { EngineApi, InvoiceView } from "../engine/api.js";
import type { TenantDb } from "../tenant.js";
import { A2aFault, type FrontCtx, type Supplier } from "./serve.js";
import { V1_ERRORS } from "./v1.js";

type Obj = Record<string, unknown>;
/** What these parts need of a request: the front's, and the companies' engines. */
export interface PartCtx extends FrontCtx { env: FrontCtx["env"] & { engine?: (tenantId: string) => EngineApi } }
/** A supplier's task as it is stored (../a2aCounterparty.ts writes it). */
export interface TaskRow { id: string; counterparty: string; message_id: string; skill: string; state: "filing" | "filed" | "failed"; invoice_id: string | null; invoice_no: string; doc_sha256: string; created_at: string; updated_at: string }
/** The states a supplier sees of its task: 0.3's names. */
export type SeenState = "submitted" | "working" | "completed" | "rejected" | "failed";
export interface SeenTask { row: TaskRow; invoice: InvoiceView | null; state: SeenState; since: string }

/** At most this many of a supplier's newest tasks are listed (its caps, 25 a period, are far below it for years). */
const MOST = 1000;
const STATE_OF: Record<SupplierStatus, SeenState> = { processing: "working", paid: "completed", rejected: "rejected" };

/** The invoice a task filed: by its id, or, for one whose answer was lost, by its document's own hash, as tasks/get adopts it. */
function invoiceOf(row: TaskRow, invoices: readonly InvoiceView[], byId: ReadonlyMap<string, InvoiceView>): InvoiceView | null {
  if (row.state === "filed") return byId.get(row.invoice_id ?? "") ?? null;
  const held = invoices.filter((v) => v.doc_sha256 === row.doc_sha256);
  return held.length === 1 ? held[0]! : null;
}
function stateOf(row: TaskRow, inv: InvoiceView | null): SeenState {
  if (inv) return STATE_OF[supplierInvoiceView(inv).status as SupplierStatus];
  return row.state === "failed" ? "failed" : row.state === "filing" ? "submitted" : row.invoice_id ? "working" : "rejected";
}

/**
 * Each task with its state now and since when: a state not seen before is written down with this moment. The first time,
 * the moment is the row's own (it has been so since it was filed) unless it is paid or rejected already.
 */
export async function seen(db: TenantDb, rows: readonly TaskRow[], invoices: readonly InvoiceView[], now: Date): Promise<SeenTask[]> {
  const at = now.toISOString();
  const known = new Map((await inChunks(rows.map((r) => r.id), (ids) => db.select<{ task_id: string; state: SeenState; since: string }>("a2a_task_states", { task_id: { in: ids } }))).map((k) => [k.task_id, k]));
  const out: SeenTask[] = [], byId = new Map(invoices.map((v) => [v.id, v]));
  for (const row of rows) {
    const invoice = invoiceOf(row, invoices, byId), state = stateOf(row, invoice), had = known.get(row.id);
    // The record could not be read (its invoice is not among them): what is said is "working", and nothing is written down.
    const unread = row.state === "filed" && row.invoice_id !== null && invoice === null;
    if (had?.state === state || (unread && had)) { out.push({ row, invoice, state, since: had!.since }); continue; }
    const since = !had && state !== "completed" && state !== "rejected" ? row.updated_at : at;
    if (!unread) await note(db, row, had?.state ?? null, state, since);
    out.push({ row, invoice, state, since });
  }
  return out;
}
/** One change written down, only from the state it was read in: of two readers at once, one writes and neither is wrong. */
async function note(db: TenantDb, row: TaskRow, from: SeenState | null, state: SeenState, since: string): Promise<void> {
  if (from !== null) { await db.change(db.update("a2a_task_states", { task_id: row.id, state: from }, { state, since })); return; }
  const s = db.insert("a2a_task_states", { task_id: row.id, counterparty: row.counterparty, state, since });
  await db.change({ ...s, sql: s.sql.replace(/^INSERT/, "INSERT OR IGNORE") });
}
/** D1 binds at most 100 values to a statement. */
async function inChunks<T>(ids: readonly string[], read: (some: string[]) => Promise<T[]>): Promise<T[]> {
  const out: T[] = [];
  for (let i = 0; i < ids.length; i += 80) out.push(...(await read(ids.slice(i, i + 80))));
  return out;
}

/** One task in 0.3's words, exactly as tasks/get answers it (test/a2a-tasks.test.ts holds the two equal). */
function taskView(t: SeenTask, artifacts: boolean): Obj {
  const { row, invoice } = t, hex = row.id.slice(4), contextId = `ctx_${hex}`;
  const facts = invoice ? supplierInvoiceView(invoice) : null;
  const words = facts ? `${String(facts.status_words)} ${NO_APPROVAL}`
    : t.state === "failed" ? NOT_TAKEN : t.state === "submitted" ? UNSURE
    : t.state === "rejected" ? "The company's Purser read this document and found no invoice in it; nothing waits for payment."
    : "Filed; the company's record cannot be read right now. Ask again later.";
  return {
    kind: "task", id: row.id, contextId,
    metadata: { skill: row.skill, message_id: row.message_id, created_at: row.created_at, test_money: true, approves_payments: false },
    status: { state: t.state, timestamp: t.since, message: { kind: "message", role: "agent", messageId: `msg_${randomToken(12).replace(/[^A-Za-z0-9]/g, "x")}`, taskId: row.id, contextId, parts: [{ kind: "text", text: words }] } },
    ...(facts && artifacts ? { artifacts: [{ artifactId: `inv_${hex}`, name: "invoice", description: "The invoice as the company's record has it now. Amounts are integer cents.", parts: [{ kind: "data", data: { task_id: row.id, ...facts, approval: NO_APPROVAL } }] }] } : artifacts ? { artifacts: [] } : {}),
  };
}

const ListParams = z.object({
  contextId: z.string().max(200).optional(), status: z.enum(["submitted", "working", "completed", "failed", "canceled", "input-required", "rejected", "auth-required"]).optional(),
  pageSize: z.number().int().min(1).max(100).optional(), pageToken: z.string().max(400).optional(), historyLength: z.number().int().min(0).max(100).optional(),
  statusTimestampAfter: z.iso.datetime({ offset: true }).max(40).optional(), includeArtifacts: z.boolean().optional(),
}).strict();
/** A cursor: the last line's moment and id. It names a place in the caller's own list, so another's is of no use. */
const CURSOR = /^(\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z)\|(tsk_[0-9a-f]{32})$/;
const later = (a: { since: string; id: string }, b: { since: string; id: string }): number => (a.since !== b.since ? (a.since < b.since ? 1 : -1) : a.id < b.id ? 1 : a.id > b.id ? -1 : 0);

/** All of this supplier's tasks in this company, with their states now: the one query every part reads them by. */
export async function ownTasks(c: PartCtx, who: Supplier): Promise<SeenTask[]> {
  const rows = await c.db!.select<TaskRow>("a2a_tasks", { counterparty: who.binding }, { order: ["created_at", "id"], desc: true, limit: MOST });
  if (rows.length === 0) return [];
  const engine = c.env.engine?.(who.tenantId);
  return seen(c.db!, rows, engine ? await engine.invoices() : [], c.now);
}

/** tasks/list: { tasks, nextPageToken ("" at the end), pageSize, totalSize }. */
export async function listTasks(c: PartCtx, who: Supplier, params: unknown): Promise<Obj> {
  const p = ListParams.safeParse(params);
  const cursor = p.success && p.data.pageToken ? CURSOR.exec(Buffer.from(p.data.pageToken, "base64url").toString("latin1")) : null;
  if (!p.success || (p.data.pageToken && !cursor)) throw new A2aFault(V1_ERRORS.invalidParams, "invalid_params", "params: { contextId?, status?, pageSize? (1 to 100), pageToken? (from the page before), statusTimestampAfter? (a time), includeArtifacts? }");
  const q = p.data, size = q.pageSize ?? 50;
  const after = q.statusTimestampAfter ? new Date(q.statusTimestampAfter).toISOString() : null;
  const all = (await ownTasks(c, who))
    .filter((t) => (!q.contextId || q.contextId === `ctx_${t.row.id.slice(4)}`) && (!q.status || q.status === t.state) && (after === null || t.since >= after))
    .map((t) => ({ t, since: t.since, id: t.row.id })).sort(later);
  const from = cursor ? all.filter((x) => later({ since: cursor[1]!, id: cursor[2]! }, x) < 0) : all;
  const page = from.slice(0, size), last = page.at(-1);
  return {
    tasks: page.map((x) => taskView(x.t, q.includeArtifacts === true)),
    nextPageToken: last && from.length > size ? Buffer.from(`${last.since}|${last.id}`, "latin1").toString("base64url") : "",
    pageSize: size, totalSize: all.length,
  };
}
