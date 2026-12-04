// The STARK verifier in Node: loads stark/wasm/purser_stark_verify.wasm, refuses it unless its SHA-256 is the pinned
// STARK_WASM_SHA256 (src/proof/stark.ts), and hands the proof bundle's checks a starkVerify (src/proof/bundleNode.ts).

import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { starkCheck, starkVerifier, STARK_WASM_SHA256, type StarkVerifier } from "./stark.js";

export const STARK_WASM_URL = new URL("../../stark/wasm/purser_stark_verify.wasm", import.meta.url);

let loaded: Promise<StarkVerifier> | null = null;

/** The verifier, once per process; rejects when the file is missing or is not the pinned build. */
export function loadStarkVerifier(): Promise<StarkVerifier> {
  loaded ??= (async () => {
    const bytes = readFileSync(STARK_WASM_URL);
    const sha = createHash("sha256").update(bytes).digest("hex");
    if (sha !== STARK_WASM_SHA256) throw new Error(`stark/wasm/purser_stark_verify.wasm hashes to ${sha}, not the pinned ${STARK_WASM_SHA256}: rebuild it with npm run stark:wasm and pin the new hash`);
    return starkVerifier(bytes);
  })();
  loaded.catch(() => { loaded = null; });
  return loaded;
}

/** The proof bundle's STARK check (ProofVerifyOptions.starkVerify): the proof, about the bundle's terms, bound to them. */
export async function starkBundleVerify(proof: unknown, bundle: { terms_sha256: string; canonical: string; terms_salt: string | null }): Promise<{ ok: boolean; detail: string } | "unavailable"> {
  let v: StarkVerifier;
  try { v = await loadStarkVerifier(); } catch { return "unavailable"; }
  return starkCheck(v, proof, { terms_sha256: bundle.terms_sha256, ...(bundle.terms_salt !== null ? { binding: { canonical: bundle.canonical, terms_salt: bundle.terms_salt } } : {}) });
}
