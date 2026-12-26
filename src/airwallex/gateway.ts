// The Airwallex gateway, Purser Cloud's side (the contract both Workers import is ./gatewayRules.ts): the same
// call(method, path, body, query) as src/airwallex/client.ts, over the service binding to kit11's AwxGateway entrypoint.
import { AirwallexAmbiguous, AirwallexError } from "./client.js";
import type { CompanyKey, PaymentProof } from "./gatewayProof.js";
import { gatewayCheck, GatewayRefused, type GatewayAnswer, type GatewayRequest, type GatewayRule } from "./gatewayRules.js";

export * from "./gatewayRules.js";

/** What the Cloud holds: the service binding's named entrypoint. */
export interface GatewayPort {
  call(r: GatewayRequest): Promise<GatewayAnswer>;
  /** Makes a company's approval keys known (./gatewayProof.ts CompanyKey): why not, or null. A gateway from before it has none. */
  keys?(a: { company: string; keys: CompanyKey[] }): Promise<string | null>;
  /** The number of the company's highest checkpoint the gateway saw, or null (worker/src/awxHead.ts). */
  record?(company: string): Promise<number | null>;
  /** A named platform admin accepts the company's new line after a restore: the number given must be the one kept. Why not, or null. */
  acceptRecord?(a: { company: string; kept: number; by: string; reason: string }): Promise<string | null>;
}

/** The gateway gives Airwallex 20 s, and may sign in first (worker/src/awxGateway.ts): it has nearly always answered before this. A money call that takes longer is looked up, as a lost answer is. */
export const GATEWAY_TIMEOUT_MS = 60_000;

/** The answer, or an error once `ms` have gone by. */
function inTime<T>(answer: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((ok, no) => {
    const timer = setTimeout(() => no(new Error(`the gateway did not answer within ${Math.round(ms / 1000)} s`)), ms);
    answer.then(ok, no).finally(() => clearTimeout(timer));
  });
}

/**
 * The Cloud's side: the call of src/airwallex/client.ts over the gateway. A refusal is an AirwallexError (Airwallex's
 * code, its HTTP status); a POST without an answer is AirwallexAmbiguous (looked up by request_id, never resent blind).
 * `onBehalfOf` is null: the gateway acts for Purser's sandbox account only.
 * No answer in `timeoutMs` is no answer: a payment's queue never waits for good, and an answer that comes later is found
 * where every lost one is, by the request_id at the bank.
 * `proofFor`: what a money call shows the gateway (./gatewayProof.ts), read from the company's ledger.
 */
export function gatewayApi(port: GatewayPort, onCall?: (r: GatewayRequest, rule: GatewayRule) => void, proofFor?: (r: GatewayRequest) => PaymentProof | null, timeoutMs = GATEWAY_TIMEOUT_MS) {
  return {
    onBehalfOf: null as string | null,
    async call<T>(method: "GET" | "POST", path: string, body?: unknown, query?: Record<string, string>): Promise<T> {
      const req: GatewayRequest = { method, path, ...(body === undefined ? {} : { body }), ...(query ? { query } : {}) };
      const checked = gatewayCheck(req);
      if ("refused" in checked) throw new GatewayRefused(checked.refused);
      onCall?.(req, checked.rule);
      if (checked.rule.kind === "money") { const proof = proofFor?.(req); if (proof) req.proof = proof; }
      let a: GatewayAnswer;
      try {
        a = await inTime(port.call(req), timeoutMs);
      } catch (e) {
        if (method === "POST") throw new AirwallexAmbiguous(path, e);
        throw e;
      }
      if (a.ok) return a.json as T;
      if (a.refused) throw new GatewayRefused(a.refused);
      if (a.ambiguous && method === "POST") throw new AirwallexAmbiguous(path, new Error(`no answer (HTTP ${a.status})`));
      throw new AirwallexError(a.status, a.code ?? undefined, { code: a.code }, path, { traceId: a.trace_id });
    },
  };
}
