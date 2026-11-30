// Purser's TypeScript client (sdk/typescript/README.md): read the books, propose an invoice's payment, read a proposal's
// status. No dependency: the platform's fetch. Its operations are those of openapi/purser.yaml (test/sdk-typescript.test.ts
// checks every one against the document).
//
// What it cannot do, on purpose: approve. Approving a payment is a signed-in person's passkey over the exact terms, in
// Purser Cloud; the API refuses every key there, and this client has no method for it.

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
} as const;
export type OperationId = keyof typeof OPERATIONS;

/**
 * An answer that was not 2xx (the API's sentence for a person and its stable code for a program), or a 2xx answer the
 * client cannot use: not_json, or repeated_cursor and repeated_page while paging (invoices()).
 */
export class PurserError extends Error {
  constructor(readonly status: number, readonly code: string, message: string) {
    super(message);
    this.name = "PurserError";
  }
}

/** This client's version, sent in its User-Agent (purser-client/<version>); the package's own (test/sdk-typescript.test.ts). */
export const VERSION = "1.6.0";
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
  }

  /** A client from PURSER_BASE_URL (or PURSER_URL) and PURSER_API_KEY (the platform's environment, where it has one). */
  static fromEnv(env: Record<string, string | undefined> = platformEnv()): Purser {
    return new Purser({ baseUrl: env.PURSER_BASE_URL || env.PURSER_URL || "", apiKey: env.PURSER_API_KEY ?? "" });
  }

  async #call<T>(op: OperationId, id?: string, query?: Record<string, string | number | undefined>, post: PostOptions = {}): Promise<T> {
    const [method, path] = OPERATIONS[op];
    if (path.includes("{id}") && !(id && ID.test(id))) throw new Error(`${op} needs an id like AP-0004 or P-0009`);
    const qs = new URLSearchParams(Object.entries(query ?? {}).filter((e): e is [string, string | number] => e[1] !== undefined).map(([k, v]) => [k, String(v)]));
    const search = qs.toString();
    const url = `${this.#base}${path.replace("{id}", encodeURIComponent(id ?? ""))}${search ? `?${search}` : ""}`;
    const key = method === "POST" ? (post.idempotencyKey ?? (this.#idempotencyKeys ? crypto.randomUUID() : undefined)) : undefined;
    if (key !== undefined && !/^[\x21-\x7e]{1,255}$/.test(key)) throw new Error("idempotencyKey is 1 to 255 printable characters without spaces");
    const res = await this.#send(url, method, key);
    const text = await res.text();
    let body: unknown = null;
    try { body = text ? JSON.parse(text) : null; } catch { /* not JSON: said below */ }
    if (!res.ok) {
      const e = (body ?? {}) as { error?: string; code?: string };
      throw new PurserError(res.status, e.code ?? "error", e.error ?? `HTTP ${res.status}`);
    }
    if (body === null) throw new PurserError(res.status, "not_json", "the answer was not JSON");
    return body as T;
  }

  /**
   * One request, with the timeout and the client's signal; tried again after a 429 or a 5xx, as `retries` says, when it
   * is a read or carries an Idempotency-Key (every try the same key).
   */
  async #send(url: string, method: string, idempotencyKey?: string): Promise<Response> {
    const tries = method === "GET" || idempotencyKey !== undefined ? this.#retries + 1 : 1;
    for (let attempt = 1; ; attempt++) {
      this.#signal?.throwIfAborted();
      const signals = [this.#signal, this.#timeoutMs ? AbortSignal.timeout(this.#timeoutMs) : undefined].filter((x): x is AbortSignal => x !== undefined);
      const res = await this.#fetch(url, {
        method,
        headers: { authorization: `Bearer ${this.#key}`, accept: "application/json", "user-agent": USER_AGENT, ...(idempotencyKey !== undefined ? { "idempotency-key": idempotencyKey } : {}) },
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
