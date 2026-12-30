// Azure Confidential Ledger over plain fetch with the managed identity's token (../managedIdentity.ts). No Azure SDK.
//   https://learn.microsoft.com/azure/confidential-ledger/data-organization (19 Oct 2026), .../limits, .../authenticate-ledger-nodes
//   (25 Nov 2026) and the REST API 2026-02-23 as @azure-rest/confidential-ledger 2.0.0-beta.1 has it; read 30 Dec 2026
//
// Whom it talks to: a ledger signs its own certificate, inside the hardware it runs in, and no public authority knows it. So the
// certificate is asked of Microsoft's identity service, whose own certificate is a public one, and a connection to the ledger is
// made with that one certificate trusted and no other. That connection too goes to a public address or nowhere, as every fetch of
// this server (../outbound.ts), which cannot be told of a certificate and so is not used for it.
//
// What it did not say is never taken for a yes. A write whose answer is lost may have been taken in: Unsure, and whoever asked
// looks in the ledger before writing again (./evidence.ts). Everything it says is parsed first, and is data.
import { connect as tcp, type BlockList, type NetConnectOpts, type Socket } from "node:net";
import { connect as tls } from "node:tls";
import { z } from "zod";
import type { TokenSource } from "../managedIdentity.js";
import { PRIVATE } from "../outbound.js";
import { COLLECTION } from "./evidenceEntry.js";
import { ledgerCertificate, Receipt } from "./evidenceReceipt.js";

/** `ca`: the one certificate to trust, in the place of the public ones. */
export type LedgerFetch = (url: string, init: RequestInit, ca?: string) => Promise<Response>;

/** The ledger or Microsoft did not answer, or not with an answer. Nothing follows from it but to ask again. */
export class LedgerAway extends Error {
  constructor(message: string, readonly status = 0) { super(message); this.name = "LedgerAway"; }
}
/** A write that may or may not have been taken in. */
export class Unsure extends LedgerAway { constructor(message: string, status = 0) { super(message, status); this.name = "Unsure"; } }
/** The ledger said no to this one request, and took nothing in. */
export class LedgerRefused extends Error {
  constructor(what: string, readonly status: number, readonly code: string) { super(`the ledger did not ${what}: it answered ${status}${code ? ` ${code}` : ""}`); this.name = "LedgerRefused"; }
}

const API = "api-version=2026-02-23";
const IDENTITY = "https://identity.confidential-ledger.core.azure.com/ledgerIdentity/";
/** What a token for it is asked for. */
export const LEDGER_AUDIENCE = "https://confidential-ledger.azure.com";
/** Azure's own rule for the name of a ledger, in small letters. */
export const LEDGER_NAME = /^[a-z][a-z0-9-]{1,33}[a-z0-9]$/;
const TX = /^\d{1,20}\.\d{1,20}$/, MAX_ANSWER = 8 * 1024 * 1024, REDIRECTS = 3;

const Tx = z.string().regex(TX);
const Page = z.discriminatedUnion("state", [
  z.object({ state: z.literal("Loading") }),
  z.object({ state: z.literal("Ready"), nextLink: z.string().max(4_096).nullish(), entries: z.array(z.object({ contents: z.string().max(65_536), collectionId: z.string().max(256), transactionId: Tx })).max(10_000) }),
]);
const Status = z.object({ state: z.string().max(40), transactionId: Tx });
const Problem = z.object({ error: z.object({ code: z.string().regex(/^\w{1,80}$/) }) });
const Named = z.object({ ledgerId: z.string().max(100), ledgerTlsCertificate: z.string().max(8_000) });

/** Where a transaction stands in the ledger: the second number only goes up. */
export const placeOf = (transaction: string): number => Number(transaction.split(".")[1]);

/** Node's fetch keeps what makes its connections under this name (../outbound.ts). */
const AGENT = Symbol.for("undici.globalDispatcher.1");
interface To { hostname: string; port?: string; protocol: string; servername?: string }

/** Node's fetch, over a connection of its own: to a public address only, and with one certificate trusted. */
export function oneCertificateFetch(blockList: BlockList = PRIVATE, connectMs = 10_000): LedgerFetch {
  let kept: { ca: string; dispatcher: object } | null = null;
  const connector = (ca: string) => (to: To, done: (e: Error | null, s: Socket | null) => void): void => {
    if (to.protocol !== "https:") { done(new Error("the ledger is asked over TLS only"), null); return; }
    const socket = tcp({ host: to.hostname, port: Number(to.port) || 443, blockList, noDelay: true, keepAlive: true } as NetConnectOpts);
    let told = false;
    const tell = (e: Error | null, s: Socket | null = null): void => { if (told) return; told = true; clearTimeout(timer); if (e) socket.destroy(); done(e, s); };
    const timer = setTimeout(() => { tell(new Error("no connection in time")); }, connectMs);
    socket.once("error", tell);
    // TLS begins on a connection that is there: on one that Node still tries over a second address it ends the whole process.
    socket.once("connect", () => {
      const s = tls({ socket, host: to.hostname, servername: to.servername || to.hostname, ca, rejectUnauthorized: true, minVersion: "TLSv1.2", ALPNProtocols: ["http/1.1"] });
      s.once("secureConnect", () => { tell(null, s); });
      s.once("error", tell);
    });
  };
  return async (url, init, ca) => {
    if (ca === undefined) return fetch(url, init);
    if (kept?.ca !== ca) {
      // Written out again from what was read: TLS would trust every certificate that stands in the text.
      const one = ledgerCertificate(ca)?.toString();
      if (one === undefined) throw new Error("what is to be trusted is not exactly one certificate of a ledger");
      await (await fetch("data:,")).arrayBuffer(); // the first fetch of a process puts the agent there; this one asks nobody
      const Agent = (globalThis as unknown as Record<symbol, { constructor: new (o: object) => object } | undefined>)[AGENT]?.constructor;
      if (Agent?.name !== "Agent") throw new Error("this version of Node does not let this server choose whose certificate it trusts");
      kept = { ca, dispatcher: new Agent({ connect: connector(one) }) };
    }
    return fetch(url, { ...init, dispatcher: kept.dispatcher } as RequestInit);
  };
}

export interface LedgerOptions {
  name: string;
  token: TokenSource;
  fetch?: LedgerFetch;
  /** Between two questions about something the ledger still loads. */
  pause?: (ms: number) => Promise<void>;
  timeoutMs?: number;
}
export interface Listed { contents: string; transaction: string }

/** The certificate Microsoft names for the ledger of this name, now. Kept for good nowhere: after a disaster it is another one. */
export async function certificateOf(name: string, call: LedgerFetch, timeoutMs = 15_000): Promise<string> {
  if (!LEDGER_NAME.test(name)) throw new Error("that is no name of a ledger");
  let r: Response;
  try { r = await call(IDENTITY + name, { redirect: "error", headers: { accept: "application/json" }, signal: AbortSignal.timeout(timeoutMs) }); } catch (e) { throw new LedgerAway(`Microsoft's identity service did not answer (${nameOf(e)})`); }
  const p = Named.safeParse(await jsonOf(r));
  if (r.status !== 200 || !p.success) throw new LedgerAway(`Microsoft's identity service named no certificate for it: ${r.status}`, r.status);
  const one = ledgerCertificate(p.data.ledgerTlsCertificate);
  if (p.data.ledgerId.toLowerCase() !== name || !one) throw new LedgerAway("Microsoft's identity service answered with something that is not this ledger's one certificate");
  return one.toString();
}

const nameOf = (e: unknown): string => { const c = (e as { cause?: { code?: unknown } }).cause?.code; return typeof c === "string" && /^\w{1,60}$/.test(c) ? c : e instanceof Error ? e.name : "unknown"; };
/** An answer's JSON; undefined for one that is too long, broken off or no JSON. */
async function jsonOf(r: Response): Promise<unknown> {
  const parts: Uint8Array[] = [];
  let n = 0;
  try {
    for await (const p of (r.body ?? []) as AsyncIterable<Uint8Array>) { n += p.byteLength; if (n > MAX_ANSWER) return undefined; parts.push(p); }
    return JSON.parse(Buffer.concat(parts).toString("utf8")) as unknown;
  } catch { return undefined; }
}

export class Ledger {
  private readonly call: LedgerFetch;
  private readonly pause: (ms: number) => Promise<void>;
  private readonly host: string;
  constructor(private readonly o: LedgerOptions, readonly certificate: string) {
    if (!LEDGER_NAME.test(o.name)) throw new Error("that is no name of a ledger");
    this.host = `${o.name}.confidential-ledger.azure.com`;
    this.call = o.fetch ?? oneCertificateFetch();
    this.pause = o.pause ?? ((ms) => new Promise((ok) => { setTimeout(ok, ms); }));
  }

  /** Asked for before anything is sent, so a write without one is known not to have happened. */
  private async bearer(): Promise<string> {
    try { return `Bearer ${await this.o.token.get()}`; } catch (e) { throw new LedgerAway(e instanceof Error ? e.message.slice(0, 200) : "there is no token for the ledger"); }
  }
  /** One request. A write goes to the node that leads, so the ledger may send it on: to another name of its own, and nowhere else. */
  private async ask(method: "GET" | "POST", path: string, authorization: string, body?: string): Promise<{ status: number; json: unknown; transaction: string | null }> {
    let url = new URL(`https://${this.host}${path}`);
    for (let sent = 0; ; sent++) {
      let r: Response;
      try {
        r = await this.call(url.href, { method, redirect: "manual", signal: AbortSignal.timeout(this.o.timeoutMs ?? 15_000), headers: { authorization, accept: "application/json", ...(body === undefined ? {} : { "content-type": "application/json" }) }, ...(body === undefined ? {} : { body }) }, this.certificate);
      } catch (e) { throw new LedgerAway(`the ledger did not answer (${nameOf(e)})`); }
      if (r.status === 307 || r.status === 308) {
        await r.body?.cancel().catch(() => undefined);
        let to: URL | null = null;
        try { to = new URL(r.headers.get("location") ?? "", url); } catch { /* said below */ }
        if (!to || to.protocol !== "https:" || to.port || to.username || to.password || !(to.hostname === this.host || to.hostname.endsWith(`.${this.host}`)) || to.pathname !== url.pathname || sent >= REDIRECTS) throw new LedgerAway("the ledger sent the question somewhere that is not its own", r.status);
        url = to;
        continue;
      }
      if (r.status === 401) this.o.token.forget();
      return { status: r.status, json: await jsonOf(r), transaction: r.headers.get("x-ms-ccf-transaction-id") };
    }
  }
  private refused(what: string, a: { status: number; json: unknown }): LedgerRefused | LedgerAway {
    const code = Problem.safeParse(a.json).data?.error.code ?? "";
    // Not let in, too much asked, or its own trouble: nothing about this one entry.
    return a.status >= 400 && a.status < 500 && ![401, 403, 408, 429].includes(a.status) ? new LedgerRefused(what, a.status, code) : new LedgerAway(`the ledger did not ${what}: it answered ${a.status}${code ? ` ${code}` : ""}`, a.status);
  }
  /** Asks until what it wants is loaded: the ledger reads what is old from its disk first, and forgets it after a minute. */
  private async loaded<T>(what: string, path: string, read: (json: unknown) => T | "loading" | null): Promise<T> {
    for (let i = 0; i < 20; i++) {
      if (i) await this.pause(500);
      const a = await this.ask("GET", path, await this.bearer());
      if (a.status !== 200) throw this.refused(what, a);
      const got = read(a.json);
      if (got === null) throw new LedgerAway(`the ledger's answer could not be read (${what})`, 200);
      if (got !== "loading") return got;
    }
    throw new LedgerAway(`the ledger was still loading (${what})`, 200);
  }

  /** Writes one entry. The transaction it became, not yet for good; Unsure when that is not known; LedgerRefused or LedgerAway when nothing was taken in. */
  async write(contents: string): Promise<string> {
    const bearer = await this.bearer();
    let a: Awaited<ReturnType<Ledger["ask"]>>;
    try { a = await this.ask("POST", `/app/transactions?${API}&collectionId=${COLLECTION}`, bearer, JSON.stringify({ contents })); } catch (e) {
      if (e instanceof LedgerAway) throw new Unsure(e.message, e.status);
      throw e;
    }
    if (a.status === 200 || a.status === 201) { if (a.transaction && TX.test(a.transaction)) return a.transaction; throw new Unsure("the ledger took an entry in and did not say as which transaction", a.status); }
    if (a.status >= 400 && a.status < 500 && a.status !== 408) throw this.refused("take the entry in", a);
    throw new Unsure(`the ledger answered ${a.status} to an entry`, a.status);
  }
  /** Whether a transaction is there for good, is still under way, or never came to be. Asked a few times: a commit takes a moment. */
  async standing(transaction: string): Promise<"committed" | "pending" | "gone"> {
    for (let i = 0; ; i++) {
      const a = await this.ask("GET", `/app/transactions/${tx(transaction)}/status?${API}`, await this.bearer()), p = Status.safeParse(a.json);
      if (a.status === 400 || a.status === 404) return "gone";
      if (a.status !== 200) throw this.refused("say how a transaction stands", a);
      if (!p.success || p.data.transactionId !== transaction) throw new LedgerAway("the ledger's answer could not be read (say how a transaction stands)", 200);
      if (p.data.state === "Committed") return "committed";
      if (p.data.state !== "Pending") return "gone";
      if (i >= 5) return "pending";
      await this.pause(500);
    }
  }
  async receipt(transaction: string): Promise<Receipt> {
    return this.loaded("give a receipt", `/app/transactions/${tx(transaction)}/receipt?${API}`, (json) => {
      if ((json as { state?: unknown } | undefined)?.state === "Loading") return "loading";
      if ((json as { state?: unknown } | undefined)?.state !== "Ready") return null;
      return Receipt.safeParse(json).data ?? null;
    });
  }
  /**
   * Every entry of the collection from this transaction on (that one included), oldest first; the whole of it, or it throws.
   * Null: the ledger has no such collection.
   */
  async list(from: string | null): Promise<Listed[] | null> {
    const first = `/app/transactions?${API}&collectionId=${COLLECTION}${from === null ? "" : `&fromTransactionId=${tx(from)}`}`, out: Listed[] = [];
    let path = first, last = -1;
    for (let pages = 0; pages < 20_000; pages++) {
      let p: Extract<z.infer<typeof Page>, { state: "Ready" }>;
      try { p = await this.loaded("list its entries", path, (json) => { const r = Page.safeParse(json); return !r.success ? null : r.data.state === "Loading" ? "loading" : r.data; }); } catch (e) {
        if (path === first && e instanceof LedgerRefused && e.status === 404) return null;
        throw e;
      }
      for (const e of p.entries) {
        if (e.collectionId !== COLLECTION || placeOf(e.transactionId) <= last) throw new LedgerAway("the ledger's list is not one of this collection in its order", 200);
        last = placeOf(e.transactionId);
        out.push({ contents: e.contents, transaction: e.transactionId });
      }
      if (!p.nextLink) return out;
      // The next page's address is the ledger's to give. Only one of this list is followed.
      let to: URL | null = null;
      try { to = new URL(p.nextLink, `https://${this.host}`); } catch { /* said below */ }
      if (to?.host !== this.host || to.protocol !== "https:" || to.pathname !== "/app/transactions" || to.searchParams.get("collectionId") !== COLLECTION) throw new LedgerAway("the ledger's list goes on somewhere that is not its own", 200);
      path = to.pathname + to.search;
    }
    throw new LedgerAway("the ledger's list has no end", 200);
  }
}
function tx(transaction: string): string { if (!TX.test(transaction)) throw new Error("that is no transaction of a ledger"); return transaction; }
