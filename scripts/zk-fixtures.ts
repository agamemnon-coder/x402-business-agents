// Writes the zk guard's committed inputs (verified/zk/fixtures/*.input.json, purser-zk-statement ZkIn): a test
// company's payment the CFO signed, and the refusals (a cent changed, a revoked key, a policy without the notary
// co-signature). The terms are canonicalised and hashed by Purser's own code (src/lib/terms.ts), so the proof is about
// exactly the bytes the CFO's passkey signs. Test money only. docs/security/zk-engine.md.
//   npx tsx scripts/zk-fixtures.ts
import { createHash } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { canonicalTerms, termsHash, TERMS_SCHEMA, type Terms } from "../src/lib/terms.js";
import type { GuardIn } from "../src/verified/guardCore.js";

const T0 = Date.parse("2026-12-04T10:00:00Z");
const MIN = 60_000;
const sha = (b: Buffer | string) => createHash("sha256").update(b).digest("hex");
const challenge = (hex: string) => sha(Buffer.concat([Buffer.from("purser/approve/v1"), Buffer.from(hex, "hex")]));
/** A fixed salt for the fixtures (a real commitment draws 32 random bytes). */
const SALT = sha("purser zk fixture salt (test only)");

const terms = (amount: string): Terms => ({
  schema: TERMS_SCHEMA, kind: "invoice_payment", proposal_id: "P-0042", expires_at: "2026-12-04T11:00:00Z",
  amount, currency: "EUR", vendor: "Bergtex Textil GmbH", invoice_no: "BTX-2026-118", transfer_request_id: "r-try-btx-2026-118",
} as Terms);

function signed(): { guard: GuardIn; salt: string } {
  const t = terms("2400.00");
  const h = termsHash(t);
  return {
    salt: SALT,
    guard: {
      terms: canonicalTerms(t), status: "APPROVED", column_sha256: h, column_expires_at_ms: T0 + 60 * MIN,
      approval: { approved: true, approved_sha256: h, method: "passkey", approved_at_ms: T0 - 30 * MIN, people_named: 1, keys: [1], within: null },
      sigs: [{ leg: "es", key: 1, message: challenge(h) }],
      keys: [{ id: 1, person: 1, sealed: true, active: true }],
      log: { on: true, consistent: true, entries: [{ ev: "enrol", key: 1, ty: "classical", endorsed: true }], cooled: [] },
      cosigs: [{ notary: 0, terms_sha256: h, valid: true }],
      payee: { state: "established" },
      bill: sha("bill:BTX-2026-118"), ledger: [],
      clock: { now_ms: T0, floor_ms: T0 - MIN, ceiling_ms: T0 + MIN, fresh: true },
      audit_chain_intact: true, checkpoint_ok: true,
      policy: {
        secure_time_required: true, cancel_window_ms: 10 * MIN, four_eyes: false, pq_leg_required: false, small_amount_cents: 100,
        notary: { currency: "EUR", stands: true, tiers: [{ above_cents: 100_000, k: 1, from: [0, 1] }, { above_cents: 1_000_000, k: 2, from: [0, 1, 2] }] },
      },
    },
  };
}

const out = fileURLToPath(new URL("../verified/zk/fixtures/", import.meta.url));
mkdirSync(out, { recursive: true });
const write = (name: string, v: unknown) => writeFileSync(join(out, `${name}.input.json`), JSON.stringify(v, null, 1) + "\n");

write("signed", signed());
const cent = signed();
cent.guard.terms = canonicalTerms(terms("2400.01")); // the stored terms edited after the signature
write("cent-changed", cent);
const revoked = signed();
revoked.guard.log.entries!.push({ ev: "revoke", key: 1 });
write("revoked-key", revoked);
const noQuorum = signed();
noQuorum.guard.cosigs = [];
write("no-quorum", noQuorum);
console.log(`wrote 4 inputs to ${out}`);
