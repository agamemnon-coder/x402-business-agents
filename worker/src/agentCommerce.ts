// Agent commerce discovery for purseragent.com (21 Dec 2026): where an agent finds the site's one paid endpoint before it
// calls it. Two documents, both describing the x402 desk in ./x402.ts and nothing else:
//   /openapi.json       OpenAPI 3.1, each paid operation with x-payment-info in x402scan's shape (price, protocols x402)
//                       and its 402 response (github.com/Merit-Systems/x402scan, docs/DISCOVERY.md).
//   /.well-known/x402   x402scan's compatibility fan-out: { version: 1, resources: [...] }.
// The runtime 402 stays authoritative: these documents only point at it. Test money only: Alta testnet (chain 63825),
// 0.01 test *USDZ; no mainnet network, no live payment host. Read alongside docs/growth/agent-commerce.md, which also says
// why no MPP offer, UCP profile, ACP discovery document or AP2 agent-card extension is published.

import { CHAIN_ID, USDZ } from "../../src/metal/network.js";
import { SITE_URL } from "../../src/ui/siteUrl.js";
import { COMMON_HEADERS } from "./core.js";
import { MONEY_LABEL, NETWORK, PRICE_BASE_UNITS, STAND_IN_LABEL, X402_API_PATH, X402_PATH } from "./x402.js";

export const OPENAPI_PATH = "/openapi.json";
export const X402_DISCOVERY_PATH = "/.well-known/x402";
export const COMMERCE_PATHS: readonly string[] = [OPENAPI_PATH, X402_DISCOVERY_PATH];

// The Worker's baseline (./core.ts COMMON_HEADERS: HSTS, nosniff, no referrer, no framing, a CSP that loads nothing),
// then a public document's: the same for everyone, nothing personal, so kept five minutes and readable from any origin
// (no credentials). Surface review, 21 Dec 2026: before, these two answers carried no HSTS, CSP or framing header.
const HEADERS = {
  ...COMMON_HEADERS,
  "content-type": "application/json; charset=utf-8",
  "cache-control": "public, max-age=300",
  "access-control-allow-origin": "*",
};

/** The paid receipt, as one OpenAPI operation; /api is the same resource at the address an agent-readiness scan probes. */
function paidOperation(path: string) {
  return {
    operationId: path === X402_PATH ? "getSignedReceipt" : "getSignedReceiptAtApi",
    summary: path === X402_PATH ? "The signed receipt of Purser's Airwallex run awx-1, paid per call with x402 (test money)" : "The same signed receipt as /x402/proof, at /api (test money)",
    description: [
      "Without a payment: HTTP 402 with x402 v2 payment requirements in the PAYMENT-REQUIRED header and the body",
      `(scheme exact, network ${NETWORK} = Alta testnet, asset test *USDZ ${USDZ}, amount ${PRICE_BASE_UNITS} base units = 0.01 test *USDZ).`,
      "Send the payment in the PAYMENT-SIGNATURE header. A payment that does not accept exactly these requirements is refused (402); a",
      "reused nonce is refused (409). Testnet settlement is off by default: a signed payment is then refused (503) before anything is",
      `sent, and a local stand-in payment (payload { "standIn": "${STAND_IN_LABEL}", "nonce": "<new>" }) shows the flow; no money moves.`,
      `${MONEY_LABEL}.`,
    ].join(" "),
    tags: ["x402", "test money"],
    parameters: [{ name: "PAYMENT-SIGNATURE", in: "header", required: false, description: "A base64 x402 v2 payment payload that accepts the 402's requirements.", schema: { type: "string", maxLength: 8192 } }],
    "x-payment-info": {
      price: { mode: "fixed", currency: "USDZ", amount: "0.01" },
      protocols: [{ x402: {} }],
    },
    "x-test-money": { network: NETWORK, chain_id: CHAIN_ID, testnet: true, asset: USDZ, amount_base_units: PRICE_BASE_UNITS, label: MONEY_LABEL },
    responses: {
      "200": {
        description: "Paid (or a labelled local stand-in payment): the signed receipt, with what paid for it.",
        content: { "application/json": { schema: { type: "object", required: ["paid_with", "money", "resource"], properties: { paid_with: { type: "string" }, money: { type: "string" }, transaction: { type: "string" }, resource: { type: "object" } } } } },
      },
      "402": { description: "Payment Required: x402 v2 requirements on Alta testnet (PAYMENT-REQUIRED header and JSON body), or a payment refused with the reason." },
      "409": { description: "This payment's nonce was used already: a replay is refused." },
      "429": { description: "The day's cap of stand-in payments or testnet settlements is reached; nothing was sent." },
      "503": { description: "Testnet settlement is switched off: a signed payment is not verified or settled, and nothing was sent." },
    },
  };
}

/** /openapi.json: the site's paid agent endpoints. Purser Cloud's own API has its own document (its /v1/openapi.json). */
export function openApiDocument(origin: string) {
  return {
    openapi: "3.1.0",
    info: {
      title: "Purser: paid agent endpoints on purseragent.com (test money)",
      version: "1.0.0",
      description: `The machine-payable endpoints of Purser's public site. ${MONEY_LABEL}. Purser sells nothing here: the one paid resource is a signed proof, priced in test *USDZ to show x402 end to end. Purser Cloud's own REST API is documented separately (its /v1/openapi.json); this document covers only this site's x402 endpoints. No MPP (HTTP "Payment" authentication scheme) offer is declared: these endpoints speak x402 only.`,
      "x-guidance": `GET ${X402_PATH} (or ${X402_API_PATH}) without a payment returns 402 with x402 v2 requirements. Pay on Alta testnet (chain ${CHAIN_ID}) with the exact scheme and retry with the PAYMENT-SIGNATURE header. Settlement on the testnet is off unless the owner switched it on; a local stand-in payment shows the flow and moves nothing.`,
    },
    servers: [{ url: origin }],
    "x-service-info": {
      categories: ["data", "developer-tools"],
      docs: { homepage: `${SITE_URL}/for-agents`, llms: `${SITE_URL}/llms.txt`, apiReference: "https://github.com/agamemnon-coder/x402-business-agents/blob/main/docs/growth/agent-commerce.md" },
    },
    paths: {
      [X402_PATH]: { get: paidOperation(X402_PATH) },
      [X402_API_PATH]: { get: paidOperation(X402_API_PATH) },
    },
  };
}

/** /.well-known/x402: x402scan's fan-out list of the paid resources, on this origin. */
export function x402Discovery(origin: string) {
  return { version: 1, resources: [`${origin}${X402_PATH}`, `${origin}${X402_API_PATH}`], money: MONEY_LABEL };
}

/** The two discovery documents for GET and HEAD; null for any other request, which the Worker routes as before. */
export function agentCommerceResponse(req: Request): Response | null {
  if (req.method !== "GET" && req.method !== "HEAD") return null;
  const url = new URL(req.url);
  if (url.pathname === OPENAPI_PATH) return new Response(JSON.stringify(openApiDocument(url.origin), null, 1), { headers: HEADERS });
  if (url.pathname === X402_DISCOVERY_PATH) return new Response(JSON.stringify(x402Discovery(url.origin), null, 1), { headers: HEADERS });
  return null;
}
