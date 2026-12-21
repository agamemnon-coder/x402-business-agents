// GET /x402/proof: an x402 endpoint a juror can call (master-list line 107). Without a payment it answers HTTP 402 with
// x402 payment requirements (version 2, scheme "exact" on Alta testnet, 0.01 test *USDZ), labelled as test money. The
// resource is the signed receipt of the Airwallex run awx-1 (docs/runs/2026-11-07-awx-1/receipt-P-0002.json).
//
// A payment comes in the PAYMENT-SIGNATURE header and is refused unless it accepts exactly these requirements (a wrong
// amount, asset, payee or network is refused) and its nonce is new (a replay is refused). Two kinds:
//   - a local stand-in payment ({"standIn": STAND_IN_LABEL, "nonce": …}): no money moves; the answer says so. It shows
//     the protocol while testnet settlement is off, which is the default.
//   - a signed payment: only with X402_TESTNET_SETTLE set to "on" (the owner's go, through the orchestrator). It is then
//     verified and settled by Alta's facilitator (the @x402/core client Purser's sellers use), within a hard cap per
//     request and per UTC day. With the switch off it is refused before anything is sent anywhere.

import { decodePaymentSignatureHeader, encodePaymentRequiredHeader, encodePaymentResponseHeader } from "@x402/core/http";
import receipt from "../../docs/runs/2026-11-07-awx-1/receipt-P-0002.json" with { type: "json" };
import { CHAIN_ID, FACILITATOR_URL, USDZ } from "../../src/metal/network.js";
import { COMMON_HEADERS } from "./core.js";

export const X402_PATH = "/x402/proof";
/** The same paid receipt at /api, where an agent-readiness scan looks for an x402 answer. */
export const X402_API_PATH = "/api";
export const X402_PATHS: readonly string[] = [X402_PATH, X402_API_PATH];
export const isX402Path = (path: string): boolean => X402_PATHS.includes(path);
export const NETWORK = `eip155:${CHAIN_ID}`;
/** 0.01 test *USDZ, in base units (18 decimals). */
export const PRICE_BASE_UNITS = "10000000000000000";
/** Hard caps for testnet settlement: the most one request may settle, and how many may settle in one UTC day. */
export const PER_REQUEST_CAP_BASE_UNITS = 10_000_000_000_000_000n;
export const DAILY_SETTLE_CAP = 20;
/** Stand-in proofs served a UTC day; their rows are kept two days, long enough to refuse a replay (security review, 16 Nov). */
export const STAND_IN_PER_DAY = 2_000;
export const STAND_IN_LABEL = "local stand-in payment, test money, nothing moves";
export const MONEY_LABEL = "test money, Alta testnet (*USDZ); no real money";
/** The token's EIP-712 domain as Alta's scheme names it (@metalntwx/metal-pay USDZ; test/x402-endpoint.test.ts holds them equal). */
export const USDZ_EXTRA = { name: "USD Zero", version: "1", primaryType: "TransferWithAuthorization" } as const;
/** Northwind Outdoor's business account on Alta testnet (docs/demo/metal.json): the payee when no other is set. */
export const DEFAULT_PAY_TO = "0x828c7DE12cab8149AA516958433F6EEe23aEC875";

export interface Sql { exec(query: string, ...bindings: unknown[]): { toArray(): unknown[] } }

interface Requirements { scheme: string; network: string; asset: string; amount: string; payTo: string; maxTimeoutSeconds: number; extra: Record<string, unknown> }
interface Payload { x402Version: number; resource?: unknown; accepted: Requirements; payload: Record<string, unknown> }

/** What the endpoint needs of Alta's facilitator: verify, then settle (HTTPFacilitatorClient in @x402/core). */
export interface Facilitator {
  verify(p: Payload, r: Requirements): Promise<{ isValid: boolean; invalidReason?: string; payer?: string }>;
  settle(p: Payload, r: Requirements): Promise<{ success: boolean; errorReason?: string; transaction: string; network: string; payer?: string }>;
}

export interface X402Options {
  /** "on" lets signed payments settle on Alta testnet; anything else (the default) keeps settlement off. */
  settle?: string | undefined;
  payTo?: string | undefined;
  facilitator?: () => Promise<Facilitator>;
  now?: () => Date;
}

// The Worker's baseline on every answer (./core.ts COMMON_HEADERS: HSTS, nosniff, no referrer, no framing, a CSP that
// loads nothing, no store), then what x402 needs: any origin may call it (no credentials), and read its two headers.
const HEADERS = { ...COMMON_HEADERS, "access-control-allow-origin": "*", "access-control-expose-headers": "PAYMENT-REQUIRED, PAYMENT-RESPONSE" };

/** An EIP-3009 nonce as hex (0x and up to 32 bytes), any case: one value, so a case variant is the same nonce. */
const HEX_NONCE = /^0x[0-9a-f]{1,64}$/i;
/** A nonce as the table keeps it: hex in lower case (the same bytes32 in another case is a replay); anything else as sent. */
export const canonicalNonce = (nonce: string): string => (HEX_NONCE.test(nonce) ? nonce.toLowerCase() : nonce);
/** A stand-in's nonce may not have the shape of a signed payment's (0x and 32 bytes of hex): it could take a real one first. */
const SIGNED_NONCE_SHAPE = /^0x[0-9a-f]{64}$/i;
const json = (status: number, body: unknown, extra: Record<string, string> = {}) =>
  new Response(JSON.stringify(body, null, 1), { status, headers: { ...HEADERS, "content-type": "application/json; charset=utf-8", ...extra } });

/** Alta's facilitator through the client Purser's x402 sellers use; loaded only when settlement is on. */
async function metalFacilitator(): Promise<Facilitator> {
  const { HTTPFacilitatorClient } = await import("@x402/core/server");
  return new HTTPFacilitatorClient({ url: FACILITATOR_URL }) as unknown as Facilitator;
}

export class X402Desk {
  private readonly on: boolean;
  private readonly payTo: string;
  private readonly now: () => Date;
  private readonly facilitator: () => Promise<Facilitator>;

  constructor(private readonly sql: Sql, o: X402Options = {}) {
    this.on = o.settle?.trim().toLowerCase() === "on";
    this.payTo = o.payTo?.trim() || DEFAULT_PAY_TO;
    this.now = o.now ?? (() => new Date());
    this.facilitator = o.facilitator ?? metalFacilitator;
    sql.exec("CREATE TABLE IF NOT EXISTS x402_payments (nonce TEXT PRIMARY KEY, kind TEXT NOT NULL, amount TEXT NOT NULL, payer TEXT, tx TEXT, status TEXT NOT NULL, day TEXT NOT NULL, at TEXT NOT NULL)");
  }

  requirements(): Requirements {
    return { scheme: "exact", network: NETWORK, asset: USDZ, amount: PRICE_BASE_UNITS, payTo: this.payTo, maxTimeoutSeconds: 60, extra: { ...USDZ_EXTRA } };
  }

  private paymentRequired(url: string, error?: string) {
    return {
      x402Version: 2, ...(error ? { error } : {}),
      resource: { url, description: "The signed receipt of Purser's Airwallex run awx-1 (7 November 2026): the exact terms the CFO approved", mimeType: "application/json" },
      accepts: [this.requirements()],
    };
  }

  private ask(url: string, status: number, error?: string): Response {
    const pr = this.paymentRequired(url, error);
    return json(status, { ...pr, money: MONEY_LABEL, settlement: this.on ? "on: a signed payment is verified and settled by Alta's facilitator, within the caps" : "off: a signed payment is refused and nothing is sent; a local stand-in payment shows the flow", stand_in: { payload: { standIn: STAND_IN_LABEL, nonce: "<a new random string>" } } },
      { "PAYMENT-REQUIRED": encodePaymentRequiredHeader(pr as never) });
  }

  async fetch(req: Request): Promise<Response> {
    const url = new URL(req.url);
    if (!isX402Path(url.pathname)) return json(404, { error: "not found" });
    if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: { ...HEADERS, "access-control-allow-methods": "GET, HEAD", "access-control-allow-headers": "PAYMENT-SIGNATURE" } });
    if (req.method !== "GET" && req.method !== "HEAD") return json(405, { error: "method not allowed: GET" });
    const resourceUrl = `${url.origin}${url.pathname}`;
    const header = req.headers.get("payment-signature");
    if (!header) return this.ask(resourceUrl, 402);
    if (header.length > 8192) return this.ask(resourceUrl, 402, "the payment header is too long");

    let p: Payload;
    try { p = decodePaymentSignatureHeader(header) as unknown as Payload; } catch { return this.ask(resourceUrl, 402, "the payment header is not a base64 x402 payment payload"); }
    const want = this.requirements();
    const a = p?.accepted;
    if (!a || typeof p.payload !== "object" || p.payload === null) return this.ask(resourceUrl, 402, "the payment names no accepted requirements");
    if (p.x402Version !== 2) return this.ask(resourceUrl, 402, "x402Version must be 2");
    if (a.amount !== want.amount) return this.ask(resourceUrl, 402, `the amount must be exactly ${want.amount} base units (0.01 test *USDZ), not ${String(a.amount).slice(0, 40)}`);
    if (a.scheme !== want.scheme || a.network !== want.network || String(a.asset).toLowerCase() !== want.asset.toLowerCase() || String(a.payTo).toLowerCase() !== want.payTo.toLowerCase()) {
      return this.ask(resourceUrl, 402, "the payment does not accept these requirements (scheme, network, asset or payee)");
    }

    const standIn = p.payload.standIn === STAND_IN_LABEL;
    const auth = p.payload.authorization as { nonce?: unknown; value?: unknown; to?: unknown; from?: unknown } | undefined;
    const sent = standIn ? p.payload.nonce : auth?.nonce;
    if (typeof sent !== "string" || sent.length < 8 || sent.length > 100) return this.ask(resourceUrl, 402, "the payment carries no nonce of 8 to 100 characters");
    if (standIn && SIGNED_NONCE_SHAPE.test(sent)) return this.ask(resourceUrl, 402, "a stand-in payment's nonce may not have the shape of a signed payment's (0x and 64 hex digits)");
    // Surface review, 21 Dec 2026: "0xAB…" and "0xab…" are one bytes32; kept as one value, a case variant of a spent
    // nonce is a replay (409) before the facilitator is asked anything.
    const nonce = canonicalNonce(sent);
    if (this.sql.exec("SELECT 1 FROM x402_payments WHERE nonce = ?", nonce).toArray().length) return json(409, { error: "this payment was used already: a replay is refused", money: MONEY_LABEL });
    const at = this.now();
    const day = at.toISOString().slice(0, 10);

    if (standIn) {
      // Bounded storage: stand-in rows older than two days go, and a day serves at most STAND_IN_PER_DAY of them.
      this.sql.exec("DELETE FROM x402_payments WHERE kind = 'stand-in' AND day < ?", new Date(at.getTime() - 2 * 86_400_000).toISOString().slice(0, 10));
      const served = this.sql.exec("SELECT COUNT(*) AS n FROM x402_payments WHERE kind = 'stand-in' AND day = ?", day).toArray()[0] as { n: number };
      if (served.n >= STAND_IN_PER_DAY) return json(429, { error: `the day's ${STAND_IN_PER_DAY} stand-in payments are served; come back tomorrow`, money: MONEY_LABEL });
      this.sql.exec("INSERT INTO x402_payments (nonce, kind, amount, status, day, at) VALUES (?, 'stand-in', ?, 'served', ?, ?)", nonce, a.amount, day, at.toISOString());
      return json(200, { paid_with: STAND_IN_LABEL, money: MONEY_LABEL, resource: receipt },
        { "PAYMENT-RESPONSE": encodePaymentResponseHeader({ success: true, transaction: "", network: NETWORK, payer: "stand-in" } as never) });
    }

    if (!this.on) return json(503, { error: "testnet settlement is switched off: a signed payment is not verified or settled, and nothing was sent. A local stand-in payment shows the flow.", money: MONEY_LABEL });
    // The hard caps, before anything is sent: the signed amount, and the day's settled payments.
    if (typeof auth?.value !== "string" || !/^\d{1,40}$/.test(auth.value) || BigInt(auth.value) !== BigInt(want.amount) || BigInt(auth.value) > PER_REQUEST_CAP_BASE_UNITS) {
      return this.ask(resourceUrl, 402, "the signed amount is not exactly the price, or is over the cap per request");
    }
    // 'unknown': a settle that threw (a timeout) may have moved money all the same, so it counts (code review 13 Nov).
    const settledToday = this.sql.exec("SELECT COUNT(*) AS n FROM x402_payments WHERE kind = 'testnet' AND day = ? AND status IN ('settling', 'settled', 'unknown')", day).toArray()[0] as { n: number };
    if (settledToday.n >= DAILY_SETTLE_CAP) return json(429, { error: `the day's cap of ${DAILY_SETTLE_CAP} testnet settlements is reached; nothing was sent`, money: MONEY_LABEL });

    // The nonce is taken before any call, so a second copy of this payment is refused while the first one settles.
    this.sql.exec("INSERT INTO x402_payments (nonce, kind, amount, payer, status, day, at) VALUES (?, 'testnet', ?, ?, 'settling', ?, ?)", nonce, a.amount, typeof auth?.from === "string" ? auth.from.slice(0, 42) : null, day, at.toISOString());
    const f = await this.facilitator();
    const fail = (why: string) => { this.sql.exec("UPDATE x402_payments SET status = 'refused' WHERE nonce = ?", nonce); return this.ask(resourceUrl, 402, why); };
    let v: Awaited<ReturnType<Facilitator["verify"]>>;
    try { v = await f.verify(p, want); } catch (e) { return fail(`Alta's facilitator could not verify the payment: ${(e as Error).message.slice(0, 160)}`); }
    if (!v.isValid) return fail(`Alta's facilitator refused the payment: ${v.invalidReason ?? "invalid"}`);
    let s: Awaited<ReturnType<Facilitator["settle"]>>;
    try { s = await f.settle(p, want); } catch (e) {
      // No answer is not a refusal: the settlement may have gone through. It stays on the day's cap, and is not served.
      this.sql.exec("UPDATE x402_payments SET status = 'unknown' WHERE nonce = ?", nonce);
      return json(502, { error: `Alta's facilitator gave no answer on the settlement (${(e as Error).message.slice(0, 160)}): it may have settled, so it counts against the day's cap, and this payment's nonce is spent`, money: MONEY_LABEL });
    }
    if (!s.success) return fail(`Alta's facilitator did not settle the payment: ${s.errorReason ?? "unknown"}`);
    this.sql.exec("UPDATE x402_payments SET status = 'settled', tx = ? WHERE nonce = ?", s.transaction.slice(0, 80), nonce);
    return json(200, { paid_with: "Alta testnet, settled by Alta's facilitator", money: MONEY_LABEL, transaction: s.transaction, resource: receipt },
      { "PAYMENT-RESPONSE": encodePaymentResponseHeader(s as never) });
  }
}
