// Game day: a quantum (or cryptanalytic) break of an algorithm family (docs/security/runbooks/quantum-break.md).
//
// Phase 1, Shor's algorithm breaks elliptic curves: the attacker can make any Ed25519 signature. A seal over an evidence
// root (src/anchor/rootSeal.ts) needs every leg of its suite, so an Ed25519 leg forged over another root is refused
// because the ML-DSA-65 and SLH-DSA legs do not verify; and an audit checkpoint chain that went hybrid refuses an
// Ed25519-only checkpoint after it (downgrade, src/audit/checkpoint.ts).
// Phase 2, to exercise the kill switch, a hypothetical second break of the hash-based family as well: the suite that
// rests only on Ed25519 and SLH-DSA now falls (a forgery of it verifies), the drill sees that, and the cutover takes it
// out of the allowed suites (src/config/cryptoAgility.ts's list, narrowed): the forgery is refused as suite_disabled,
// while the full suite still verifies through ML-DSA-65.
//
// The drill runs through the CryptoBreakDrill interface (./drill.ts): sealBreakDrill below is the default; the
// crypto-drill of branch pq-hardening-2 is not on this base, and would be passed in instead when it lands.

import { createHash, generateKeyPairSync, randomBytes, sign as edSign } from "node:crypto";
import { CHECKPOINT_SCHEMA, keyIdOf, rawPublicKey, signCheckpoint, walkCheckpoints, checkpointId } from "../audit/checkpoint.js";
import { GENESIS } from "../audit/log.js";
import { loadPq, pqSignerFor } from "../audit/pq.js";
import { ANCHOR_SCHEMA } from "../anchor/head.js";
import { LEGS, SEAL_CONTEXT, SUITES, SUITE_FULL, SUITE_NO_LATTICE, sealKeysFromSeeds, sealMessage, sealRoot, sealTrustOf, verifySeal, type SealKeys, type SealRecord, type SealSubject, type SealSuite, type SealTrust } from "../anchor/rootSeal.js";
import { ANCHOR_SEAL_ALLOWED_SUITES } from "../config/cryptoAgility.js";
import { FALCON_512_ROUND3, loadFalcon, signFalconOffline } from "../crypto/falcon.js";
import { zooModule } from "../crypto/pqzoo/wasm.js";
import type { BrokenFamily, CryptoBreakDrill, CryptoBreakResult, Drill, GamedayDeps, Scenario } from "./drill.js";

/** Whether a suite falls when these families are broken: every one of its legs rests on a broken family. */
export function suiteFalls(suite: SealSuite, broken: readonly BrokenFamily[]): boolean {
  return SUITES[suite].every((alg) => broken.includes(LEGS[alg].family));
}

/** The kill-switch cutover: the allowed suites without those that fall. An empty result means nothing may seal. */
export function cutover(allowed: readonly string[], broken: readonly BrokenFamily[]): { allowed: string[]; disabled: string[] } {
  const falls = (s: string) => Object.hasOwn(SUITES, s) && suiteFalls(s as SealSuite, broken);
  return { allowed: allowed.filter((s) => !falls(s)), disabled: allowed.filter(falls) };
}

const subject = (): SealSubject => ({ schema: ANCHOR_SCHEMA, root: createHash("sha256").update(randomBytes(32)).digest("hex"), count: 42 });
const trustFor = (all: SealTrust, suite: SealSuite): SealTrust => Object.fromEntries(SUITES[suite].map((a) => [a, all[a]])) as SealTrust;

/**
 * A seal the attacker makes for another root: the legs of broken families signed with those keys (a break lets the
 * attacker make any such signature; the drill uses the real secret key to play that), the others lifted from `lift`.
 */
async function forge(keys: SealKeys, suite: SealSuite, target: SealSubject, broken: readonly BrokenFamily[], lift: SealRecord): Promise<SealRecord> {
  const pub = sealTrustOf(keys);
  const legs = SUITES[suite].map((alg) => ({ alg, key_id: lift.legs.find((l) => l.alg === alg)?.key_id ?? createHash("sha256").update(`${alg}:`).update(Buffer.from(pub[alg]!, "base64url")).digest("hex").slice(0, 32) }));
  const head = { schema: lift.schema, suite, context: lift.context, subject: target, sealed_at: lift.sealed_at };
  const msg = sealMessage({ ...head, legs });
  const ctx = new TextEncoder().encode(SEAL_CONTEXT);
  const [{ ml_dsa65, ml_dsa87 }, { slh_dsa_sha2_192s }] = await Promise.all([import("@noble/post-quantum/ml-dsa.js"), import("@noble/post-quantum/slh-dsa.js")]);
  const falcon = SUITES[suite].includes(FALCON_512_ROUND3) ? await loadFalcon() : null;
  const b64u = (u: Uint8Array) => Buffer.from(u).toString("base64url");
  return {
    ...head,
    legs: legs.map((l) => {
      if (!broken.includes(LEGS[l.alg].family)) return { ...l, sig: lift.legs.find((x) => x.alg === l.alg)?.sig ?? "" };
      if (l.alg === "ed25519") return { ...l, sig: b64u(edSign(null, msg, keys.ed25519)) };
      if (l.alg === "ml-dsa-65") return { ...l, sig: b64u(ml_dsa65.sign(msg, keys.mlDsa65!.secretKey, { context: ctx })) };
      // FN-DSA has no implementation here (src/crypto/artifactSignature.ts): a suite with its leg cannot seal, so cannot be forged.
      if (l.alg === "fn-dsa-512") throw new Error("no FN-DSA-512 implementation: a suite with an FN-DSA leg seals nothing to forge");
      if (l.alg === "ml-dsa-87") return { ...l, sig: b64u(ml_dsa87.sign(msg, keys.mlDsa87!.secretKey, { context: ctx })) };
      // Falcon round 3 (pre-standard, src/crypto/falcon.ts): no context string, the message begins with the context.
      if (l.alg === FALCON_512_ROUND3) return { ...l, sig: b64u(signFalconOffline(falcon!, msg, keys.falcon512Round3!.secretKey)) };
      // An experimental family's leg (src/crypto/pqzoo/): the drill plays its break with the real key, as for the others.
      if (l.alg !== "slh-dsa-sha2-192s") return { ...l, sig: b64u(zooModule(l.alg).sign(msg, keys.zoo![l.alg]!.secretKey)) };
      return { ...l, sig: b64u(slh_dsa_sha2_192s.sign(msg, keys.slhDsa.secretKey, { context: ctx })) };
    }),
  };
}

/** The default break drill: on the anchor seal, with throwaway keys. One genuine seal under the full suite. */
export function sealBreakDrill(allowed: readonly string[] = ANCHOR_SEAL_ALLOWED_SUITES): CryptoBreakDrill {
  let keys: SealKeys | null = null;
  let genuine: { subject: SealSubject; seal: SealRecord } | null = null;
  const prepare = async (): Promise<void> => {
    keys ??= await sealKeysFromSeeds({ ed25519: randomBytes(32), mlDsa65: randomBytes(32), slhDsa: randomBytes(72) });
    if (!genuine) { const s = subject(); genuine = { subject: s, seal: await sealRoot(s, keys, { suite: SUITE_FULL, allowedSuites: allowed }) }; }
  };
  return {
    name: "anchor-seal break drill (src/gameday/quantumBreak.ts)",
    prepare,
    async run(broken) {
      await prepare();
      if (!keys || !genuine) throw new Error("the break drill has no keys");
      const trust = sealTrustOf(keys);
      const target = subject();
      const forgeries: CryptoBreakResult["forgeries"] = [];
      const forged = new Map<string, SealRecord>();
      for (const suite of [SUITE_FULL, SUITE_NO_LATTICE] as const) {
        if (!allowed.includes(suite)) continue;
        const f = await forge(keys, suite, target, broken, genuine.seal);
        forged.set(suite, f);
        const v = await verifySeal(f, target, trustFor(trust, suite), { allowedSuites: allowed });
        forgeries.push({ what: `${suite} over another root, ${broken.join(" + ")} legs forged`, suite, falls: suiteFalls(suite, broken), refused: !v.ok, reason: v.ok ? "verified" : `${v.reason}: ${v.detail}` });
      }
      const t0 = performance.now();
      const cut = cutover(allowed, broken);
      const ms = Math.round((performance.now() - t0) * 1000) / 1000;
      const fallen = forgeries.find((f) => f.falls);
      let disabledRefused = true, disabledReason = "no suite fell";
      if (fallen) {
        // The same forgery, presented again after the cutover.
        const v = await verifySeal(forged.get(fallen.suite), target, trustFor(trust, fallen.suite as SealSuite), { allowedSuites: cut.allowed });
        disabledRefused = !v.ok;
        disabledReason = v.ok ? "verified" : `${v.reason}: ${v.detail}`;
      }
      const survivor = cut.allowed.find((s) => s === SUITE_FULL) ?? null;
      const still = survivor ? await verifySeal(genuine.seal, genuine.subject, trust, { allowedSuites: cut.allowed }) : { ok: false };
      return { forgeries, cutover: { disabled: cut.disabled, disabledRefused, disabledReason, survivorVerifies: still.ok, survivor, ms } };
    },
  };
}

export const quantumBreak: Scenario = {
  id: "quantum-break",
  title: "Quantum break of a family: forged legs refused, kill-switch cutover of a fallen suite",
  runbook: "docs/security/runbooks/quantum-break.md",
  // The attacker's own forging (SLH-DSA-SHA2-192s signing, seconds of CPU) falls inside the window: it is part of the
  // incident, not of the response; the cutover itself takes well under a millisecond (cutover.ms).
  targetContainMs: 60_000,
  async run(d: Drill, deps: GamedayDeps) {
    const drill = deps.cryptoBreak ?? sealBreakDrill();
    if (!deps.cryptoBreak) d.missing("crypto-drill of branch pq-hardening-2 (not on this base); the anchor-seal break drill stands in through the same interface");
    // Before the break: the drill's keys and a genuine seal (seconds of SLH-DSA signing: setup, not response), and a
    // hybrid checkpoint chain.
    await drill.prepare?.();
    if (!(await loadPq())) throw new Error("ML-DSA-65 (@noble/post-quantum) is not available: the drill cannot run");
    const k = generateKeyPairSync("ed25519").privateKey;
    const pub = rawPublicKey(k);
    const cp1 = signCheckpoint({ v: CHECKPOINT_SCHEMA, n: 1, entries: 0, head: GENESIS, ts: "2026-12-04T00:00:00.000Z", key_id: keyIdOf(pub), public_key: pub, prev: GENESIS }, k, pqSignerFor(k));

    d.inject("Shor's algorithm breaks elliptic curves: the attacker can make any Ed25519 signature");
    const phase1 = await drill.run(["elliptic-curve"]);
    for (const f of phase1.forgeries) d.check(`ec-forgery-${f.suite.includes("ml-dsa") ? "full" : "no-lattice"}`, "refusal", `a seal with only its Ed25519 leg forged is refused (${f.suite})`, f.refused, f.reason);
    const downgrade = signCheckpoint({ v: CHECKPOINT_SCHEMA, n: 2, entries: 0, head: GENESIS, ts: "2026-12-04T00:01:00.000Z", key_id: keyIdOf(pub), public_key: pub, prev: checkpointId(cp1) }, k);
    const walked = walkCheckpoints([cp1, downgrade], [pub]);
    d.check("checkpoint-downgrade-refused", "refusal", "an Ed25519-only checkpoint after the chain went hybrid is refused (downgrade)", walked.problem?.code === "downgrade", walked.problem ? `${walked.problem.code}: ${walked.problem.detail}` : "accepted");
    d.check("no-suite-falls-to-shor", "containment", "no allowed suite rests on elliptic curves alone: nothing to cut over", phase1.forgeries.every((f) => !f.falls) && phase1.cutover.disabled.length === 0, `disabled: ${phase1.cutover.disabled.join(", ") || "none"}`);

    // Phase 2: the hash-based family falls too (hypothetical): the no-lattice suite now rests on broken families only.
    const phase2 = await drill.run(["elliptic-curve", "hash-based"]);
    const fallen = phase2.forgeries.filter((f) => f.falls);
    d.check("fallen-suite-detected", "alert", "the drill sees that a forgery of the suite resting only on broken families would verify", fallen.length === 1 && !fallen[0]!.refused, fallen.map((f) => `${f.suite}: ${f.reason}`).join("; ") || "no suite fell");
    const standing = phase2.forgeries.filter((f) => !f.falls);
    d.check("standing-suite-refuses", "refusal", "the full suite still refuses the forgery through its ML-DSA-65 leg", standing.length === 1 && standing[0]!.refused, standing.map((f) => f.reason).join("; "));
    d.check("cutover-disables", "containment", "the kill switch takes the fallen suite out; its forgery is then refused as suite_disabled", phase2.cutover.disabled.length === 1 && phase2.cutover.disabledRefused && phase2.cutover.disabledReason.startsWith("suite_disabled"), `disabled ${phase2.cutover.disabled.join(", ") || "none"} in ${phase2.cutover.ms} ms: ${phase2.cutover.disabledReason}`);
    d.check("survivor-verifies", "containment", "a genuine seal under the surviving suite still verifies after the cutover", phase2.cutover.survivorVerifies, `${phase2.cutover.survivor ?? "no survivor"}: ${phase2.cutover.survivorVerifies ? "verifies" : "refused"}`);
  },
};
