// Agent commerce discovery (worker/src/agentCommerce.ts) and the x402 desk at /api (worker/src/x402.ts): /openapi.json and
// /.well-known/x402 list the paid endpoints with their status, content type and shape; /api answers the same 402 as
// /x402/proof, with requirements on Alta testnet only (no mainnet chain, no live payment host); a call without a valid
// payment is refused, and a payment spent on one path is a replay on the other. No network.
import Database from "better-sqlite3";
import { decodePaymentRequiredHeader, encodePaymentSignatureHeader } from "@x402/core/http";
import { describe, expect, it } from "vitest";
import { sqlOver } from "./support/trySign.js";
import { COMMERCE_PATHS, OPENAPI_PATH, X402_DISCOVERY_PATH, agentCommerceResponse, openApiDocument, x402Discovery } from "../worker/src/agentCommerce.js";
import { DEFAULT_PAY_TO, NETWORK, PRICE_BASE_UNITS, STAND_IN_LABEL, USDZ_EXTRA, X402Desk, X402_API_PATH, X402_PATH, X402_PATHS, isX402Path } from "../worker/src/x402.js";
import { CHAIN_ID, FACILITATOR_URL, USDZ } from "../src/metal/network.js";

const ORIGIN = "https://kit11.example";
const requirements = { scheme: "exact", network: NETWORK, asset: USDZ, amount: PRICE_BASE_UNITS, payTo: DEFAULT_PAY_TO, maxTimeoutSeconds: 60, extra: { ...USDZ_EXTRA } };
const pay = (payload: Record<string, unknown>, accepted: Record<string, unknown> = requirements) => encodePaymentSignatureHeader({ x402Version: 2, accepted, payload } as never);
const desk = () => new X402Desk(sqlOver(new Database(":memory:")));
const call = (d: X402Desk, path: string, header?: string) => d.fetch(new Request(`${ORIGIN}${path}`, { headers: header ? { "payment-signature": header } : {} }));

/** Mainnet chain ids and live payment hosts that must never appear in what this site publishes (test money only). */
const MAINNET = [/eip155:1(?!\d)/, /eip155:8453\b/, /eip155:137\b/, /eip155:10\b/, /eip155:42161\b/, /"base"/, /base-mainnet/, /solana:5eykt4/i, /api\.cdp\.coinbase\.com/, /api\.airwallex\.com/, /api\.stripe\.com/, /mainnet/i];
const noMainnet = (text: string) => { for (const re of MAINNET) expect(text, `found ${re}`).not.toMatch(re); };

describe("/openapi.json and /.well-known/x402", () => {
  it("answer GET and HEAD as JSON, open to any origin, and nothing else", async () => {
    for (const path of COMMERCE_PATHS) {
      const r = agentCommerceResponse(new Request(`${ORIGIN}${path}`))!;
      expect(r.status).toBe(200);
      expect(r.headers.get("content-type")).toBe("application/json; charset=utf-8");
      expect(r.headers.get("access-control-allow-origin")).toBe("*");
      expect(JSON.parse(await r.text())).toBeTypeOf("object");
      expect(agentCommerceResponse(new Request(`${ORIGIN}${path}`, { method: "HEAD" }))?.status).toBe(200);
      expect(agentCommerceResponse(new Request(`${ORIGIN}${path}`, { method: "POST", body: "{}" }))).toBeNull();
    }
    for (const other of ["/", "/api", "/openapi.yaml", "/.well-known/x402/x", "/.well-known/ucp", "/.well-known/acp.json"]) expect(agentCommerceResponse(new Request(`${ORIGIN}${other}`))).toBeNull();
  });

  it("/openapi.json is OpenAPI 3.1 with each paid operation's x-payment-info (x402) and 402 response, and no MPP offer", async () => {
    const doc = JSON.parse(await agentCommerceResponse(new Request(`${ORIGIN}${OPENAPI_PATH}`))!.text()) as ReturnType<typeof openApiDocument>;
    expect(doc.openapi).toBe("3.1.0");
    expect(doc.info.title).toMatch(/test money/);
    expect(doc.info.version).toBeTruthy();
    expect(doc.servers).toEqual([{ url: ORIGIN }]);
    expect(Object.keys(doc.paths).sort()).toEqual([...X402_PATHS].sort());
    for (const path of X402_PATHS) {
      const op = doc.paths[path as keyof typeof doc.paths].get;
      expect(op.responses["402"]).toBeDefined();
      expect(op["x-payment-info"]).toEqual({ price: { mode: "fixed", currency: "USDZ", amount: "0.01" }, protocols: [{ x402: {} }] });
      // An MPP offer (draft-payment-discovery: intent, method) would claim the HTTP "Payment" scheme, which these endpoints do not speak.
      expect(op["x-payment-info"]).not.toHaveProperty("offers");
      expect(op["x-payment-info"]).not.toHaveProperty("intent");
      expect(op["x-test-money"]).toEqual({ network: `eip155:${CHAIN_ID}`, chain_id: CHAIN_ID, testnet: true, asset: USDZ, amount_base_units: PRICE_BASE_UNITS, label: expect.stringMatching(/test money, Alta testnet/) });
      expect(op.description).toMatch(/no money moves/);
    }
  });

  it("/.well-known/x402 lists the two paid resources on the request's origin", async () => {
    const body = JSON.parse(await agentCommerceResponse(new Request(`${ORIGIN}${X402_DISCOVERY_PATH}`))!.text()) as ReturnType<typeof x402Discovery>;
    expect(body.version).toBe(1);
    expect(body.resources).toEqual([`${ORIGIN}${X402_PATH}`, `${ORIGIN}${X402_API_PATH}`]);
    expect(body.money).toMatch(/test money/);
  });

  it("publishes testnet only: no mainnet chain id and no live payment host in either document", async () => {
    for (const path of COMMERCE_PATHS) noMainnet(await agentCommerceResponse(new Request(`https://purseragent.com${path}`))!.text());
    // The facilitator the desk would call (only with settlement switched on) is Alta's testnet one.
    expect(FACILITATOR_URL).toMatch(/^https:\/\/x402-testnet\./);
  });
});

describe("the x402 desk at /api", () => {
  it("serves both paths and no other", () => {
    expect(X402_PATHS).toEqual(["/x402/proof", "/api"]);
    expect(isX402Path("/api")).toBe(true);
    for (const p of ["/api/", "/api/v1", "/api/state", "/x402", "/"]) expect(isX402Path(p)).toBe(false);
  });

  it("answers 402 with x402 v2 requirements on Alta testnet only, its resource being /api itself", async () => {
    const r = await call(desk(), X402_API_PATH);
    expect(r.status).toBe(402);
    expect(r.headers.get("content-type")).toBe("application/json; charset=utf-8");
    const pr = decodePaymentRequiredHeader(r.headers.get("PAYMENT-REQUIRED")!);
    expect(pr.x402Version).toBe(2);
    expect(pr.resource.url).toBe(`${ORIGIN}${X402_API_PATH}`);
    expect(pr.accepts).toEqual([requirements]);
    for (const a of pr.accepts) expect(a.network).toBe("eip155:63825");
    const body = await r.text();
    noMainnet(body);
    noMainnet(JSON.stringify(pr));
    expect(JSON.parse(body).money).toMatch(/test money, Alta testnet/);
  });

  it("refuses a call without a valid payment: none, garbage, a wrong amount, another network, another payee", async () => {
    const d = desk();
    const nonce = () => `nonce-${Math.random().toString(36).slice(2)}`;
    expect((await call(d, X402_API_PATH)).status).toBe(402);
    expect((await call(d, X402_API_PATH, "not base64 json")).status).toBe(402);
    for (const accepted of [{ ...requirements, amount: "1" }, { ...requirements, network: "eip155:8453" }, { ...requirements, payTo: "0x0000000000000000000000000000000000000bad" }]) {
      const r = await call(d, X402_API_PATH, pay({ standIn: STAND_IN_LABEL, nonce: nonce() }, accepted));
      expect(r.status).toBe(402);
      expect((await r.json() as { resource?: unknown }).resource).not.toHaveProperty("terms");
    }
    // A signed payment while testnet settlement is off (the default): refused before anything is sent.
    const signed = pay({ signature: "0xsig", authorization: { from: "0x00000000000000000000000000000000000000b1", to: DEFAULT_PAY_TO, value: PRICE_BASE_UNITS, validAfter: "0", validBefore: "9999999999", nonce: nonce() } });
    expect((await call(d, X402_API_PATH, signed)).status).toBe(503);
  });

  it("serves the receipt for a labelled stand-in payment, and a payment spent on /api is a replay on /x402/proof", async () => {
    const d = desk();
    const h = pay({ standIn: STAND_IN_LABEL, nonce: "nonce-shared-0001" });
    const ok = await call(d, X402_API_PATH, h);
    expect(ok.status).toBe(200);
    expect((await ok.json() as { paid_with: string }).paid_with).toBe(STAND_IN_LABEL);
    expect((await call(d, X402_PATH, h)).status).toBe(409);
    expect((await call(d, X402_API_PATH, h)).status).toBe(409);
  });
});
