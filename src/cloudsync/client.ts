// The runner's side of Purser Cloud (cloud/): it pushes what this ledger records (suppliers, payables invoices with
// their documents, payments, the transactions register, ledger entries, the audit log, the authority map, the compliance
// evidence in short) and pulls the e-mail the cloud received for this company,
// filing it through the inbox. Purser Cloud moves no real money. Its hands-on deployment runs the engine on test money
// and a simulated bank. Passkeys are never pushed: people
// enrol their passkey in the cloud itself, with an enrolment an owner starts (docs/cloud.md).
// The API key comes from the environment (PURSER_CLOUD_KEY), never from code, git or a log.

import { createHash } from "node:crypto";
import { accountMark, isMarked } from "../db/accountMark.js";
import type { DB } from "../db/open.js";
import { billOfPayout } from "../ap/bill.js";
import { goesUpAs, type PayoutRow } from "../payouts/goesUpAs.js";
import { readDoc } from "../ap/docStore.js";
import { BANK_FILE_STATUS, ownBankWords } from "../lib/ownBankWords.js";
import { ownBankState } from "../payouts/ownBank.js";
import { openBatchOf } from "../policy/batchLines.js";
import { accountTokens, withAccountToken } from "../ap/accountToken.js";
import { strayLines } from "../ap/strayLines.js";
import { caseOf } from "../ap/caseLedger.js";
import { publicInvoice } from "../ap/public.js";
import { ledgerHistory } from "../ap/checks.js";
import { isOwnBill, ownCheckStands, ownDebit } from "../ap/ownBills.js";
import { heldBills } from "../policy/debitHold.js";
import { apInvoices } from "../ap/store.js";
import { ingestEmail, type InboxDeps } from "../ap/inbox.js";
import { scanRefusal } from "../lib/fileRefusal.js";
import { mailAuthOptions } from "../lib/mailAuth.js";
import { ledgerRows } from "../ledger/core.js";
import { syncLedger } from "../ledger/feed.js";
import { transactionRegister } from "../money/register.js";
import { health } from "../ops/health.js";
import { platformOn } from "../airwallex/platform.js";
import { storeBinding } from "../airwallex/binding.js";
import type { AuthorityMap } from "../policy/authorityMap.js";
import { isGateCode } from "../compliance/gateCodes.js";
import type { ComplianceSnapshot } from "../compliance/evidence.js";
import type { MoneyLoopSnapshot } from "../treasury/cloudSnapshot.js";
import { REQUEST_HEADER, signerFromSeedLazy, signRequest, type ChannelSigner } from "../crypto/pqChannelRequest.js";

export type Fetch = (input: string, init?: RequestInit) => Promise<Response>;

export interface CloudTarget {
  url: string;
  key: string;
  fetch?: Fetch;
  /** The runner's hybrid key (PURSER_CLOUD_CHANNEL_SEED): signs each sync request (cloud/src/syncChannel.ts). */
  channel?: ChannelSigner;
  /** How long one request may take, its answer read whole (REQUEST_TIMEOUT_MS). */
  timeoutMs?: number;
  /** Or its seed (64 hex, src/lib/cloudTokens.ts cloudTargetFromEnv): the key is derived from it on first use. */
  channelSeed?: string;
}

const derived = new WeakMap<CloudTarget, ChannelSigner>();
/**
 * The runner's proof header for one request, or none without a runner key. Framed and signed by ../crypto/pqChannelRequest.ts,
 * which holds no ML-DSA code; a key from the seed loads the library on first use: the engine's Worker bundle reaches this
 * module and carries no static post-quantum import (test/passkey-pq.test.ts).
 */
async function proofOf(t: CloudTarget, method: string, path: string, body: string | null): Promise<Record<string, string>> {
  if (!t.channel && !t.channelSeed) return {};
  let signer = t.channel ?? derived.get(t);
  if (!signer) { signer = await signerFromSeedLazy(new Uint8Array(Buffer.from(t.channelSeed!, "hex"))); derived.set(t, signer); }
  return { [REQUEST_HEADER]: signRequest({ channel: "cloud-sync", role: "runner", signer, request: { method, path, body } }) };
}


export interface CloudState { audit: { seq: number; hash: string | null }; ledger: { entry_id: number; hash: string | null }; documents: string[] }

/** For the answer; a body gets its own time on top, so 20 MB of documents pushed, or a big e-mail fetched, over a slow line (50 kB/s) still arrives. */
export const REQUEST_TIMEOUT_MS = 120_000;
const BODY_BYTES_PER_MS = 50;
/** An e-mail is 25 MB at most (cloud/src/mail.ts); a list that says more gets no more time than this. */
const MAIL_BYTES_MOST = 32 * 1024 * 1024;

/** `expects`: how many bytes the answer is known to hold. */
async function call(t: CloudTarget, method: string, path: string, body?: unknown, expects = 0): Promise<Response> {
  const f = t.fetch ?? ((i, init) => fetch(i, init));
  const text = body !== undefined ? JSON.stringify(body) : null;
  // Every route this client calls is a sync route (cloud/src/syncChannel.ts PQ_SYNC_ROUTES: the push, the state, the
  // health report, the binding and the mail), so each request carries the runner's proof over its path and query.
  const proof = await proofOf(t, method, path, text);
  const headers: Record<string, string> = { authorization: `Bearer ${t.key}`, ...(text !== null ? { "content-type": "application/json" } : {}), ...proof };
  const res = await f(`${t.url.replace(/\/$/, "")}${path}`, {
    method,
    headers,
    // A Purser Cloud that takes the request and never answers would hold the runner for good (25 Dec 2026, P09-029).
    signal: AbortSignal.timeout((t.timeoutMs ?? REQUEST_TIMEOUT_MS) + Math.ceil(((text?.length ?? 0) + expects) / BODY_BYTES_PER_MS)),
    ...(text !== null ? { body: text } : {}),
  });
  return res;
}

/** A refusal by Purser Cloud, with its code when the answer names one. */
class CloudRefused extends Error {
  constructor(message: string, readonly code: string | null) { super(message); }
}

async function ok(res: Response, what: string): Promise<unknown> {
  if (!res.ok) {
    const said = (await res.json().catch(() => ({}))) as { error?: string; code?: string };
    throw new CloudRefused(`Purser Cloud refused ${what}: ${res.status} ${said.error ?? ""}`.trim(), (res.status === 403 || said.code === "storage_full") && typeof said.code === "string" ? said.code : null);
  }
  return res.json();
}

export { call as cloudCall };
/** One call that answers JSON, refused with Purser Cloud's own words (./ended.ts). */
export const cloudJson = async (t: CloudTarget, method: "GET" | "POST", path: string, body: unknown, what: string): Promise<unknown> => ok(await call(t, method, path, body), what);

/** Purser Cloud takes in no new invoice of this company's yet (cloud/src/pilotAgreement.ts): it stands until a person records something there. */
const ownInvoicesClosed = (e: unknown): e is CloudRefused => e instanceof CloudRefused && isGateCode(e.code);
/** No room for its files: the company's own quota (413), or every company's together (503; cloud/src/storageQuota.ts), which others may have filled. */
const noRoom = (e: unknown): e is CloudRefused => e instanceof CloudRefused && e.code === "storage_full";

const has = (db: DB, table: string) => !!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(table);

/**
 * Who may pay what (src/policy/authorityMap.ts), built by the caller: the runner's push and the demo seed pass it, so
 * the cloud's engine, which feeds its own tables through batchesFor, does not carry the map's code in the Worker.
 */
export type AuthorityOf = (db: DB, now: Date) => AuthorityMap;
/** The compliance evidence in short (src/compliance/evidence.ts complianceSnapshot), built by the caller for the same reason. */
export type ComplianceOf = (db: DB, now: Date) => ComplianceSnapshot;
/** The money loop in short (src/treasury/cloudSnapshot.ts moneyLoopSnapshot): Cash & FX and Receivables in the cloud. */
export type MoneyLoopOf = (db: DB, now: Date) => MoneyLoopSnapshot;

/** Everything the cloud does not hold yet, in batches small enough for one request each. */
export function batchesFor(db: DB, state: CloudState, opts: { now?: Date; maxDocBytes?: number; authority?: AuthorityOf; compliance?: ComplianceOf; moneyLoop?: MoneyLoopOf } = {}): Record<string, unknown>[] {
  const now = (opts.now ?? new Date()).toISOString();
  const held = new Set(state.documents);
  const out: Record<string, unknown>[] = [];

  // Documents first, a few at a time (each request stays well under the cloud's limit).
  // The invoices and the log in one read of the ledger (31 Dec 2026): another program may write to it meanwhile, and a row that says what
  // became of an invoice must not go up beside that invoice as it was before. The next push has no such row any more, so whoever hears
  // from the log (cloud/src/flow.ts) would never hear it. Only read here: what comes later is in the next push, both halves of it.
  const { invoices, audit } = db.transaction(() => ({
    invoices: has(db, "ap_invoices") ? apInvoices(db) : [],
    audit: db.prepare("SELECT seq, ts, actor, event, subject, payload_json, prev_hash, row_hash FROM audit_log WHERE seq > ? ORDER BY seq").all(state.audit.seq) as Record<string, unknown>[],
  }))();
  const docs = has(db, "ap_documents") ? (db.prepare("SELECT sha256, filename, mime, path FROM ap_documents ORDER BY received_at").all() as { sha256: string; filename: string; mime: string; path: string }[]) : [];
  let chunk: { sha256: string; filename: string; mime: string; base64: string }[] = [];
  let size = 0;
  const limit = opts.maxDocBytes ?? 20_000_000;
  for (const d of docs.filter((x) => !held.has(x.sha256))) {
    const b64 = readDoc(db, d.path).toString("base64");
    if (chunk.length && size + b64.length > limit) { out.push({ documents: chunk }); chunk = []; size = 0; }
    chunk.push({ sha256: d.sha256, filename: d.filename, mime: d.mime, base64: b64 });
    size += b64.length;
  }
  if (chunk.length) out.push({ documents: chunk });

  const vendors = (db.prepare("SELECT beneficiary_id, name, iban_last4, bic, currency, method, status FROM beneficiaries ORDER BY name").all() as Record<string, string>[])
    .map((b) => ({ id: b.beneficiary_id!, name: b.name!, status: b.status!.toLowerCase(), updated_at: now, body: { name: b.name, iban_last4: b.iban_last4, bic: b.bic, currency: b.currency, method: b.method, status: b.status } }));
  // 22 Dec: an invoice whose bank file was made is signed, so the read model says that and not "waits for the CFO"
  // (src/payouts/ownBank.ts); it says paid only when the invoice itself does.
  const bankFiles = has(db, "bank_files") && has(db, "bank_statement_entries") && has(db, "bank_statement_clears");
  // 24 Dec 2026: a sandbox company's own bill goes with whether its last check still stands (src/ap/ownBills.ts).
  // And with whether its supplier collects it itself, said by it or by another copy: left out where that cannot be read.
  const anyOwn = invoices.some(isOwnBill), history = anyOwn ? ledgerHistory(db) : [];
  const debits = ((): ReturnType<typeof heldBills> | undefined => { try { return anyOwn ? heldBills(db) : []; } catch { return undefined; } })();
  // 24 Dec: a payment in a batch that waits names it, so a page or an alert leads to the batch: nobody can sign one payment of it.
  const batches = has(db, "batch_lines");
  // 1 Jan 2027: a ready bill goes with the lines of the bank's statement it may be of, so a list says "look at your bank" without asking the
  // engine bill by bill. Nothing is asked where no statement was ever read.
  const lined = bankFiles && !!db.prepare("SELECT 1 FROM bank_statement_entries LIMIT 1").get(), lines = (i: (typeof invoices)[number]) => (lined && i.status === "ready" ? strayLines(db, i) : []);
  // The account in the ledger's own form: its mark under the company's key where the ledger was converted (../db/accountMark.ts),
  // else its token under the ledger's own key (../ap/accountToken.ts). Never its plain hash.
  const marked = isMarked(db), token = invoices.length && !marked ? accountTokens(db) : () => "";
  const accountSent = (i: ReturnType<typeof publicInvoice>) =>
    marked ? { ...i, reading: { ...i.reading, account_sha256: i.reading.account_sha256 && accountMark(db, i.reading.account_sha256) } } : withAccountToken(i, token);
  const inv = invoices.map((i) => {
    const batch = batches && i.status === "waiting_cfo" && i.proposal_id ? openBatchOf(db, i.proposal_id) : null;
    const own = bankFiles && i.status === "waiting_cfo" && i.proposal_id ? ownBankState(db, i.proposal_id) : null;
    const status = own ? BANK_FILE_STATUS : i.status;
    return {
      id: i.id, vendor: i.vendor, invoice_no: i.invoice_no, due_date: i.due_date, currency: i.currency, total: i.total, status, doc_sha256: i.doc_sha256,
      // The reading masked (last four and the account's token or mark): neither the full account nor its hash leaves the runner (seam review L2).
      received_at: i.received_at, updated_at: i.updated_at, body: { ...accountSent(publicInvoice(i)), ...(batch ? { in_batch: batch } : {}), ...((c) => (c ? { case: { step: c.step, by: c.by, says: c.says } } : {}))(caseOf(db, i, "")), ...((l) => (l.length ? { unmatched_lines: l } : {}))(lines(i)), ...(isOwnBill(i) ? { own_checked: ownCheckStands(db, i, new Date(now), history), ...((d) => (d === undefined ? {} : { own_debit: d }))(ownDebit(db, i, debits)) } : {}), ...(own ? { status, status_words: ownBankWords(own, "en"), review_note: `${ownBankWords(own, "en")}: the CFO signed it, and it became a file for the company's own bank.`, own_bank: own } : {}) } as unknown as Record<string, unknown>,
    };
  });
  const billOf = billOfPayout(db, invoices);
  // A payout that the ledger closed goes up as cancelled or failed only when the record proves that the bank does not have it (src/payouts/goesUpAs.ts).
  const up = goesUpAs(db);
  const payments: { id: string; invoice_id: string | null; status: string; updated_at: string; body: Record<string, unknown> }[] = (db.prepare("SELECT request_id, transfer_id, invoice_no, amount, currency, method, fee_actual, status, updated_at, approval_sha256, failure_type, failure_reason FROM transfers ORDER BY updated_at").all() as Record<string, string | null>[])
    .map(({ approval_sha256, failure_type, failure_reason, ...p }) => {
      const status = up.as({ ...p, failure_type, failure_reason } as unknown as PayoutRow);
      const found_as = up.found(p.request_id!);
      return { id: p.request_id!, invoice_id: billOf({ invoice_no: p.invoice_no!, approval_sha256: approval_sha256! })?.id ?? null, status: status.toLowerCase(), updated_at: p.updated_at!, body: { ...p, status, ...(found_as ? { found_as } : {}) } };
    });
  // And a payout the bank has that this ledger does not know, as after it was put back to an earlier copy: its bill may have been paid. Sent also
  // once the bank failed it: the cloud keeps what it was sent before.
  for (const h of up.unknown) {
    const t = db.prepare("SELECT json_extract(terms_json, '$.invoice_no') AS no FROM proposals WHERE terms_sha256 = ?").get(h.approval_sha256) as { no: string | null } | undefined, of = t?.no ? billOf({ invoice_no: t.no, approval_sha256: h.approval_sha256 }) : undefined;
    if (of) payments.push({ id: h.request_id, invoice_id: of.id, status: h.status.toLowerCase(), updated_at: h.at, body: { request_id: h.request_id, invoice_no: t!.no, status: h.status, at_bank: h.at_bank, unknown_to_ledger: true, updated_at: h.at } });
  }
  const entries = has(db, "ledger_entries") ? ledgerRows(db).filter((e) => e.entry_id > state.ledger.entry_id) : [];
  // The transactions register, derived here from the rail tables; the cloud keeps each row versioned.
  const transactions = transactionRegister(db).rows.map((r) => ({ id: r.id, at: r.at, rail: r.rail, direction: r.direction, currency: r.currency, moved: r.moved, reconciliation: r.reconciliation, body: r as unknown as Record<string, unknown> }));

  // The authority map, as a snapshot the cloud shows on its Agents page. A ledger it cannot be read from (no policy
  // tables) sends none, and the cloud keeps the last one it had.
  let authority: AuthorityMap | null = null;
  if (opts.authority && has(db, "external_agents") && has(db, "settings")) try { authority = opts.authority(db, opts.now ?? new Date()); } catch { authority = null; }
  // The compliance evidence in short, the Company page's Compliance section. A ledger whose audit log does not verify
  // gives none (the snapshot refuses it), and the cloud keeps the last one it had.
  let compliance: ComplianceSnapshot | null = null;
  if (opts.compliance) try { compliance = opts.compliance(db, opts.now ?? new Date()); } catch { compliance = null; }
  // The money loop in short, the console's Cash & FX and Receivables. A ledger it cannot be read from sends none, and
  // the cloud keeps the last one it had.
  let moneyLoop: MoneyLoopSnapshot | null = null;
  if (opts.moneyLoop) try { moneyLoop = opts.moneyLoop(db, opts.now ?? new Date()); } catch { moneyLoop = null; }

  // The chains in order, in slices the cloud accepts; everything else rides with the first slice.
  const slices = Math.max(1, Math.ceil(entries.length / 2000), Math.ceil(audit.length / 5000), Math.ceil(transactions.length / 2000));
  for (let i = 0; i < slices; i++) {
    out.push({
      ...(i === 0 ? { vendors, invoices: inv, payments, ...(authority ? { authority_map: authority } : {}), ...(compliance ? { compliance } : {}), ...(moneyLoop ? { money_loop: moneyLoop } : {}) } : {}),
      transactions: transactions.slice(i * 2000, (i + 1) * 2000),
      ledger_entries: entries.slice(i * 2000, (i + 1) * 2000),
      audit_rows: audit.slice(i * 5000, (i + 1) * 5000),
    });
  }
  return out;
}

/**
 * Pushes everything new (with the authority map, the compliance summary and the money loop, when the caller gives their
 * builders); returns what the cloud applied, batch by batch. While the cloud takes in no new invoice of this company's
 * (docs/pilot/agreement-gate.md), or has no room for its files, its refusal ends the data only: the health report and the account binding, without which
 * nothing already signed can be paid after an hour, still go, and then the refusal is thrown.
 */
export async function pushToCloud(db: DB, t: CloudTarget, now = new Date(), authority?: AuthorityOf, compliance?: ComplianceOf, moneyLoop?: MoneyLoopOf): Promise<unknown[]> {
  // The ledger first brings in what Purser recorded since the last sync (the inbox invoices' accruals, payouts, card
  // charges): only posted entries travel, and the feed posts each source once, so this is safe to repeat (backend demo
  // of 9 November: a push right after ingest carried no accrual).
  if (has(db, "ledger_entries")) syncLedger(db, now);
  const state = (await ok(await call(t, "GET", "/v1/sync/state"), "the state request")) as CloudState;
  const results: unknown[] = [];
  let closed: CloudRefused | null = null;
  for (const b of batchesFor(db, state, { now, authority, compliance, moneyLoop })) {
    try { results.push(await ok(await call(t, "POST", "/v1/sync", b), "a push")); } catch (e) {
      if (!ownInvoicesClosed(e) && !noRoom(e)) throw e;
      closed = e;
      break;
    }
  }
  // The runner's health with every push: alert codes and severities only, never their words (they can name a supplier
  // or a proposal). The cloud shows them to the owners and sends what was raised or cleared to the company's webhook.
  const h = health(db, now);
  await ok(await call(t, "POST", "/v1/health/report", { at: now.toISOString(), status: h.status, alerts: h.alerts.map((a) => ({ code: a.code, severity: a.severity, ...(a.since ? { since: a.since } : {}) })) }), "the health report");
  await refreshBinding(db, t, now);
  if (closed) throw closed;
  return results;
}

/**
 * Purser as an Airwallex platform (red team 6): the company's binding to its own connected account, signed by Purser
 * Cloud, fetched on every sync and kept only when its signature and company check (src/airwallex/binding.ts). The
 * cloud having none (404) clears the one held. Nothing happens with the platform off.
 */
export async function refreshBinding(db: DB, t: CloudTarget, now = new Date()): Promise<"off" | "none" | "kept" | "refused"> {
  if (!platformOn()) return "off";
  const res = await call(t, "GET", "/v1/airwallex/binding");
  if (res.status === 404) { storeBinding(db, null, now); return "none"; }
  const b = (await ok(res, "the account binding")) as { binding?: unknown };
  const c = storeBinding(db, typeof b.binding === "string" ? b.binding : null, now);
  return c && (c.ok || / not active/.test(c.reason)) ? "kept" : "refused";
}

/** Files the e-mail the cloud received for this company through the inbox, and marks each one done or refused. */
export async function pullMail(db: DB, deps: InboxDeps, t: CloudTarget): Promise<{ id: string; status: "done" | "refused"; note?: string }[]> {
  // Every page of the queue (the list is paginated): mail filed here leaves the queue, so the next run starts afresh.
  const items: { id: string; size?: unknown }[] = [];
  for (let cursor: string | null = null, pages = 0; pages < 50; pages++) {
    // URLSearchParams encodes the query as the WHATWG URL parser leaves it (a ' as %27, where encodeURIComponent keeps it),
    // so the path and query the runner signs are the bytes Purser Cloud reads (4 Dec review, d).
    const query = new URLSearchParams({ limit: "200", ...(cursor ? { cursor } : {}) });
    const page = (await ok(await call(t, "GET", `/v1/mail?${query.toString()}`), "the mail list")) as { items: typeof items; next_cursor?: string | null };
    items.push(...page.items);
    cursor = page.next_cursor ?? null;
    if (!cursor) break;
  }
  const out: { id: string; status: "done" | "refused"; note?: string }[] = [];
  for (const m of items) {
    const raw = await call(t, "GET", `/v1/mail/${encodeURIComponent(m.id)}/raw`, undefined, Math.min(MAIL_BYTES_MOST, Math.max(0, Number(m.size) || 0)));
    if (!raw.ok) continue;
    // Read whole before anything is decided: a connection that breaks half way is not a message without an invoice (25 Dec
    // 2026, P09-029; it was marked refused, and the invoice in it was never filed). It stays in the queue for the next run.
    let bytes: Buffer;
    try { bytes = Buffer.from(await raw.arrayBuffer()); } catch { continue; }
    // The message's id is the start of its SHA-256 (cloud/src/mail.ts): bytes that do not make it are not that message.
    const id = /^m_([0-9a-f]{24})$/.exec(m.id);
    if (id && !createHash("sha256").update(bytes).digest("hex").startsWith(id[1]!)) continue;
    let status: "done" | "refused" = "done";
    let note: string | undefined;
    try {
      // Mail the cloud received came through Cloudflare Email Routing, which writes its SPF, DKIM and DMARC results into
      // every message: one without them is held for a person, as the cloud's own engine holds it (src/lib/mailAuth.ts).
      const results = await ingestEmail(db, deps, bytes, { cloud_mail: m.id }, "email", { mailAuth: { ...mailAuthOptions(), required: true } });
      note = results.length ? `${results.length} attachment(s) filed` : "no PDF attached";
    } catch (e) {
      // The virus check does not answer: the mail stays in the queue, for the next run.
      if (scanRefusal((e as Error).message) === "away") continue;
      status = "refused";
      note = (e as Error).message.slice(0, 300);
    }
    await ok(await call(t, "POST", `/v1/mail/${encodeURIComponent(m.id)}/done`, { status, ...(note ? { note } : {}) }), "marking mail done");
    out.push({ id: m.id, status, ...(note ? { note } : {}) });
  }
  return out;
}
