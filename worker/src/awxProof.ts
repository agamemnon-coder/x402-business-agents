// The gateway's own look at a money call (25 December 2026; checklist P10-008, P13-030): the signed terms and the
// passkey signature come with the call, and are checked here, in the Worker that holds the bank key, with this Worker's
// own verifier (./webauthn.ts), before the key is used. The Cloud's engine has checked the same before it calls; this is
// the second, separate check: an engine that was talked into another payee, amount or bill, or a payment above the limit
// below without a signature, stops here.
//
//   1  the terms hash to the call's approval_sha256, and the call is exactly those terms (src/airwallex/gatewayProof.ts)
//   2  a signature, when there is one: over those terms, or over the batch that holds them, by a passkey of one of our own
//      addresses, user verified (ES256, RS256 or ML-DSA: every kind the engine enrols)
//   3  without a signature: no more than ALONE_MAX a payment and ALONE_DAY a company a day; the same for what a payment
//      converts first, on the amount that is converted; a conversion on its own always needs the signature
//   4  a request_id speaks for one approval of one company, and a passkey's id for one public key, for good
//
// What it cannot see: whose passkey it is. The first key a company shows is taken as that company's (4 keeps it from
// changing), so this does not replace the engine's own check of who may approve.
import { batchRefusal, callRefusal, unitsOf, type PaymentProof, type ProofSignature } from "../../src/airwallex/gatewayProof.js";
import { canonicalJson } from "../../src/lib/canonicalJson.js";
import { approvalChallengeOf } from "../../src/lib/challengeDomain.js";
import { minorUnits } from "../../src/lib/currencyExponent.js";
import { ALONE_DAY, ALONE_MAX } from "../../src/policy/withinLimit.js";
import { verifyAssertion, type OtherKey, type PublicKeyXY } from "./webauthn.js";

/** The hosts a passkey of Purser Cloud belongs to (cloud/wrangler*.jsonc RP_ID, cloud/src/hostOrigin.ts RP_HOSTS); its origin is https on the same name. */
export const OUR_HOSTS: readonly string[] = ["app.purseragent.com", "purseragent.com", "www.purseragent.com", "purser-try.max-31b.workers.dev", "kit11.max-31b.workers.dev"];
export { ALONE_DAY, ALONE_MAX };
/** The most one proof may weigh: a batch of 50 lines fits. */
const PROOF_MAX = 256 * 1024;

export interface SeenAsk { company: string; request_id: string; approval: string; day: string; alone_cents: number; what: "transfer" | "conversion"; key: { credential_id: string; public_key: string } | null }
/** What the gateway remembers between calls (the RelayObject instance "awx-proof"): why this call contradicts it, or null and it is written down. */
export interface ProofMemory { seen(a: SeenAsk): Promise<string | null> }

type J = Record<string, unknown>;
const hex = (b: ArrayBuffer) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, "0")).join("");
const sha256 = async (s: string) => hex(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s)));
/** The hash a passkey signs for these terms: src/lib/terms.ts termsHash, without Node. */
export const hashOf = (terms: unknown): Promise<string> => sha256(canonicalJson(terms, "no-numbers"));

/** src/payouts/requestId.ts replacementRequestId, without Node (test/awx-gateway-proof.test.ts holds the two together). */
export async function replacementId(original: string): Promise<string> {
  const h = await sha256(`purser:replacement:1:${original}`);
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-5${h.slice(13, 16)}-${((parseInt(h[16]!, 16) & 3) | 8).toString(16)}${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

/** An enrolled COSE key as this Worker's verifier takes it (ES256, RS256 or ML-DSA), or null for any other kind of key. */
async function keyOf(cose: string): Promise<PublicKeyXY | OtherKey | null> {
  const { isoBase64URL, isoCBOR } = await import("@simplewebauthn/server/helpers");
  const bytes = new Uint8Array(isoBase64URL.toBuffer(cose)), k = isoCBOR.decodeFirst<Map<number, unknown>>(bytes);
  const b64 = (v: Uint8Array) => isoBase64URL.fromBuffer(new Uint8Array(v)), kty = k.get(1), alg = k.get(3);
  if (kty === 2 && alg === -7 && k.get(-1) === 1) {
    const x = k.get(-2), y = k.get(-3);
    return x instanceof Uint8Array && y instanceof Uint8Array ? { x: b64(x), y: b64(y) } : null;
  }
  if (kty === 3 && alg === -257) {
    const n = k.get(-1), e = k.get(-2);
    if (!(n instanceof Uint8Array) || !(e instanceof Uint8Array)) return null;
    const rsa = { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" };
    return { cose: bytes, holds: async (sig, signed) => crypto.subtle.verify(rsa, await crypto.subtle.importKey("jwk", { kty: "RSA", n: b64(n), e: b64(e), ext: true }, rsa, false, ["verify"]), sig, signed) };
  }
  if (kty === 7) {
    const { loadPasskeyMlDsa, mlDsaKeyOf, mlDsaVerifies } = await import("../../src/passkey/mlDsa.js");
    const ml = mlDsaKeyOf(k);
    return ml instanceof Error ? null : { cose: null, holds: async (sig, signed) => await loadPasskeyMlDsa() && mlDsaVerifies(ml, signed, sig) };
  }
  return null;
}

async function signatureRefusal(s: ProofSignature, approval: string, hosts: readonly string[]): Promise<string | null> {
  if (s.batch) {
    if (await hashOf(s.batch) !== s.terms_sha256) return "the batch's terms are not the signed ones";
    const lines = (Array.isArray(s.batch.lines) ? s.batch.lines : []) as J[];
    if (approval !== s.terms_sha256 && !lines.some((l) => l && l.terms_sha256 === approval)) return "the signed batch does not hold this payment";
  } else if (s.terms_sha256 !== approval) return "the signature is over other terms";
  const k = s.key;
  if (!hosts.includes(k.rp_id) || k.origin !== `https://${k.rp_id}`) return "the passkey belongs to another address";
  const key = await keyOf(k.public_key);
  if (!key) return "the gateway cannot check this kind of passkey";
  const v = await verifyAssertion(s.assertion, key, { challenge: await approvalChallengeOf(s.terms_sha256), origin: k.origin, rpId: k.rp_id, lastCounter: 0, confirmed: true });
  return v.ok ? null : `the passkey signature does not hold (${v.why})`;
}

/** How many hundredths an amount without a signature counts for; what cannot be read counts as too much. */
const hundredths = (amount: unknown, currency: unknown): number => {
  const u = unitsOf(amount, currency);
  return u === null ? Infinity : Math.round(u * 100 / 10 ** (minorUnits(String(currency)) ?? 2));
};

export interface BatchAtBank { metadata?: { approval_sha256?: unknown } | null; items: unknown }

/** Why the proof does not carry this call, or null. Never throws; anything that cannot be read is a refusal. */
export async function proofRefusal(r: { path: string; body?: unknown }, proof: PaymentProof, o: { memory: ProofMemory; now: Date; batchAtBank: () => Promise<BatchAtBank>; hosts?: readonly string[] }): Promise<string | null> {
  try {
    if (JSON.stringify(proof).length > PROOF_MAX) return "the proof is too large";
    if (!/^[A-Za-z0-9_-]{1,80}$/.test(proof.company)) return "the proof names no company";
    const own = await hashOf(proof.terms), submit = /^\/batch_transfers\/([^/]+)\/submit$/.exec(r.path);
    let approval: string, requestId: string;
    if (submit) {
      const lines = (Array.isArray(proof.terms.lines) ? proof.terms.lines : []) as { terms?: J; terms_sha256?: string }[];
      for (const l of lines) if (await hashOf(l.terms) !== l.terms_sha256) return "a line of the batch is not what its hash says";
      const at = await o.batchAtBank();
      if (at.metadata?.approval_sha256 !== own) return "the batch at the bank does not carry the signed hash";
      const next = new Map<string, string>();
      for (const l of lines) next.set(String(l.terms?.transfer_request_id), await replacementId(String(l.terms?.transfer_request_id)));
      const no = batchRefusal(at.items, proof.terms, (id) => next.get(id) ?? "");
      if (no) return no;
      if (!proof.signature) return "a batch needs the passkey signature";
      approval = own; requestId = submit[1]!;
    } else {
      const b = (r.body ?? {}) as J;
      approval = String((b.metadata as J | undefined)?.approval_sha256); requestId = String(b.request_id);
      if (approval !== own) return "the terms do not hash to the call's approval";
      const next = await replacementId(String(proof.terms.transfer_request_id));
      const no = callRefusal(r.path, b, proof.terms, () => next);
      if (no) return no;
    }
    const converts = r.path === "/fx/conversions/create";
    let alone = 0;
    if (proof.signature) {
      const no = await signatureRefusal(proof.signature, approval, o.hosts ?? OUR_HOSTS);
      if (no) return no;
    } else {
      // The money this call moves, not only what the terms say of the bill: a conversion is judged by what it buys.
      const b = (r.body ?? {}) as J;
      if (converts && proof.terms.kind === "fx_conversion") return "a conversion on its own needs the passkey signature";
      if (!(hundredths(proof.terms.amount, proof.terms.currency) <= ALONE_MAX)) return "above the gateway's own limit a payment needs the passkey signature";
      alone = converts ? hundredths(b.buy_amount, b.buy_currency) : hundredths(proof.terms.amount, proof.terms.currency);
      if (!(alone <= ALONE_MAX)) return "above the gateway's own limit a conversion needs the passkey signature";
    }
    const k = proof.signature?.key;
    return await o.memory.seen({ company: proof.company, request_id: requestId, approval, day: o.now.toISOString().slice(0, 10), alone_cents: alone, what: converts ? "conversion" : "transfer", key: k ? { credential_id: k.credential_id, public_key: k.public_key } : null });
  } catch {
    return "the proof could not be read";
  }
}

/** The part of a Durable Object's SQLite the memory uses. */
export interface Sql { exec(q: string, ...a: unknown[]): { toArray(): Record<string, unknown>[] } }

/** The memory over a Durable Object's own SQLite: one object, so two calls never pass each other. */
export class ProofLedger {
  constructor(private readonly sql: Sql) {
    sql.exec("CREATE TABLE IF NOT EXISTS awx_proof_keys (company TEXT NOT NULL, credential_id TEXT NOT NULL, public_key TEXT NOT NULL, first_seen TEXT NOT NULL, PRIMARY KEY (company, credential_id))");
    sql.exec("CREATE TABLE IF NOT EXISTS awx_proof_calls (request_id TEXT PRIMARY KEY, company TEXT NOT NULL, approval TEXT NOT NULL, day TEXT NOT NULL, alone_cents INTEGER NOT NULL, what TEXT NOT NULL)");
    sql.exec("CREATE INDEX IF NOT EXISTS awx_proof_calls_day ON awx_proof_calls (company, day)");
  }
  seen(a: SeenAsk): string | null {
    const before = this.sql.exec("SELECT company, approval FROM awx_proof_calls WHERE request_id = ?", a.request_id).toArray()[0];
    if (before && (before.company !== a.company || before.approval !== a.approval)) return "this request_id was used for another approval";
    if (a.key) {
      const k = this.sql.exec("SELECT public_key FROM awx_proof_keys WHERE company = ? AND credential_id = ?", a.company, a.key.credential_id).toArray()[0];
      if (k && k.public_key !== a.key.public_key) return "this passkey's id came with another public key before";
    }
    if (!before && a.alone_cents > 0) {
      const used = Number(this.sql.exec("SELECT COALESCE(SUM(alone_cents), 0) AS n FROM awx_proof_calls WHERE company = ? AND day = ? AND what = ?", a.company, a.day, a.what).toArray()[0]!.n);
      if (used + a.alone_cents > ALONE_DAY) return "the gateway's own day limit without a signature is reached";
    }
    if (a.key) this.sql.exec("INSERT INTO awx_proof_keys (company, credential_id, public_key, first_seen) VALUES (?, ?, ?, ?) ON CONFLICT DO NOTHING", a.company, a.key.credential_id, a.key.public_key, a.day);
    this.sql.exec("INSERT INTO awx_proof_calls (request_id, company, approval, day, alone_cents, what) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT DO NOTHING", a.request_id, a.company, a.approval, a.day, a.alone_cents, a.what);
    return null;
  }
}
