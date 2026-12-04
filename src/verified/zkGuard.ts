// The zk guard's verifier in Node (docs/security/zk-engine.md): checks a RISC Zero receipt that the verified guard
// core (verified/guard-core) ran on a payment's private input inside the zkVM, and returns its public journal:
// terms_sha256 (SHA-256 the guest computed over the canonical terms: the hash the CFO's passkey signs), the policy
// commitment, and the verdict. The verifier is RISC Zero's own receipt verification (risc0-zkvm 3.1.0) compiled to
// WebAssembly (verified/zk/verify-wasm/purser_zk_verify.wasm, no imports), pinned below by SHA-256; the guest is pinned
// by its image id. An additional public attestation, never a control: beginExecution decides, as before.

import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";

export const ZK_VERIFY_WASM_SHA256 = "a0ebc1ca2ace74caad2d10c49ee17636d3700cf5e96aa25b7ca8f964e4ec70c6";
export const ZK_GUARD_IMAGE_ID = "f56af81df78abb8afd4c021c17498e7276527cf08eda686561c6c524ee3a65d8";
export const ZK_VERIFY_WASM_URL = new URL("../../verified/zk/verify-wasm/purser_zk_verify.wasm", import.meta.url);

/** purser-zk-statement Journal. */
export interface ZkJournal { format: string; terms_sha256: string; policy_commitment: string; ok: boolean; verdict: string; may_send: boolean }
export type ZkVerdict = { ok: true; journal: ZkJournal } | { ok: false; reason: string };

interface Exports { memory: WebAssembly.Memory; input(len: number): number; run(op: number): number; output_ptr(): number }

/** The verifier from the module's bytes; the caller vouches for them (loadZkGuardVerifier checks the pin). */
export async function zkGuardVerifier(wasm: BufferSource | WebAssembly.Module): Promise<(receipt: Uint8Array, imageId?: string) => ZkVerdict> {
  const module = wasm instanceof WebAssembly.Module ? wasm : await WebAssembly.compile(wasm);
  const x = (await WebAssembly.instantiate(module, {})).exports as unknown as Exports;
  return (receipt, imageId = ZK_GUARD_IMAGE_ID) => {
    const bytes = new TextEncoder().encode(JSON.stringify({ receipt_b64: Buffer.from(receipt).toString("base64"), image_id: imageId }));
    const at = x.input(bytes.length);
    new Uint8Array(x.memory.buffer, at, bytes.length).set(bytes);
    const n = x.run(1);
    return JSON.parse(new TextDecoder().decode(new Uint8Array(x.memory.buffer, x.output_ptr(), n))) as ZkVerdict;
  };
}

let loaded: Promise<(receipt: Uint8Array, imageId?: string) => ZkVerdict> | null = null;

/** The verifier, once per process; rejects when the file is missing or is not the pinned build. */
export function loadZkGuardVerifier(): Promise<(receipt: Uint8Array, imageId?: string) => ZkVerdict> {
  loaded ??= (async () => {
    const bytes = readFileSync(ZK_VERIFY_WASM_URL);
    const sha = createHash("sha256").update(bytes).digest("hex");
    if (sha !== ZK_VERIFY_WASM_SHA256) throw new Error(`verified/zk/verify-wasm/purser_zk_verify.wasm hashes to ${sha}, not the pinned ${ZK_VERIFY_WASM_SHA256}`);
    return zkGuardVerifier(bytes);
  })();
  loaded.catch(() => { loaded = null; });
  return loaded;
}

/**
 * A receipt checked against what the verifier expects: the terms it was shown (their SHA-256), the policy the company
 * published (its commitment), and the guard's ok. Anything else, or a receipt that does not verify, is refused.
 */
export function checkZkGuard(v: ZkVerdict, expect: { terms_sha256: string; policy_commitment: string }): { ok: boolean; detail: string } {
  if (!v.ok) return { ok: false, detail: v.reason };
  const j = v.journal;
  if (j.format !== "purser.zk-guard/v1") return { ok: false, detail: `not a purser.zk-guard/v1 journal: ${String(j.format)}` };
  if (j.terms_sha256 !== expect.terms_sha256) return { ok: false, detail: `the proof is about terms ${j.terms_sha256}, not ${expect.terms_sha256}` };
  if (j.policy_commitment !== expect.policy_commitment) return { ok: false, detail: "the proof was made under another policy" };
  if (!j.ok) return { ok: false, detail: `the guard refused: ${j.verdict}` };
  return { ok: true, detail: `the verified guard core let ${j.terms_sha256} ${j.verdict} under policy ${j.policy_commitment}` };
}
