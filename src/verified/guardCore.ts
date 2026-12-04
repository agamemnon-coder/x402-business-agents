// The verified guard core in Node (docs/security/verified-core.md): verified/guard-core, the pure decision of the
// execution guard ported to no_std Rust and model-checked with Kani, compiled to WebAssembly
// (verified/guard-wasm/purser_guard_core.wasm, pinned below by SHA-256; a file that differs is refused).
//
// It is a second, independent implementation of the guard's decision, used by the differential tests
// (test/verified-guard-core.test.ts: the TLA+ model's verdicts, the TypeScript guard and this core must agree) and by
// the zkVM guest (verified/zk). It is NOT in the money path: beginExecution (src/policy/approvals.ts) decides, as
// before. Test money only.

import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";

export const GUARD_CORE_WASM_SHA256 = "80fd94459a823b4574a7c5a2afa60ce49850a5c96c50c303ce353cb7d1dbb1cd";
export const GUARD_CORE_WASM_URL = new URL("../../verified/guard-wasm/purser_guard_core.wasm", import.meta.url);

/** verified/guard-io GuardIn: what the core reads. Hashes are 64 lowercase hex characters, times epoch milliseconds. */
export interface GuardIn {
  terms: string;
  loosens?: boolean;
  status: string;
  resuming?: boolean;
  column_sha256: string;
  column_expires_at_ms: number;
  approval: {
    approved: boolean; approved_sha256: string; method: "passkey" | "policy" | "typed"; approved_at_ms: number; people_named: number; keys: number[];
    within: { terms_sha256: string; limit: { currency: string; cents: number } | null; limit_signed: boolean; mandate_ok: boolean } | null;
  } | null;
  sigs?: { leg: "es" | "ml"; key: number; message: string }[];
  keys?: { id: number; person: number; sealed: boolean; active: boolean }[];
  log: { on: boolean; consistent: boolean; entries?: { ev: "enrol" | "revoke"; key: number; ty?: "classical" | "hybrid"; endorsed?: boolean }[]; cooled?: number[] };
  cosigs?: { notary: number; terms_sha256: string; valid: boolean }[];
  payee: { state: "established" | "unknown" | "cooling" | "vetoed"; not_before_ms?: number };
  bill: string;
  ledger?: { bill: string; request_id: string; approval_sha256: string; status: string }[];
  clock: { now_ms: number; floor_ms: number | null; ceiling_ms: number | null; fresh: boolean };
  audit_chain_intact: boolean;
  checkpoint_ok: boolean;
  policy: {
    secure_time_required: boolean; cancel_window_ms: number; four_eyes: boolean; pq_leg_required: boolean;
    notary: { currency: string; tiers: { above_cents: number; k: number; from: number[] }[]; stands: boolean } | null;
    small_amount_cents: number;
  };
}

/** verified/guard-io GuardOut. */
export interface GuardOut { ok: boolean; mode?: "begin" | "resume"; may_send?: boolean; refusal?: string; terms_sha256: string | null; error?: string }

export interface GuardCore { decide(input: GuardIn): GuardOut }

interface Exports { memory: WebAssembly.Memory; input(len: number): number; run(op: number): number; output_ptr(): number }

/** The core from the module's bytes; the caller vouches for them (loadGuardCore checks the pin). */
export async function guardCore(wasm: BufferSource): Promise<GuardCore> {
  const x = (await WebAssembly.instantiate(await WebAssembly.compile(wasm), {})).exports as unknown as Exports;
  return {
    decide(input) {
      const bytes = new TextEncoder().encode(JSON.stringify(input));
      const at = x.input(bytes.length);
      new Uint8Array(x.memory.buffer, at, bytes.length).set(bytes);
      const n = x.run(1);
      return JSON.parse(new TextDecoder().decode(new Uint8Array(x.memory.buffer, x.output_ptr(), n))) as GuardOut;
    },
  };
}

let loaded: Promise<GuardCore> | null = null;

/** The core, once per process; rejects when the file is missing or is not the pinned build. */
export function loadGuardCore(): Promise<GuardCore> {
  loaded ??= (async () => {
    const bytes = readFileSync(GUARD_CORE_WASM_URL);
    const sha = createHash("sha256").update(bytes).digest("hex");
    if (sha !== GUARD_CORE_WASM_SHA256) throw new Error(`verified/guard-wasm/purser_guard_core.wasm hashes to ${sha}, not the pinned ${GUARD_CORE_WASM_SHA256}: rebuild it with npm run guard-core:wasm and pin the new hash`);
    return guardCore(bytes);
  })();
  loaded.catch(() => { loaded = null; });
  return loaded;
}
