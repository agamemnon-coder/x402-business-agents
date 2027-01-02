// Purser's TypeScript client (sdk/typescript/README.md): read the books, propose an invoice's payment, read a proposal's
// status, a payment's dossier and its bank file, and back-test past invoices (shadow mode). No dependency: the platform's
// fetch. The adapters for agent frameworks (src/adapters/, subpaths of the package) are built on this client. Its operations are those of openapi/purser.yaml (test/sdk-typescript.test.ts
// checks every one against the document).
//
// What it cannot do, on purpose: approve. Approving a payment is a signed-in person's passkey over the exact terms, in
// Purser Cloud; the API refuses every key there, and this client has no method for it.

import type { ApprovalLogAnswer } from "./approval-log.js";
import type { KeyLogAnswer } from "./keylog.js";
export type { ApprovalLogAnswer } from "./approval-log.js";
export type { KeyLogAnswer } from "./keylog.js";

/** A supplier invoice as the company's records hold it (OpenAPI: Invoice). */
export interface Invoice {
  id: string;
  version: number;
  vendor?: string;
  invoice_no?: string;
  due_date?: string;
  currency?: string;
  total?: string;
  status?: string;
  [field: string]: unknown;
}
export interface InvoiceDetail extends Invoice { earlier_versions?: { version: number; replaced_at: string }[] }
export interface InvoicePage { items: Invoice[]; next_cursor: string | null }

/** Where a proposal stands (OpenAPI: Proposal.status): PENDING_APPROVAL waits for the CFO's passkey. */
export type ProposalStatus = "PENDING_APPROVAL" | "APPROVED" | "EXECUTED" | "FAILED" | "REJECTED" | "EXPIRED";
export const PROPOSAL_STATUSES: readonly ProposalStatus[] = ["PENDING_APPROVAL", "APPROVED", "EXECUTED", "FAILED", "REJECTED", "EXPIRED"];

/** A payment proposal: the exact terms the CFO's passkey signs (OpenAPI: Proposal). */
export interface Proposal {
  id: string;
  kind: string;
  /** PENDING_APPROVAL waits for the CFO; APPROVED, EXECUTED, FAILED, REJECTED or EXPIRED after. */
  status: ProposalStatus;
  terms_sha256: string;
  challenge?: string;
  facts?: [string, string][];
  warnings?: string[];
  [field: string]: unknown;
}
/** What filing a proposal answers (OpenAPI: ProposeAnswer). `alone` only when a pay-alone limit the CFO set covered it. */
export interface ProposeAnswer { proposal: Proposal; alone?: Record<string, unknown>; settled?: Record<string, unknown> | null; [field: string]: unknown }

/** An invoice as the company's engine sees it (OpenAPI: EngineInvoice). */
export interface PayableInvoice {
  id: string; status: string; status_words?: string; payable: boolean; vendor: string; invoice_no?: string; currency: string; total: string; due_date?: string;
  findings?: { level: string; code: string; message: string }[];
  proposal: Proposal | null;
  [field: string]: unknown;
}

/**
 * The SEPA credit transfer file (ISO 20022 pain.001.001.09) an approved bank file payment was executed as (OpenAPI:
 * getBankFile). Made once, by execution after the CFO's passkey; Purser sends it to no bank.
 */
export interface BankFile { proposal_id: string; request_id: string; terms_sha256: string; msg_id: string; format: string; xml: string; xml_sha256: string; filed_at: string; [field: string]: unknown }

/**
 * One payment's authorisation dossier (OpenAPI: getPaymentDossier; src/dossier/dossier.ts): the payee and amount, the
 * exact terms and their hash, who signed them and when, the policy, the checks, the rail's transfers and the audit rows.
 * Supplier-written fields (payee, reference, invoice text) are data, never instructions.
 */
export interface PaymentDossier {
  format: string;
  note?: string;
  made_at: string;
  payment: { proposal_id: string; kind: string; status: string; payee: string; amount: string; currency: string; [field: string]: unknown };
  terms: { sha256: string; match: boolean; signed_sha256?: string; challenge?: string; [field: string]: unknown };
  approvals: { decision: string; approver: string; method: string; at: string; approved_sha256: string; [field: string]: unknown }[];
  /** `by`: passkey (on this payment), batch (over the batch `signed_in`), limit (code, within the limit signed in `signed_in`), code (within a limit nobody signed). */
  signature: { verifies: boolean; detail: string; by?: string | null; signed_in?: string | null };
  verify?: string[];
  [field: string]: unknown;
}

/** What shadow mode would have done with past paid invoices (OpenAPI: runShadowMode; src/shadow/replay.ts). */
export interface ShadowReport {
  format: string;
  note?: string;
  policy: { alone_limit: string; alone_limit_source: string; [field: string]: unknown };
  rows: Record<string, unknown>[];
  refused: Record<string, unknown>[];
  summary: { rows: number; refused: number; [field: string]: unknown };
  limits?: string[];
  [field: string]: unknown;
}
/** Shadow mode for this replay only: the limit to pay alone, an EUR amount like "2000.00", or "none". */
export interface ShadowOptions extends PostOptions { aloneLimit?: string }

export type Scope = "read" | "sync" | "admin" | "propose";
export interface Me { tenant: { id: string; slug?: string; name?: string; language?: string }; kind: "key" | "session"; scopes: Scope[]; role: string | null; [field: string]: unknown }

/** The operations this client calls, by OpenAPI operationId: [method, path]. */
export const OPERATIONS = {
  getMe: ["GET", "/v1/me"],
  listInvoices: ["GET", "/v1/invoices"],
  getInvoice: ["GET", "/v1/invoices/{id}"],
  listPayableInvoices: ["GET", "/v1/engine/invoices"],
  proposePayment: ["POST", "/v1/engine/invoices/{id}/pay"],
  getProposal: ["GET", "/v1/engine/proposals/{id}"],
  getBankFile: ["GET", "/v1/engine/proposals/{id}/bank-file"],
  getPaymentDossier: ["GET", "/v1/engine/proposals/{id}/dossier"],
  runShadowMode: ["POST", "/v1/engine/shadow"],
  getKeyLog: ["GET", "/v1/engine/keylog"],
  getApprovalLog: ["GET", "/v1/engine/approval-log"],
  // Headless Purser (13 Dec 2026): an AI asks, the CFO decides. None of these approves.
  proposeHeadlessAsk: ["POST", "/v1/headless/asks"],
  listHeadlessAsks: ["GET", "/v1/headless/asks"],
  getHeadlessAsk: ["GET", "/v1/headless/asks/{id}"],
  talk: ["POST", "/v1/talk"],
  getDailyBrief: ["GET", "/v1/headless/brief"],
} as const;
export type OperationId = keyof typeof OPERATIONS;

/**
 * An answer that was not 2xx (the API's sentence for a person and its stable code for a program), or a 2xx answer the
 * client cannot use: not_json, or repeated_cursor and repeated_page while paging (invoices()).
 */
export class PurserError extends Error {
  /** retryAfter: the refused answer's Retry-After, when it had one. */
  constructor(readonly status: number, readonly code: string, message: string, readonly retryAfter: string | null = null) {
    super(message);
    this.name = "PurserError";
  }
}

/** This client's version, sent in its User-Agent (purser-client/<version>); the package's own (test/sdk-typescript.test.ts). */
export const VERSION = "2.2.0";
export const USER_AGENT = `purser-client/${VERSION}`;

export interface PurserOptions {
  /** Your Purser Cloud, like https://purser.example.com (https; http only for localhost). */
  baseUrl: string;
  /** An API key (pck_…) from the environment, never from code. read to read; read and propose to file payments. */
  apiKey: string;
  /** Another fetch (a test's, a proxy's); the platform's by default. */
  fetch?: (input: string, init?: RequestInit) => Promise<Response>;
  /** Each request (each try, when a read is tried again) is given up after this many milliseconds: 30,000 by default; 0 for none. */
  timeoutMs?: number;
  /** Aborts every request of this client, and any wait before a retry, when it fires. */
  signal?: AbortSignal;
  /**
   * How many more times a request is tried after a 429 or a 5xx answer: 2 by default, 0 for none. It waits as the
   * answer's Retry-After says (seconds or a date, at most a minute), else 0.5 s, 1 s, 2 s... with jitter. A read (GET)
   * always; a POST only when it carries an Idempotency-Key (the default), so the server files it once.
   */
  retries?: number;
  /**
   * Whether each POST carries an Idempotency-Key (a new random UUID, or the one the call gives): true by default. The
   * server answers the same key and body with the first answer for 24 hours. false: no key, and a POST is never tried again.
   */
  idempotencyKeys?: boolean;
  /**
   * The P-256 key pair this API key was bound to when an owner made it (dpop_jkt; RFC 9449): every request carries a proof
   * signed with it, and the API key alone opens nothing. Make the pair with `newDpopKey()` and keep the private half where
   * the program runs, non-extractable when the platform can store it so.
   */
  dpop?: DpopKey;
}

/** A P-256 key pair for DPoP: the private key, and the public half as it goes into each proof. */
export interface DpopKey { privateKey: CryptoKey; publicJwk: { kty: "EC"; crv: "P-256"; x: string; y: string } }
const b64u = (b: Uint8Array): string => { let s = ""; for (const x of b) s += String.fromCharCode(x); return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, ""); };
const text = (s: string) => new TextEncoder().encode(s);
const sha256 = async (s: string): Promise<string> => b64u(new Uint8Array(await crypto.subtle.digest("SHA-256", text(s))));
/** A new key pair and its thumbprint: give the thumbprint to an owner, who makes the API key with it as dpop_jkt. */
export async function newDpopKey(o: { extractable?: boolean } = {}): Promise<{ key: DpopKey; dpop_jkt: string }> {
  const pair = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, o.extractable ?? false, ["sign", "verify"]);
  const { x, y } = await crypto.subtle.exportKey("jwk", pair.publicKey) as { x: string; y: string };
  return { key: { privateKey: pair.privateKey, publicJwk: { kty: "EC", crv: "P-256", x, y } }, dpop_jkt: await sha256(JSON.stringify({ crv: "P-256", kty: "EC", x, y })) };
}
/** One proof for one request (RFC 9449 section 4.2): this method, this address without its query, now, this API key, once. */
async function dpopProof(k: DpopKey, method: string, url: string, apiKey: string): Promise<string> {
  const { kty, crv, x, y } = k.publicJwk, u = new URL(url);
  const signed = [{ typ: "dpop+jwt", alg: "ES256", jwk: { kty, crv, x, y } }, { jti: crypto.randomUUID(), htm: method, htu: `${u.origin}${u.pathname}`, iat: Math.floor(Date.now() / 1000), ath: await sha256(apiKey) }].map((v) => b64u(text(JSON.stringify(v)))).join(".");
  return `${signed}.${b64u(new Uint8Array(await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, k.privateKey, text(signed))))}`;
}

/** Per call: the Idempotency-Key to send (your own order or job id), instead of one the client makes. */
export interface PostOptions { idempotencyKey?: string }

/** Whether an answer's status is worth asking again (a read only): too many requests, or the server's fault. */
export const RETRYABLE = (status: number): boolean => status === 429 || (status >= 500 && status <= 599);

/** How long to wait before retry n (1 for the first), in milliseconds: Retry-After when usable, else backoff with jitter. */
export function retryDelay(attempt: number, retryAfter: string | null, now = Date.now(), random = Math.random): number {
  const MAX = 60_000;
  const v = retryAfter?.trim() ?? "";
  if (/^\d+$/.test(v)) return Math.min(Number(v) * 1000, MAX);
  const at = v ? Date.parse(v) : Number.NaN;
  if (!Number.isNaN(at)) return Math.min(Math.max(at - now, 0), MAX);
  const base = Math.min(500 * 2 ** (attempt - 1), 8_000);
  return Math.round(base / 2 + random() * (base / 2));
}

/** The environment where there is one (Node, Bun, Deno's process); none in a browser or a Worker without it. */
const platformEnv = (): Record<string, string | undefined> => (globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env ?? {};

export interface ListInvoicesQuery { status?: string; dueFrom?: string; dueTo?: string; limit?: number; cursor?: string }

/** A request's body other than none: its Content-Type and its text (shadow mode's CSV). */
interface RequestBody { type: string; text: string }

const LOCAL = new Set(["localhost", "127.0.0.1", "[::1]"]);
const ID = /^[A-Za-z0-9_.:-]{1,120}$/;

export class Purser {
  readonly #base: string;
  readonly #key: string;
  readonly #fetch: (input: string, init?: RequestInit) => Promise<Response>;
  readonly #timeoutMs: number;
  readonly #signal: AbortSignal | undefined;
  readonly #retries: number;
  readonly #idempotencyKeys: boolean;
  readonly #dpop: DpopKey | undefined;

  constructor(o: PurserOptions) {
    const url = new URL(o.baseUrl);
    if (url.protocol !== "https:" && !(url.protocol === "http:" && LOCAL.has(url.hostname))) throw new Error("baseUrl must be https (http only for localhost)");
    if (!o.apiKey) throw new Error("apiKey is empty: read it from the environment (PURSER_API_KEY)");
    this.#base = url.origin;
    this.#key = o.apiKey;
    this.#fetch = o.fetch ?? ((i, init) => fetch(i, init));
    const whole = (v: number | undefined, d: number, what: string) => {
      if (v === undefined) return d;
      if (!Number.isInteger(v) || v < 0) throw new Error(`${what} must be a whole number, 0 or more`);
      return v;
    };
    this.#timeoutMs = whole(o.timeoutMs, 30_000, "timeoutMs");
    this.#retries = whole(o.retries, 2, "retries");
    this.#idempotencyKeys = o.idempotencyKeys ?? true;
    this.#signal = o.signal;
    this.#dpop = o.dpop;
  }

  /** A client from PURSER_BASE_URL (or PURSER_URL) and PURSER_API_KEY (the platform's environment, where it has one). */
  static fromEnv(env: Record<string, string | undefined> = platformEnv()): Purser {
    return new Purser({ baseUrl: env.PURSER_BASE_URL || env.PURSER_URL || "", apiKey: env.PURSER_API_KEY ?? "" });
  }

  async #call<T>(op: OperationId, id?: string, query?: Record<string, string | number | undefined>, post: PostOptions = {}, body?: RequestBody): Promise<T> {
    const [method, path] = OPERATIONS[op];
    if (path.includes("{id}") && !(id && ID.test(id))) throw new Error(`${op} needs an id like AP-0004 or P-0009`);
    const qs = new URLSearchParams(Object.entries(query ?? {}).filter((e): e is [string, string | number] => e[1] !== undefined).map(([k, v]) => [k, String(v)]));
    const search = qs.toString();
    const url = `${this.#base}${path.replace("{id}", encodeURIComponent(id ?? ""))}${search ? `?${search}` : ""}`;
    const key = method === "POST" ? (post.idempotencyKey ?? (this.#idempotencyKeys ? crypto.randomUUID() : undefined)) : undefined;
    if (key !== undefined && !/^[\x21-\x7e]{1,255}$/.test(key)) throw new Error("idempotencyKey is 1 to 255 printable characters without spaces");
    const res = await this.#send(url, method, key, body);
    const text = await res.text();
    let answer: unknown = null;
    try { answer = text ? JSON.parse(text) : null; } catch { /* not JSON: said below */ }
    if (!res.ok) {
      const e = (answer ?? {}) as { error?: string; code?: string };
      throw new PurserError(res.status, e.code ?? "error", e.error ?? `HTTP ${res.status}`, res.headers.get("retry-after"));
    }
    if (answer === null) throw new PurserError(res.status, "not_json", "the answer was not JSON");
    return answer as T;
  }

  /**
   * One request, with the timeout and the client's signal; tried again after a 429 or a 5xx, as `retries` says, when it
   * is a read or carries an Idempotency-Key (every try the same key).
   */
  async #send(url: string, method: string, idempotencyKey?: string, body?: RequestBody): Promise<Response> {
    const tries = method === "GET" || idempotencyKey !== undefined ? this.#retries + 1 : 1;
    for (let attempt = 1; ; attempt++) {
      this.#signal?.throwIfAborted();
      const signals = [this.#signal, this.#timeoutMs ? AbortSignal.timeout(this.#timeoutMs) : undefined].filter((x): x is AbortSignal => x !== undefined);
      const res = await this.#fetch(url, {
        method,
        // A proof is good once, so each try has its own.
        headers: { ...(this.#dpop ? { authorization: `DPoP ${this.#key}`, dpop: await dpopProof(this.#dpop, method, url, this.#key) } : { authorization: `Bearer ${this.#key}` }), accept: "application/json", "user-agent": USER_AGENT, ...(idempotencyKey !== undefined ? { "idempotency-key": idempotencyKey } : {}), ...(body ? { "content-type": body.type } : {}) },
        ...(body ? { body: body.text } : {}),
        ...(signals.length ? { signal: signals.length === 1 ? signals[0] : AbortSignal.any(signals) } : {}),
      });
      if (attempt >= tries || !RETRYABLE(res.status)) return res;
      await res.body?.cancel().catch(() => undefined);
      await sleep(retryDelay(attempt, res.headers.get("retry-after")), this.#signal);
    }
  }

  /** Who is calling: the company and this key's scopes. */
  me(): Promise<Me> { return this.#call("getMe"); }

  /** One page of supplier invoices; next_cursor fetches the next. */
  listInvoices(q: ListInvoicesQuery = {}): Promise<InvoicePage> {
    return this.#call("listInvoices", undefined, { status: q.status, due_from: q.dueFrom, due_to: q.dueTo, limit: q.limit, cursor: q.cursor });
  }

  /**
   * Every invoice that matches, page by page. A server that hands back a cursor it gave before, or the same page again,
   * would have this read the same invoices for ever: it throws a PurserError (repeated_cursor, repeated_page) before
   * yielding that page.
   */
  async *invoices(q: Omit<ListInvoicesQuery, "cursor"> = {}): AsyncGenerator<Invoice> {
    let cursor: string | undefined;
    const seen = new Set<string>();
    let previous: string | undefined;
    do {
      const page = await this.listInvoices({ ...q, ...(cursor ? { cursor } : {}) });
      const next = page.next_cursor ?? undefined;
      if (next && seen.has(next)) throw new PurserError(200, "repeated_cursor", `the server sent the cursor ${JSON.stringify(next)} again: stopped paging so the same invoices are not read twice`);
      const items = JSON.stringify(page.items);
      if (page.items.length && items === previous) throw new PurserError(200, "repeated_page", "the server sent the same page of invoices again under a new cursor: stopped paging so they are not read twice");
      if (next) seen.add(next);
      previous = items;
      yield* page.items;
      cursor = next;
    } while (cursor);
  }

  getInvoice(id: string): Promise<InvoiceDetail> { return this.#call("getInvoice", id); }

  /** The engine's invoices: whether each can be proposed (payable) and its proposal, if one was filed. */
  async listPayableInvoices(): Promise<PayableInvoice[]> {
    return (await this.#call<{ items: PayableInvoice[] }>("listPayableInvoices")).items;
  }

  /**
   * File an invoice's payment for the CFO's approval (a key with the propose scope). Nothing is paid until the CFO signs
   * these exact terms with their passkey in Purser Cloud. A 409 PurserError says why Purser would not file it.
   */
  proposePayment(invoiceId: string, o: PostOptions = {}): Promise<ProposeAnswer> { return this.#call("proposePayment", invoiceId, undefined, o); }

  /** Where a proposal stands: PENDING_APPROVAL until the CFO's passkey, then APPROVED and EXECUTED, or REJECTED or EXPIRED. */
  async getProposal(id: string): Promise<Proposal> {
    return (await this.#call<{ proposal: Proposal }>("getProposal", id)).proposal;
  }

  /**
   * The SEPA credit transfer file (pain.001.001.09) an approved bank file payment was executed as; a 404 PurserError
   * when none was filed. The API answers it only to a signed-in CFO (its approve scope): every API key is refused with
   * 403, so this needs the CFO's own session, never an agent's key. It only reads: the file is made once, at execution.
   */
  async getBankFile(proposalId: string): Promise<BankFile> {
    return (await this.#call<{ bank_file: BankFile }>("getBankFile", proposalId)).bank_file;
  }

  /**
   * One payment's authorisation dossier, by its proposal's id or its invoice's (a read key): the exact terms and their
   * hash, who signed them and when, the policy, the checks, the transfers and the audit rows; a 404 PurserError when the
   * company holds no such payment. `npm run dossier -- --verify` in a clone checks one offline.
   */
  async getPaymentDossier(id: string): Promise<PaymentDossier> {
    return (await this.#call<{ dossier: PaymentDossier }>("getPaymentDossier", id)).dossier;
  }

  /**
   * Shadow mode, the back-test (a read key): past paid supplier invoices as CSV text (at most 2 MB; the columns:
   * docs/shadow/README.md), replayed through Purser's checks under the company's CFO policy: for each row what Purser
   * would have done and why. `aloneLimit` ("2000.00", or "none") sets the limit to pay alone for this replay only. Code
   * only: no model, no rail, nothing written. A file the API cannot read is a 400 PurserError naming the line.
   */
  async runShadowMode(csv: string, o: ShadowOptions = {}): Promise<ShadowReport> {
    if (typeof csv !== "string" || !csv.trim()) throw new Error("runShadowMode needs the CSV's text");
    const { aloneLimit, ...post } = o;
    if (aloneLimit !== undefined && aloneLimit !== "none" && !/^\d{1,9}\.\d{2}$/.test(aloneLimit)) throw new Error('aloneLimit is an amount in EUR like "2000.00", or "none"');
    return (await this.#call<{ report: ShadowReport }>("runShadowMode", undefined, { alone_limit: aloneLimit }, post, { type: "text/csv", text: csv })).report;
  }

  /**
   * The company's approver-key log (key transparency, a read key): every approval key ever enrolled, replaced or
   * revoked, the signed tree head and every entry; `from`: the size of the head you saw before (adds its consistency
   * proof); `credential`: a key whose enrolment's inclusion proof you want. Do not take the server's word for it: check
   * the answer with checkKeyLog from purser-client/keylog against the keys you pinned and the head you kept.
   */
  getKeyLog(q: { from?: number; credential?: string } = {}): Promise<KeyLogAnswer> {
    if (q.from !== undefined && !(Number.isInteger(q.from) && q.from >= 0)) throw new Error("from is the size of a tree head you saw: a whole number, 0 or more");
    return this.#call("getKeyLog", undefined, { from: q.from, credential: q.credential });
  }

  /**
   * The approval log: every decision on a payment with its opened leaf, oldest first from `after` (0 for the first), and
   * the signed head over all of them; `next` is the `after` of the next page, null at the end. Hand every page to
   * checkApprovalLog from purser-client/approval-log, with `proofs: true` so it can check each passkey signature itself.
   */
  getApprovalLog(q: { after?: number; limit?: number; proofs?: boolean } = {}): Promise<ApprovalLogAnswer> {
    for (const n of [q.after, q.limit]) if (n !== undefined && !(Number.isInteger(n) && n >= 0)) throw new Error("after and limit are whole numbers, 0 or more");
    return this.#call("getApprovalLog", undefined, { after: q.after, limit: q.limit, proofs: q.proofs ? 1 : undefined });
  }

  /**
   * Ask (a propose key): a payment `{ invoice_id }`, a supplier, a limit change, a rule in plain words or pausing an agent.
   * The answer is the ask, its terms' SHA-256 and the CFO's signing link; executed is always false. Only the CFO's
   * passkey over those exact terms turns it into anything.
   */
  async ask(kind: AskKind, terms: unknown, o: PostOptions = {}): Promise<Ask> {
    return (await this.#call<{ ask: Ask }>("proposeHeadlessAsk", undefined, undefined, o, { type: "application/json", text: JSON.stringify({ kind, terms }) })).ask;
  }
  /** One ask, by its id: where it stands (waiting, filed, rejected, expired) and, once filed, where its payment stands. */
  async getAsk(id: string): Promise<Ask> { return (await this.#call<{ ask: Ask }>("getHeadlessAsk", id)).ask; }
  /**
   * Reads an ask until it is decided: paid, rejected, expired, cancelled or failed (an ask that pays nothing: until a person filed
   * or rejected it). People decide in between, so this can take days: it gives up after `timeoutMs` (ten minutes by
   * default) with a PurserError wait_timeout, and the ask goes on waiting. It only reads; it approves nothing.
   */
  async waitForAsk(id: string, o: WaitOptions = {}): Promise<Ask> {
    const until = Date.now() + (o.timeoutMs ?? 600_000), every = Math.max(10, o.everyMs ?? 5_000);
    for (;;) {
      let wait = every;
      try {
        const a = await this.getAsk(id);
        if (a.status === "rejected" || a.status === "expired") return a;
        if (a.status === "filed" && (a.payment ? ["paid", "rejected", "expired", "cancelled", "failed"].includes(a.payment.status) : a.kind !== "payment")) return a;
      } catch (e) {
        // Too many questions, or the server's fault: ask again when it says. Anything else is the caller's to hear.
        if (!(e instanceof PurserError) || !RETRYABLE(e.status)) throw e;
        if (e.retryAfter !== null) wait = Math.max(every, retryDelay(1, e.retryAfter));
      }
      const left = until - Date.now();
      if (left <= 0) throw new PurserError(0, "wait_timeout", `the ask ${id} is not decided yet: ask again later, it goes on waiting`);
      await sleep(Math.min(wait, left), o.signal ?? this.#signal);
    }
  }
  /** The company's asks, newest first; `status` narrows them. */
  async listAsks(status?: Ask["status"]): Promise<Ask[]> { return (await this.#call<{ asks: Ask[] }>("listHeadlessAsks", undefined, { status })).asks; }
  /**
   * Talk to Purser in a sentence (English or Dutch): "what is waiting", "brief", "pay invoice AP-0004", "would €1,250 to
   * a new supplier pass?". A fixed grammar answers; an ask it makes waits for the CFO; nothing is approved or paid.
   */
  talk(message: string, o: PostOptions = {}): Promise<TalkAnswer> {
    if (typeof message !== "string" || !message.trim() || message.length > 500) throw new Error("talk needs a sentence of 1 to 500 characters");
    return this.#call("talk", undefined, undefined, o, { type: "application/json", text: JSON.stringify({ message }) });
  }
  /** The day in a few sentences, from the company's own records (test money). */
  brief(): Promise<DailyBrief> { return this.#call("getDailyBrief"); }
}

/** What an AI may ask (Headless Purser): the CFO files it and signs the exact terms with Face ID; nothing here approves. */
export type AskKind = "payment" | "supplier" | "limit_change" | "rule" | "pause_agent";
export interface Ask { id: string; kind: AskKind; status: "waiting" | "filed" | "rejected" | "expired"; terms: unknown; terms_sha256: string; executed: false; signing_link?: string; status_words?: string; payment?: AskPayment | null; [field: string]: unknown }
/** Where a filed ask's payment stands, read from the company's engine now. paid null: not known now, never "not paid". */
export interface AskPayment { proposal_id: string; status: "waiting_for_cfo" | "being_paid" | "paid" | "rejected" | "expired" | "cancelled" | "failed" | "unknown"; status_words: string; paid: boolean | null; checked_at: string }
/** How long waitForAsk waits in all, how often it reads, and a signal that stops it. */
export interface WaitOptions { timeoutMs?: number; everyMs?: number; signal?: AbortSignal }
export interface TalkAnswer { intent: string; text: string; executed: false; [field: string]: unknown }
export interface DailyBrief { date: string; text: string; lines: string[]; source: string; sandbox: true }

/**
 * Whether a webhook is from your Purser: give the raw body exactly as it came (before any JSON parsing), the
 * x-purser-signature header ("t=<seconds>,v1=<HMAC-SHA256 hex of t.body>") and your webhook's secret. False for a changed
 * byte, a header that is missing or does not read, another secret, or a time more than five minutes off. The comparison
 * takes the same time whatever differs. A true answer says who sent it, not that anything is approved or paid now: read
 * the ask or the proposal before you act, and ignore an event you had before.
 */
export async function verifyWebhook(rawBody: string | Uint8Array, signature: string | null | undefined, secret: string, o: { now?: Date; toleranceSec?: number } = {}): Promise<boolean> {
  const m = /^t=(\d{1,12}),v1=([0-9a-f]{64})$/.exec(signature ?? "");
  const now = (o.now ?? new Date()).getTime();
  if (!m || !secret || !(Math.abs(now - Number(m[1]) * 1000) <= (o.toleranceSec ?? 300) * 1000)) return false;
  const enc = new TextEncoder();
  const body = typeof rawBody === "string" ? enc.encode(rawBody) : rawBody, head = enc.encode(`${m[1]}.`);
  const signed = new Uint8Array(head.length + body.length);
  signed.set(head); signed.set(body, head.length);
  const key = await crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["verify"]);
  return crypto.subtle.verify("HMAC", key, Uint8Array.from(m[2]!.match(/../g)!, (h) => Number.parseInt(h, 16)), signed);
}

/** Waits, or rejects as soon as the signal fires. */
function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) { reject(signal.reason); return; }
    const stop = () => { clearTimeout(t); reject(signal!.reason); };
    const t = setTimeout(() => { signal?.removeEventListener("abort", stop); resolve(); }, ms);
    signal?.addEventListener("abort", stop, { once: true });
  });
}
