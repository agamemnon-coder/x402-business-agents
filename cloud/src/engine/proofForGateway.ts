// What the engine shows the bank gateway with a money call (25 December 2026): the signed terms and the passkey's
// signature, read from the company's own ledger by the hash the call carries. The gateway checks them itself, with its
// own verifier (worker/src/awxProof.ts, src/airwallex/gatewayProof.ts). Null when the ledger holds no such terms: the
// gateway then refuses the call once AWX_GATEWAY_PROOF is on there, and only writes it to its log until then.
import type { AuthenticationResponseJSON } from "@simplewebauthn/server";
import type { GatewayRequest } from "../../../src/airwallex/gatewayRules.js";
import type { GatewayPort } from "../../../src/airwallex/gateway.js";
import { KEY_NEW, RECORD_REFUSED, type CompanyKey, type PaymentProof, type ProofSignature, type RecordShown } from "../../../src/airwallex/gatewayProof.js";
import { checkpointId, INTENT_SCHEMA, parseCheckpoint, type Checkpoint } from "../../../src/audit/checkpoint.js";
import type { DB } from "../../../src/db/open.js";
import { logEvent } from "../log.js";

const HEX = /^[0-9a-f]{64}$/;
type Terms = Record<string, unknown>;

const termsOf = (db: DB, sha: string): { proposal_id: string; terms: Terms } | null => {
  const p = db.prepare("SELECT proposal_id, terms_json FROM proposals WHERE terms_sha256 = ? ORDER BY rowid DESC LIMIT 1").get(sha) as { proposal_id: string; terms_json: string } | undefined;
  return p ? { proposal_id: p.proposal_id, terms: JSON.parse(p.terms_json) as Terms } : null;
};

/** The approving signature over exactly this hash, by an approver's passkey. */
function signatureOver(db: DB, sha: string): ProofSignature | null {
  const s = db.prepare(`SELECT a.assertion_json, k.credential_id, k.public_key, k.rp_id, k.origin FROM passkey_assertions a JOIN passkeys k ON k.credential_id = a.credential_id
    WHERE a.terms_sha256 = ? AND a.outcome = 'APPROVED' ORDER BY a.verified_at DESC, a.rowid DESC LIMIT 1`).get(sha) as { assertion_json: string; credential_id: string; public_key: string; rp_id: string; origin: string } | undefined;
  if (!s) return null;
  const r = (JSON.parse(s.assertion_json) as AuthenticationResponseJSON).response;
  return { terms_sha256: sha, assertion: { authenticatorData: r.authenticatorData, clientDataJSON: r.clientDataJSON, signature: r.signature }, key: { credential_id: s.credential_id, public_key: s.public_key, rp_id: s.rp_id, origin: s.origin } };
}

/** The proof of one money call: a transfer or a conversion by its approval hash, a batch's submit by the batch at Airwallex. */
export function proofForGateway(db: DB, company: string): (r: GatewayRequest) => PaymentProof | null {
  return (r) => {
    const submit = /^\/batch_transfers\/([^/]+)\/submit$/.exec(r.path);
    const sha = submit
      ? (db.prepare("SELECT p.terms_sha256 AS sha FROM awx_batches b JOIN proposals p ON p.proposal_id = b.batch_id WHERE b.awx_batch_id = ?").get(submit[1]) as { sha: string } | undefined)?.sha
      : (r.body as { metadata?: { approval_sha256?: unknown } } | undefined)?.metadata?.approval_sha256;
    if (typeof sha !== "string" || !HEX.test(sha)) return null;
    const own = termsOf(db, sha);
    if (!own) return null;
    let signature = signatureOver(db, sha);
    if (!signature) {
      // A line of a batch is approved by the signature over its batch.
      const batches = db.prepare("SELECT p.terms_sha256 AS sha FROM batch_lines l JOIN proposals p ON p.proposal_id = l.batch_id WHERE l.proposal_id = ? AND l.terms_sha256 = ? ORDER BY p.rowid DESC").all(own.proposal_id, sha) as { sha: string }[];
      for (const b of batches) {
        const over = signatureOver(db, b.sha), batch = over && termsOf(db, b.sha);
        if (over && batch) { signature = { ...over, batch: batch.terms }; break; }
      }
    }
    return { company, terms: own.terms, ...(signature ? { signature } : {}) };
  };
}

/** The approval keys the gateway has heard of from this ledger. */
const TOLD = "CREATE TABLE IF NOT EXISTS engine_gateway_keys (credential_id TEXT PRIMARY KEY, told_at TEXT NOT NULL)";

/**
 * Makes the company's approval keys known to the gateway, each with the signature that let it in (worker/src/awxProof.ts
 * rule 5). `always`: before a money call. Otherwise only for a company the gateway knows already: until its first money
 * call a company tells nothing, and its first list counts as it comes. What could not be told is told the next time; the
 * payment goes on, and the gateway judges it.
 */
export async function tellKeys(db: DB, company: string, port: GatewayPort, always: boolean, now = new Date()): Promise<void> {
  try {
    db.exec(TOLD);
    // An engine put back to before its first call has told nobody by its own note; the gateway, which keeps its record, knows better.
    if (!always && !db.prepare("SELECT 1 FROM engine_gateway_keys LIMIT 1").get() && (await port.record?.(company) ?? null) === null) return;
    const rows = db.prepare("SELECT credential_id, public_key FROM passkeys WHERE status = 'ACTIVE' AND credential_id NOT IN (SELECT credential_id FROM engine_gateway_keys) ORDER BY enrolled_at LIMIT 50").all() as { credential_id: string; public_key: string }[];
    if (!rows.length) return;
    const vouch = db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'engine_passkey_vouches'").get() ? db.prepare("SELECT v.by, v.assertion_json, k.rp_id, k.origin FROM engine_passkey_vouches v JOIN passkeys k ON k.credential_id = v.by WHERE v.credential_id = ?") : null;
    const keys = rows.map((k): CompanyKey => {
      const v = vouch?.get(k.credential_id) as { by: string; assertion_json: string; rp_id: string; origin: string } | undefined;
      return { ...k, ...(v ? { vouch: { by: v.by, rp_id: v.rp_id, origin: v.origin, assertion: JSON.parse(v.assertion_json) as ProofSignature["assertion"] } } : {}) };
    });
    const no = await port.keys?.({ company, keys });
    if (no !== null) { if (no) logEvent("warn", "gateway_keys_refused", { tenant: company, why: no.slice(0, 200) }); return; }
    const told = db.prepare("INSERT INTO engine_gateway_keys (credential_id, told_at) VALUES (?, ?) ON CONFLICT DO NOTHING");
    for (const k of rows) told.run(k.credential_id, now.toISOString());
  } catch (e) { logEvent("warn", "gateway_keys_not_told", { tenant: company, error: e instanceof Error ? e.message.slice(0, 200) : "unknown" }); }
}

/**
 * The company's own signed record for a money call (worker/src/awxHead.ts): the newest checkpoint of this ledger, the
 * hand-overs after number `kept`, and the checkpoint this chain has at that number. Null while the ledger keeps none.
 * Read from the end back to `kept`, which the last payment left close by: its cost does not grow with the history.
 */
export function recordToShow(db: DB, kept: number | null): RecordShown | null {
  if (!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'engine_audit_checkpoints'").get()) return null;
  let newest: string | null = null, at: RecordShown["at"] = null;
  const handOvers: string[] = [];
  const page = db.prepare("SELECT seq, line FROM engine_audit_checkpoints WHERE seq < ? ORDER BY seq DESC LIMIT 16");
  read: for (let below = Number.MAX_SAFE_INTEGER; ;) {
    const rows = page.all(below) as { seq: number; line: string }[];
    if (!rows.length) break;
    for (const { seq, line } of rows) {
      below = seq;
      const cp = parseCheckpoint(line) as Checkpoint | string;
      if (typeof cp !== "object" || (cp.v as string) === INTENT_SCHEMA) continue;
      if (kept !== null && cp.n <= kept) { if (cp.n === kept) at = { n: cp.n, id: checkpointId(cp) }; newest ??= line; break read; }
      if (cp.rotate_to && newest) handOvers.unshift(line);
      newest ??= line;
      if (kept === null) break read;
    }
  }
  return newest ? { newest, hand_overs: handOvers, at } : null;
}

/** A gateway from before a call was added answers so (Cloudflare's own words for a method the other Worker does not have). */
const notThere = (e: unknown): boolean => /does not implement/.test(e instanceof Error ? e.message : String(e));

/**
 * The gateway as the engine calls it. Before a money call it hears of the keys it does not know yet, and the call shows
 * the company's signed record from the number the gateway kept. A record it refuses is no ordinary refusal: `alarm` tells
 * the platform and the owners. One that moved between the question and the call is shown again.
 */
export const gatewayWithRecord = (port: GatewayPort | null | undefined, db: DB, company: string, alarm: (why: string) => Promise<void> = async () => undefined): GatewayPort | null => port ? {
  call: async (r) => {
    if (!r.proof) return port.call(r);
    if (r.proof.signature) await tellKeys(db, company, port, true);
    let again = false;
    for (let attempt = 1; ; attempt++) {
      let kept: number | null | undefined;
      try { kept = await port.record?.(company); } catch (e) { if (!notThere(e)) throw e; }
      const record = kept === undefined ? null : recordToShow(db, kept);
      const a = await port.call(record ? { ...r, proof: { ...r.proof, record } } : r);
      // The gateway holds other keys than this engine's note says (it was put back, or another gateway answers now): told anew, once.
      if (!a.ok && !again && a.refused?.includes(KEY_NEW)) { again = true; db.exec("DELETE FROM engine_gateway_keys"); await tellKeys(db, company, port, true); continue; }
      if (a.ok || !a.refused?.includes(RECORD_REFUSED)) return a;
      if (a.refused.endsWith("asked for again") && attempt < 3) continue;
      await alarm(a.refused.slice(a.refused.indexOf(RECORD_REFUSED)).slice(0, 240)).catch((e: unknown) => logEvent("error", "gateway_record_alarm_failed", { tenant: company, error: e instanceof Error ? e.message.slice(0, 200) : "unknown" }));
      return a;
    }
  },
  keys: (a) => port.keys?.(a) ?? Promise.resolve("no such call"),
} : null;
