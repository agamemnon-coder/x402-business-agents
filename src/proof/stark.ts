// The per-payment STARK's verifier, from TypeScript (docs/security/stark-proofs.md). The proof is checked by the Rust
// verifier of stark/ compiled to WebAssembly (stark/wasm/purser_stark_verify.wasm, pinned below by SHA-256): the same
// code the prover's own self-check runs, so Node, a Worker and `cargo test` judge a proof alike. This file imports
// nothing from Node, so a Worker can use it with the module bound to it; src/proof/starkNode.ts loads the file in Node.
//
// What a valid proof says (STARK_MEANS) is narrow on purpose: the payment whose terms hash to terms_sha256 met the
// committed policy's limit-or-tier, allowlist and currency rules. It is an additional public attestation beside the
// execution guard (src/policy/approvals.ts, src/policy/signedApproval.ts), never instead of it: no money ever waits on
// a proof, and a proof never lets money move.

/** The proof file's format and the AIR it proves (stark/src/statement.rs PROOF_FORMAT, AIR_NAME). */
export const STARK_PROOF_FORMAT = "purser.stark-proof/v1";
export const STARK_AIR = "purser.payment-policy/v1";
/** The payment record the prover reads (stark/src/statement.rs RECORD_FORMAT): private, never published. */
export const STARK_RECORD_FORMAT = "purser.stark-record/v1";
/** SHA-256 of stark/wasm/purser_stark_verify.wasm as `npm run stark:wasm` builds it; a file that differs is refused. */
export const STARK_WASM_SHA256 = "aa17f7280b4a679da172c64110eac8eda6f1ea4a0cf7b76a9619ce6ce124e859";

/** What a valid proof proves, and what it does not, word for word in `npm run stark:verify` and the docs. */
export const STARK_MEANS = [
  "Proves (a): the prover knows terms whose amount, currency and payee are the ones the terms commitment binds to terms_sha256 (the binding is Purser's code reading the exact signed terms; whoever holds the terms and the salt re-derives it).",
  "Proves (b): the amount is within the committed limit to pay alone, in its currency, or the tier bit says the CFO signed terms_sha256 (that signature is checked outside the proof, with the passkey assertion).",
  "Proves (c): the payee is in the committed allowlist (a Merkle tree of 2^16 leaves); (d): the currency is one the committed policy names.",
  "Does not prove: SHA-256 inside the proof, the CFO's signature, the other holds (four eyes, second key, caps, anomaly, structuring), that the payment was paid, or what the policy commitment contains; and it is not formally zero-knowledge (Winterfell 0.13.1 has none; the trace is masked with random rows).",
] as const;

export interface StarkCheckpoint { n: number; entries: number; head: string }
/** The public statement (stark/src/statement.rs PublicStatement). */
export interface StarkPublic {
  tenant: string;
  policy_version: number;
  policy_commitment: string;
  terms_sha256: string;
  terms_commitment: string;
  /** The approval-tier bit: the CFO's passkey signature over terms_sha256 is claimed (checked outside the STARK). */
  cfo_signed: boolean;
  checkpoint: StarkCheckpoint;
}
export interface StarkProofFile { format: typeof STARK_PROOF_FORMAT; air: typeof STARK_AIR; public: StarkPublic; proof: string }

/** The tenant's policy as committed (stark/src/statement.rs PolicyOpening): private to the tenant and the prover. */
export interface StarkPolicyOpening {
  version: number;
  limit: { currency: string; amount: string } | null;
  currencies: string[];
  payees: string[];
  salt: string;
}

export type StarkVerdict =
  | { ok: true; public: StarkPublic; conjectured_bits: number; proven_bits: number; proven_udr_bits: number; proof_bytes: number }
  | { ok: false; reason: string };
export type StarkCommitment = { ok: true; commitment: string } | { ok: false; reason: string };

export interface StarkVerifier {
  /** Verifies a proof file (an object or its JSON text) against the public statement it carries. */
  verify(file: unknown): StarkVerdict;
  /** The terms commitment of canonical terms under a salt: what a holder of the terms checks the proof's against. */
  termsCommitment(canonical: string, termsSha256: string, salt: string): StarkCommitment;
  /** The policy commitment of a tenant's policy opening. */
  policyCommitment(tenant: string, policy: StarkPolicyOpening): StarkCommitment;
}

interface Exports { memory: WebAssembly.Memory; input(len: number): number; run(op: number): number; output_ptr(): number }

/**
 * The verifier from the WebAssembly module or its bytes. The caller vouches for the bytes: in Node use
 * src/proof/starkNode.ts, which checks STARK_WASM_SHA256; in a Worker bind the committed file as a module.
 */
export async function starkVerifier(wasm: BufferSource | WebAssembly.Module): Promise<StarkVerifier> {
  const module = wasm instanceof WebAssembly.Module ? wasm : await WebAssembly.compile(wasm);
  const x = (await WebAssembly.instantiate(module, {})).exports as unknown as Exports;
  const call = (op: number, text: string): unknown => {
    const bytes = new TextEncoder().encode(text);
    const at = x.input(bytes.length);
    new Uint8Array(x.memory.buffer, at, bytes.length).set(bytes);
    const n = x.run(op);
    return JSON.parse(new TextDecoder().decode(new Uint8Array(x.memory.buffer, x.output_ptr(), n)));
  };
  return {
    verify: (file) => {
      let text: string;
      try { text = typeof file === "string" ? file : JSON.stringify(file); } catch { return { ok: false, reason: "the proof file is not JSON" }; }
      if (typeof text !== "string") return { ok: false, reason: "the proof file is not JSON" };
      return call(1, text) as StarkVerdict;
    },
    termsCommitment: (canonical, terms_sha256, salt) => call(2, JSON.stringify({ canonical, terms_sha256, salt })) as StarkCommitment,
    policyCommitment: (tenant, policy) => call(3, JSON.stringify({ tenant, policy })) as StarkCommitment,
  };
}

/** What a bundle (or a caller) expects of the proof beyond its own validity. */
export interface StarkExpect {
  /** The bundle's terms hash: the proof must be about exactly these terms. */
  terms_sha256?: string;
  /** The canonical terms and the salt (a proof bundle holds the terms): the terms commitment is re-derived from them. */
  binding?: { canonical: string; terms_salt: string };
  /** The tenant, and the policy commitment it published (an audit row its signed checkpoint covers). */
  tenant?: string;
  policy_commitment?: string;
}

/** One check of a proof with what is expected of it: ok and a detail naming the values compared. */
export function starkCheck(v: StarkVerifier, proof: unknown, expect: StarkExpect = {}): { ok: boolean; detail: string } {
  const r = v.verify(proof);
  if (!r.ok) return { ok: false, detail: `the STARK proof does not hold: ${r.reason}` };
  const p = r.public;
  const short = (h: string) => `${h.slice(0, 12)}…`;
  if (expect.terms_sha256 !== undefined && p.terms_sha256 !== expect.terms_sha256) return { ok: false, detail: `the STARK proof is about terms ${short(p.terms_sha256)}, not these (${short(expect.terms_sha256)})` };
  if (expect.tenant !== undefined && p.tenant !== expect.tenant) return { ok: false, detail: `the STARK proof is ${p.tenant}'s, not ${expect.tenant}'s` };
  if (expect.policy_commitment !== undefined && p.policy_commitment !== expect.policy_commitment) return { ok: false, detail: `the STARK proof is against policy commitment ${short(p.policy_commitment)}, not the published ${short(expect.policy_commitment)}` };
  let bound = "";
  if (expect.binding) {
    const c = v.termsCommitment(expect.binding.canonical, p.terms_sha256, expect.binding.terms_salt);
    if (!c.ok) return { ok: false, detail: `the terms commitment cannot be re-derived from these terms: ${c.reason}` };
    if (c.commitment !== p.terms_commitment) return { ok: false, detail: `these terms and salt commit to ${short(c.commitment)}, not to the proof's ${short(p.terms_commitment)}` };
    bound = "; its terms commitment re-derived from these terms";
  }
  return {
    ok: true,
    detail: `the payment's terms (${short(p.terms_sha256)}) met ${p.tenant}'s policy v${p.policy_version} (commitment ${short(p.policy_commitment)}): ${p.cfo_signed ? "signed by the CFO (tier bit), " : "within the limit, "}payee in the allowlist, currency allowed${bound}; ${r.proof_bytes} bytes, ${r.conjectured_bits} bits conjectured, ${r.proven_bits} proven`,
  };
}
