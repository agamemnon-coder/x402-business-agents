// The wire between a participant and the evaluator (docs/security/fraud-intel.md, "Transport"): every request and every
// answer is sealed with RFC 9180 HPKE, base mode, KEM X-Wing (0x647a: ML-KEM-768 + X25519), HKDF-SHA256, AES-256-GCM,
// the same schedule as Purser's sealed exports (src/crypto/pqenc/hpke.ts). The answer travels back under a key and nonce
// exported from the request's own HPKE context (RFC 9180 section 9.8, "Bidirectional Encryption"), so only the sender
// of that request can read it.
//
// What this buys, and what it does not: a transcript recorded on the wire today (blinded elements, evaluated elements,
// proofs, the binding to a payment) stays confidential against a future quantum computer while ML-KEM-768 OR X25519
// holds. It does NOT make the PRF post-quantum: the evaluator itself, and anyone who later holds tags, rest on discrete
// log in ristretto255 (./voprf.ts). Base mode authenticates no one: who is asking is the caller's authenticated session
// (the tenant), which the evaluator compares with the tenant sealed into the request (invariant 4).
//
// The clear header names the suite, the tenant, the purpose and the evaluator's key id; it is the AEAD's additional data
// and bound into the HPKE info, so changing any of it makes the request not open. Everything is parsed with zod first.

import { createHash } from "node:crypto";
import { z } from "zod";
import { secureRandomBytes } from "../crypto/random.js";
import { AEAD_AES_256_GCM, aeadOpen, aeadSeal, concatBytes, hpkeSuiteId, KDF_HKDF_SHA256, KEM_X_WING, keySchedule, labeledExpand, NK, NN } from "../crypto/pqenc/hpke.js";
import { X_WING } from "../crypto/pqenc/kems.js";
import { FraudIntelError } from "./errors.js";
import { PSI_SUITE, requireSuite } from "./suite.js";

const HPKE_SUITE = hpkeSuiteId(KEM_X_WING, KDF_HKDF_SHA256, AEAD_AES_256_GCM);
export const REQUEST_FORMAT = "purser.fraudintel.request/v1";
export const RESPONSE_FORMAT = "purser.fraudintel.response/v1";
export const PURPOSES = ["check", "contribute"] as const;
export type Purpose = (typeof PURPOSES)[number];
/** At most two identifiers per request: a payee's account and its supplier fingerprint. */
export const MAX_ELEMENTS = 2;

const enc = new TextEncoder();
const dec = new TextDecoder("utf-8", { fatal: true });
const b64u = (b: Uint8Array) => Buffer.from(b).toString("base64url");
const fromB64u = (s: string) => new Uint8Array(Buffer.from(s, "base64url"));
const lp = (b: Uint8Array) => { const n = new Uint8Array(4); new DataView(n.buffer).setUint32(0, b.length); return concatBytes(n, b); };

export const TenantId = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._:@-]{0,127}$/);
const B64u = (max: number) => z.string().regex(/^[A-Za-z0-9_-]*$/).max(max);
const Hex64 = z.string().regex(/^[0-9a-f]{64}$/);

const HeaderSchema = z.strictObject({
  format: z.literal(REQUEST_FORMAT),
  suite: z.literal(PSI_SUITE),
  tenant: TenantId,
  purpose: z.enum(PURPOSES),
  evaluator_kid: Hex64,
  enc: B64u(2000),
});
const WireRequestSchema = HeaderSchema.extend({ ct: B64u(4000) });
export type WireRequest = z.infer<typeof WireRequestSchema>;

/** The body of a request: which payment (or confirmed fraud case) it is for, and the blinded elements. */
export const RequestBodySchema = z.strictObject({
  request_id: z.string().regex(/^[A-Za-z0-9_-]{16,64}$/),
  /** check: the pending payment's terms_sha256; contribute: the confirmed fraud case's terms_sha256. */
  binding: Hex64,
  elements: z.array(B64u(64)).min(1).max(MAX_ELEMENTS),
});
export type RequestBody = z.infer<typeof RequestBodySchema>;

export const ResponseBodySchema = z.discriminatedUnion("ok", [
  z.strictObject({ ok: z.literal(true), request_id: z.string().max(64), evaluated: z.array(B64u(64)).min(1).max(MAX_ELEMENTS), proof: B64u(128) }),
  z.strictObject({ ok: z.literal(false), request_id: z.string().max(64), code: z.string().max(40), reason: z.string().max(600) }),
]);
export type ResponseBody = z.infer<typeof ResponseBodySchema>;
const WireResponseSchema = z.strictObject({ format: z.literal(RESPONSE_FORMAT), ct: B64u(4000) });

/** What a participant pins of the evaluator: its X-Wing key, its OPRF public key and the id over both. */
export interface EvaluatorPublic { kid: string; xwingPublicKey: Uint8Array; oprfPublicKey: Uint8Array }

/** The key id over both public keys: a client pins it, and a request names it. */
export function evaluatorKid(xwingPublicKey: Uint8Array, oprfPublicKey: Uint8Array): string {
  return createHash("sha256").update(concatBytes(enc.encode("purser.fraudintel/evaluator-kid/v1\n"), lp(xwingPublicKey), lp(oprfPublicKey))).digest("hex");
}

function headerBytes(h: z.infer<typeof HeaderSchema>): Uint8Array {
  return enc.encode(JSON.stringify({ format: h.format, suite: h.suite, tenant: h.tenant, purpose: h.purpose, evaluator_kid: h.evaluator_kid, enc: h.enc }));
}
function info(h: z.infer<typeof HeaderSchema>, xwingPublicKey: Uint8Array): Uint8Array {
  return concatBytes(enc.encode("purser.fraudintel/request/v1"), ...[h.suite, h.tenant, h.purpose, h.evaluator_kid].map((f) => lp(enc.encode(f))), lp(createHash("sha256").update(xwingPublicKey).digest()));
}
/** RFC 9180 Context.Export: LabeledExpand(exporter_secret, "sec", exporter_context, L). */
const exportSecret = (exporterSecret: Uint8Array, ctx: string, len: number) => labeledExpand(HPKE_SUITE, exporterSecret, "sec", enc.encode(ctx), len);
function responseKeys(exporterSecret: Uint8Array): { key: Uint8Array; nonce: Uint8Array } {
  return { key: exportSecret(exporterSecret, "purser.fraudintel/response key", NK), nonce: exportSecret(exporterSecret, "purser.fraudintel/response nonce", NN) };
}
const RESPONSE_AAD = enc.encode(RESPONSE_FORMAT);

/** The client side: a sealed request, and the key to open its answer with (kept by the client only). */
export function sealRequest(to: EvaluatorPublic, tenant: string, purpose: Purpose, body: RequestBody): { wire: string; open(answer: string): ResponseBody } {
  requireSuite();
  if (!TenantId.safeParse(tenant).success) throw new FraudIntelError("malformed", "the tenant id is not a tenant id");
  const checked = RequestBodySchema.parse(body);
  if (evaluatorKid(to.xwingPublicKey, to.oprfPublicKey) !== to.kid) throw new FraudIntelError("malformed", "the evaluator's key id does not match its keys");
  const { enc: kemCt, sharedSecret } = X_WING.encap(to.xwingPublicKey, secureRandomBytes(X_WING.encapRandomBytes));
  const h = { format: REQUEST_FORMAT, suite: PSI_SUITE, tenant, purpose, evaluator_kid: to.kid, enc: b64u(kemCt) } as const;
  const ks = keySchedule(HPKE_SUITE, sharedSecret, info(h, to.xwingPublicKey));
  const ct = aeadSeal(ks.key, ks.baseNonce, headerBytes(h), enc.encode(JSON.stringify(checked)));
  const rk = responseKeys(ks.exporterSecret);
  return {
    wire: JSON.stringify({ ...h, ct: b64u(ct) }),
    open(answer: string): ResponseBody {
      requireSuite();
      let parsed: z.infer<typeof WireResponseSchema>;
      try { parsed = WireResponseSchema.parse(JSON.parse(answer)); } catch { throw new FraudIntelError("malformed", "the evaluator's answer is not a sealed response"); }
      const plain = aeadOpen(rk.key, rk.nonce, RESPONSE_AAD, fromB64u(parsed.ct));
      if (!plain) throw new FraudIntelError("decrypt_failed", "the answer does not open with this request's key (changed in transit, or an answer to another request)");
      const r = ResponseBodySchema.parse(JSON.parse(dec.decode(plain)));
      if (r.request_id !== checked.request_id) throw new FraudIntelError("malformed", "the answer is to another request");
      return r;
    },
  };
}

/**
 * The evaluator side: opens a request with its X-Wing secret, refusing one whose sealed tenant is not the caller's
 * authenticated tenant, or that names another key. Answers with seal(body), under the request's own exported key.
 */
export function openRequest(wire: string, keys: { kid: string; xwingPublicKey: Uint8Array; xwingSecretKey: Uint8Array }, authenticatedTenant: string): { tenant: string; purpose: Purpose; body: RequestBody; seal(r: ResponseBody): string } {
  requireSuite();
  let w: WireRequest;
  try { w = WireRequestSchema.parse(JSON.parse(wire)); } catch { throw new FraudIntelError("malformed", "not a sealed fraud-intelligence request of this suite"); }
  // Invariant 4: the tenant the caller authenticated as is the only one a request may be for.
  if (w.tenant !== authenticatedTenant) throw new FraudIntelError("tenant_mismatch", "the request is sealed for another tenant than the caller's session: refused");
  if (w.evaluator_kid !== keys.kid) throw new FraudIntelError("malformed", "the request is sealed to another evaluator key");
  const h = { format: w.format, suite: w.suite, tenant: w.tenant, purpose: w.purpose, evaluator_kid: w.evaluator_kid, enc: w.enc };
  let shared: Uint8Array;
  try { shared = X_WING.decap(fromB64u(w.enc), keys.xwingSecretKey, keys.xwingPublicKey); } catch { throw new FraudIntelError("malformed", "the KEM ciphertext is not X-Wing's"); }
  const ks = keySchedule(HPKE_SUITE, shared, info(h, keys.xwingPublicKey));
  const plain = aeadOpen(ks.key, ks.baseNonce, headerBytes(h), fromB64u(w.ct));
  if (!plain) throw new FraudIntelError("decrypt_failed", "the request does not open (changed in transit, or sealed to another key)");
  let body: RequestBody;
  try { body = RequestBodySchema.parse(JSON.parse(dec.decode(plain))); } catch { throw new FraudIntelError("malformed", "the request's body is not a fraud-intelligence request"); }
  const rk = responseKeys(ks.exporterSecret);
  // One answer per request: the exported key and nonce are this request's alone, and a second answer would reuse them.
  let answered = false;
  return {
    tenant: w.tenant, purpose: w.purpose, body,
    seal(r: ResponseBody): string {
      if (answered) throw new FraudIntelError("malformed", "a request is answered once");
      answered = true;
      return JSON.stringify({ format: RESPONSE_FORMAT, ct: b64u(aeadSeal(rk.key, rk.nonce, RESPONSE_AAD, enc.encode(JSON.stringify(ResponseBodySchema.parse(r))))) });
    },
  };
}

export { b64u, fromB64u };
