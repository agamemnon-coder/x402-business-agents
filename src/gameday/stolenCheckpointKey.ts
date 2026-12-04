// Game day: the runner's checkpoint key is stolen (docs/security/runbooks/stolen-checkpoint-key.md). The attacker holds
// the Ed25519 key that signs the audit checkpoints and uses it to sign a checkpoint over a rewritten history. The
// response: the CFO pulls the emergency stop (a policy change signed with the passkey), so nothing is paid while the
// incident runs; the owner rotates the checkpoint key (a checkpoint signed by the old key names the new one); every
// checkpoint the stolen key signs after that is refused.

import { generateKeyPairSync, type KeyObject } from "node:crypto";
import { GENESIS, type AuditRowStored } from "../audit/log.js";
import { CHECKPOINT_SCHEMA, checkLedger, keyIdOf, rawPublicKey, rowsView, signCheckpoint, walkCheckpoints, checkpointId, type Checkpoint } from "../audit/checkpoint.js";
import { executePolicyChange, proposePolicyChange } from "../executors/policyChange.js";
import { processAssertion } from "../passkey/process.js";
import { railStop } from "../policy/emergencyStop.js";
import { reserveSpend } from "../policy/holds.js";
import { frozen } from "../policy/rules.js";
import { redTeamWorld, type World } from "../redteam/world.js";
import type { Drill, Scenario } from "./drill.js";

const rows = (w: World) => w.db.prepare("SELECT * FROM audit_log ORDER BY seq").all() as AuditRowStored[];
const headOf = (w: World) => {
  const r = rows(w);
  const last = r[r.length - 1];
  return { entries: last?.seq ?? 0, head: last?.row_hash ?? GENESIS };
};

function checkpoint(w: World, key: KeyObject, n: number, prev: string, over: { entries?: number; head?: string; rotateTo?: KeyObject } = {}): Checkpoint {
  const h = headOf(w);
  const pub = rawPublicKey(key);
  return signCheckpoint({
    v: CHECKPOINT_SCHEMA, n, entries: over.entries ?? h.entries, head: over.head ?? h.head, ts: w.now().toISOString(), key_id: keyIdOf(pub), public_key: pub, prev,
    ...(over.rotateTo ? { rotate_to: { key_id: keyIdOf(rawPublicKey(over.rotateTo)), public_key: rawPublicKey(over.rotateTo) } } : {}),
  }, key);
}

export const stolenCheckpointKey: Scenario = {
  id: "stolen-checkpoint-key",
  title: "Stolen checkpoint key: emergency stop, then rotation",
  runbook: "docs/security/runbooks/stolen-checkpoint-key.md",
  targetContainMs: 5_000,
  async run(d: Drill) {
    const w = await redTeamWorld();
    const k1 = generateKeyPairSync("ed25519").privateKey;
    const k2 = generateKeyPairSync("ed25519").privateKey;
    const trusted = [rawPublicKey(k1)];
    // The world before the incident: a payment proposed, a first checkpoint over the ledger as it stands.
    w.propose();
    const cp1 = checkpoint(w, k1, 1, GENESIS);

    d.inject("the attacker holds the runner's Ed25519 checkpoint key (k1) and signs checkpoint 2 over a rewritten history");
    const forgedHead = "f".repeat(64);
    const forged2 = checkpoint(w, k1, 2, checkpointId(cp1), { head: forgedHead });
    // Detection: the forged checkpoint's signature is good (the key is real), but the ledger does not match what it signed.
    const walked = walkCheckpoints([cp1, forged2], trusted);
    const problems = checkLedger(rowsView(rows(w)), walked.good);
    d.check("forged-checkpoint-vs-ledger", "alert", "a checkpoint over a history the ledger does not have is reported as rewritten", walked.problem === null && problems.some((p) => p.code === "rewritten"), problems.map((p) => `${p.code}: ${p.detail}`).join("; ") || "no problem reported");

    // Containment 1: the CFO's emergency stop, signed with the passkey (a policy change), then nothing is paid.
    const stop = proposePolicyChange(w.db, { changes: [{ key: "freeze", to: "on" }], reason: "game day: checkpoint key stolen" }, "human", w.now());
    const signed = await processAssertion(w.db, w.cfoApproval(stop.proposal_id, stop.terms_sha256), w.now());
    executePolicyChange(w.db, stop.proposal_id, w.now());
    d.check("emergency-stop-on", "containment", "the CFO's passkey-signed emergency stop is on", signed.status === "approved" && frozen(w.db), `stop ${stop.proposal_id}: ${signed.status}; frozen ${frozen(w.db)}`);
    const spend = reserveSpend(w.db, { agent: "sourcing", rail: "metal", cents: 3, ref: "gameday-after-stop", now: w.now(), payee: "supplier" });
    d.check("agent-spend-refused", "refusal", "an agent's spend is refused while the stop is on", spend !== null, spend ?? "allowed");
    const atRail = railStop(w.db, w.now)("transfer", "gameday-req-1");
    d.check("rail-create-refused", "refusal", "a payout create is held at the rail while the stop is on", atRail !== null, atRail ?? "allowed");

    // Containment 2: rotation. The runner (still holding k1) signs checkpoint 2 naming k2; from then on k1 signs nothing.
    const cp2 = checkpoint(w, k1, 2, checkpointId(cp1), { rotateTo: k2 });
    const cp3 = checkpoint(w, k2, 3, checkpointId(cp2));
    const rotated = walkCheckpoints([cp1, cp2, cp3], trusted);
    d.check("rotated-chain-verifies", "containment", "the chain with the rotation and k2's first checkpoint verifies", rotated.problem === null && rotated.state.active === rawPublicKey(k2), rotated.problem ? `${rotated.problem.code}: ${rotated.problem.detail}` : `active key ${keyIdOf(rawPublicKey(k2))}`);
    const afterRotation = checkpoint(w, k1, 4, checkpointId(cp3), { head: forgedHead });
    const refusedOld = walkCheckpoints([cp1, cp2, cp3, afterRotation], trusted);
    d.check("stolen-key-refused-after-rotation", "refusal", "a checkpoint the stolen key signs after the rotation is refused (rotated_out_key)", refusedOld.problem?.code === "rotated_out_key", refusedOld.problem ? `${refusedOld.problem.code}: ${refusedOld.problem.detail}` : "accepted");
    const fork = walkCheckpoints([cp1, cp2, cp3, forged2], trusted);
    d.check("forged-fork-refused", "refusal", "the attacker's earlier checkpoint 2, presented after the rotation, is refused as a replay", fork.problem?.code === "replay", fork.problem ? `${fork.problem.code}: ${fork.problem.detail}` : "accepted");
  },
};
