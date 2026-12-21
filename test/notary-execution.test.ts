// The approval notaries in the money path (docs/security/approval-notary.md). The CFO's passkey is always required; on
// top of it, by amount: at or below the CFO's solo limit no notary; tier B any 1 of N1 (the Windows VPS), N2 (the Linux
// node); tier C 2 distinct of N1, N2, N3 (the offline recovery notary). A payment runs only with enough distinct pinned
// notaries' hybrid co-signatures over exactly its terms, its request id and the policy every online notary recorded.
// The notaries run in-process (notary/src), reached through a fake transport: no network. Each refusal is a payment that
// does not move: no transfer at the (in-memory) Airwallex.
import { describe, expect, it } from "vitest";
import { executeInvoicePayment } from "../src/executors/invoicePayment.js";
import { execute } from "../src/executors/index.js";
import { replacementRequestId } from "../src/payouts/requestId.js";
import { askNotaries, useNotaryTransport } from "../src/notary/client.js";
import { adoptNotaryPolicy, cosignatureSha256, notaryNeed, notaryRefusal, notaryRefusalDetail, notaryRequirement, NOTARY_TABLES, setNotaryUrl } from "../src/notary/guard.js";
import { runDetectors } from "../src/guard/detectors.js";
import { blockedApprovals } from "../src/policy/blocked.js";
import { runnerEvents } from "../src/guard/runner.js";
import { notaryEnrolmentBundle, proposeNotaryEnrolment, defaultQuorum } from "../src/notary/enrolment.js";
import { canonicalTerms, termsHash, type Terms } from "../src/lib/terms.js";
import type { DB } from "../src/db/open.js";
import type { PolicyReceipt } from "../src/notary/cosignature.js";
import { cosign, type Cosignature } from "../notary/src/cosign.js";
import { sha256Hex } from "../notary/src/canonical.js";
import { enrolOnConsole } from "../notary/src/notarize.js";
import { audit } from "../src/audit/log.js";
import { useNotaryGenesis } from "../src/notary/policyChain.js";
import { approveWith, COMPANY, enrolPasskey, inProcessNotary, notaryWorld, pinOf, routed, URLS, type NotaryName } from "./support/notaryWorld.js";

const NEED = "must co-sign these exact terms";
/** Sentinel Guard's signed-terms-tamper finding on this ledger's audit rows (src/guard/detectors.ts), or undefined. */
const tamper = (db: DB) => runDetectors(runnerEvents(db, new Date()), new Date()).find((f) => f.kind === "signed-terms-tamper");
const checks = (db: DB) => events(db, "execution.refused_unsigned").map((e) => (JSON.parse(e.payload_json) as { check?: string }).check);
const events = (db: DB, event: string) => db.prepare("SELECT subject, payload_json FROM audit_log WHERE event = ? ORDER BY seq").all(event) as { subject: string; payload_json: string }[];
const status = (db: DB, id: string) => (db.prepare("SELECT status FROM proposals WHERE proposal_id = ?").get(id) as { status: string }).status;
const hub = { fetch: () => { throw new Error("no network in tests"); }, log: () => {}, env: {} } as unknown as Parameters<typeof execute>[3];
type World = Awaited<ReturnType<typeof notaryWorld>>;
const run = (w: World) => execute(w.db, w.proposalId, undefined, hub, { rail: w.rail, sim: w.rail });
const POLICY = (w: World) => ({ currency: "EUR", max_amount: "100000.00", min_people: "1" as const, payees: [w.terms.beneficiary_id], max_window_hours: "24" });
const shaOf = (w: World) => termsHash(w.terms as unknown as Terms);
const policyOf = (w: World) => notaryRequirement(w.db)!.policySha256;
/** A genuine co-signature by notary `name` over this payment, under the policy in force (or `o` instead). */
const cosignBy = (w: World, name: NotaryName, o: { sha?: string; at?: Date } = {}) => cosign(w.notaries[name].keys, o.sha ?? shaOf(w), policyOf(w), w.terms.transfer_request_id, (o.at ?? new Date()).toISOString());
/** Stores a co-signature as askNotaries would after verifying it: the guard must re-verify it anyway (a database writer). */
function store(w: World, c: object): void {
  w.db.exec(NOTARY_TABLES);
  const json = JSON.stringify(c);
  w.db.prepare("INSERT OR REPLACE INTO notary_cosignatures VALUES (?, ?, ?, ?, ?, ?, ?)").run(cosignatureSha256(json), w.proposalId, shaOf(w), w.terms.transfer_request_id, (c as { key_id: string }).key_id, json, new Date().toISOString());
}
const clear = (w: World) => w.db.exec("DELETE FROM notary_cosignatures");
/** Flips one byte of a base64url signature. */
const flip = (b64: string) => { const b = Buffer.from(b64, "base64url"); b[10] = b[10]! ^ 0x01; return b.toString("base64url"); };

describe("tier B (above the CFO's solo limit): the CFO and any 1 of N1, N2", () => {
  it("pays when all is valid: N1 co-signs, both halves verify with N1's pinned keys, one transfer; N2 is not needed", async () => {
    const w = await notaryWorld();
    useNotaryTransport(w.db, routed(w.notaries));
    await run(w);
    expect(status(w.db, w.proposalId)).toBe("EXECUTED");
    expect(w.rail.transfers).toHaveLength(1);
    expect(w.rail.transfers[0]!.requestId).toBe(w.terms.transfer_request_id);
    expect(w.notaries.N1.calls.map((c) => c.path)).toEqual(["/v1/notarize"]);
    expect(w.notaries.N2.calls).toEqual([]);
    const sent = JSON.parse(w.notaries.N1.calls[0]!.body) as { terms: string; terms_sha256: string; request_id: string; company: string };
    expect(sha256Hex(sent.terms)).toBe(sent.terms_sha256);
    expect(sent).toMatchObject({ company: COMPANY, terms_sha256: shaOf(w), request_id: w.terms.transfer_request_id });
    expect(events(w.db, "notary.cosigned")).toHaveLength(1);
    // The notary's log names the hash and request id, never the terms or a signature.
    const line = JSON.stringify(w.notaries.N1.logs);
    expect(line).toContain(sent.terms_sha256);
    expect(line).not.toContain("Stockline");
    expect(line).not.toContain(sent.terms.slice(0, 40));
  }, 60_000);

  it("N1 down: N2 co-signs and the payment runs", async () => {
    const w = await notaryWorld();
    useNotaryTransport(w.db, routed(w.notaries, new Set(["N1"])));
    await run(w);
    expect(w.rail.transfers).toHaveLength(1);
    expect(events(w.db, "notary.unreachable")).toHaveLength(1);
    expect(w.notaries.N2.calls).toHaveLength(1);
  }, 60_000);

  it("refused when no notary can be reached: fail closed, nothing reaches Airwallex; the same approval pays once one answers", async () => {
    const w = await notaryWorld();
    useNotaryTransport(w.db, routed(w.notaries, new Set(["N1", "N2"])));
    await expect(run(w)).rejects.toThrow(NEED);
    expect(w.rail.transfers).toEqual([]);
    expect(status(w.db, w.proposalId)).toBe("APPROVED");
    expect(events(w.db, "execution.refused_unsigned").some((e) => e.subject === w.proposalId)).toBe(true);
    // An outage, not a tamper (review C4): no co-signature on record, the check says so, and the guard finds nothing.
    expect(notaryRefusalDetail(w.db, w.proposalId)?.check).toBe("notary_unsigned");
    expect(checks(w.db)).toEqual(["notary_unsigned"]);
    expect(blockedApprovals(w.db).find((b) => b.proposal_id === w.proposalId)).toMatchObject({ check: "notary_unsigned", severity: "warning" });
    expect(tamper(w.db)).toBeUndefined();
    useNotaryTransport(w.db, routed(w.notaries, new Set(["N1"])));
    await run(w);
    expect(w.rail.transfers).toHaveLength(1);
  }, 60_000);

  it("N3, the recovery notary, does not count in tier B", async () => {
    const w = await notaryWorld();
    store(w, cosignBy(w, "N3"));
    expect(notaryRefusal(w.db, w.proposalId)).toContain("N3 does not count above EUR 100.00");
    await expect(executeInvoicePayment(w.db, w.rail, w.rail, w.proposalId)).rejects.toThrow(NEED);
    expect(w.rail.transfers).toEqual([]);
  }, 60_000);
});

describe("tier C (above the higher threshold): the CFO and 2 distinct of N1, N2, N3", () => {
  const tierC = { tiers: ["50.00", "200.00"] as [string, string] };

  it("pays with N1 and N2", async () => {
    const w = await notaryWorld(tierC);
    useNotaryTransport(w.db, routed(w.notaries));
    await run(w);
    expect(w.rail.transfers).toHaveLength(1);
    expect([w.notaries.N1.calls.length, w.notaries.N2.calls.length, w.notaries.N3.calls.length]).toEqual([1, 1, 0]);
  }, 60_000);

  it("refused with N1 only (N2 down, N3 offline)", async () => {
    const w = await notaryWorld(tierC);
    useNotaryTransport(w.db, routed(w.notaries, new Set(["N2"])));
    expect(await askNotaries(w.db, w.proposalId)).toMatchObject({ outcome: "short", detail: expect.stringContaining("N3: no URL (offline)") as unknown as string });
    expect(notaryRefusal(w.db, w.proposalId)).toContain("2 distinct notaries of N1, N2, N3 must co-sign these exact terms");
    expect(notaryRefusal(w.db, w.proposalId)).toContain("only N1 did");
    await expect(run(w)).rejects.toThrow("only N1 did");
    expect(w.rail.transfers).toEqual([]);
  }, 60_000);

  it("refused with two co-signatures from the same notary: a notary counts once per key", async () => {
    const w = await notaryWorld(tierC);
    store(w, cosignBy(w, "N1", { at: new Date(Date.now() - 60_000) }));
    store(w, cosignBy(w, "N1"));
    expect(w.db.prepare("SELECT COUNT(*) AS n FROM notary_cosignatures").get()).toEqual({ n: 2 });
    expect(notaryRefusal(w.db, w.proposalId)).toContain("only N1 did");
    await expect(executeInvoicePayment(w.db, w.rail, w.rail, w.proposalId)).rejects.toThrow(NEED);
    expect(w.rail.transfers).toEqual([]);
    // And asked again, N1 gives back the same co-signature, never a second one.
    useNotaryTransport(w.db, routed(w.notaries));
    const body = JSON.stringify({ v: "purser.notarize/v2", hybrid_required: false, company: COMPANY, terms: canonicalTerms(w.terms as unknown as Terms), terms_sha256: shaOf(w), request_id: w.terms.transfer_request_id, assertions: (w.db.prepare("SELECT assertion_json FROM passkey_assertions WHERE proposal_id = ?").all(w.proposalId) as { assertion_json: string }[]).map((r) => JSON.parse(r.assertion_json) as unknown) });
    const a = JSON.parse((await w.notaries.N1.transport(`${URLS.N1}/v1/notarize`, body)).text) as { cosignature: Cosignature };
    const b = JSON.parse((await w.notaries.N1.transport(`${URLS.N1}/v1/notarize`, body)).text) as { again: boolean; cosignature: Cosignature };
    expect(b).toMatchObject({ again: true, cosignature: a.cosignature });
  }, 60_000);

  it("N3 substitutes when N2 is down: the recovery ceremony gives it a URL, N1 and N3 co-sign, the payment runs", async () => {
    const w = await notaryWorld(tierC);
    useNotaryTransport(w.db, routed(w.notaries, new Set(["N2"])));
    await expect(run(w)).rejects.toThrow("only N1 did");
    setNotaryUrl(w.db, "N3", URLS.N3, "cli");
    await run(w);
    expect(w.rail.transfers).toHaveLength(1);
    expect(w.notaries.N3.calls).toHaveLength(1);
    expect(events(w.db, "notary.url_set").map((e) => e.subject)).toEqual(["N3"]);
  }, 60_000);
});

describe("what a co-signature must be", () => {
  it("refused when the co-signature is over other terms (one cent more); and a notary refuses terms the CFO did not sign", async () => {
    const w = await notaryWorld();
    const other = { ...w.terms, amount: "240.01" } as unknown as Terms;
    store(w, cosignBy(w, "N1", { sha: termsHash(other) }));
    expect(notaryRefusal(w.db, w.proposalId)).toContain("the notary co-signed other terms");
    await expect(executeInvoicePayment(w.db, w.rail, w.rail, w.proposalId)).rejects.toThrow("the notary co-signed other terms");
    expect(w.rail.transfers).toEqual([]);
    // Cloudflare's side shows the CFO one proposal and sends the notary another: the notary recomputes the hash and
    // checks the CFO's signature over what it was sent, not over what it is told.
    const assertions = (w.db.prepare("SELECT assertion_json FROM passkey_assertions WHERE proposal_id = ?").all(w.proposalId) as { assertion_json: string }[]).map((r) => JSON.parse(r.assertion_json) as unknown);
    const ask = async (terms: string, sha: string) => JSON.parse((await w.notaries.N1.transport(`${URLS.N1}/v1/notarize`, JSON.stringify({ v: "purser.notarize/v2", hybrid_required: false, company: COMPANY, terms, terms_sha256: sha, request_id: w.terms.transfer_request_id, assertions }))).text) as { ok: boolean; code: string; reason: string };
    expect(await ask(canonicalTerms(other), shaOf(w))).toMatchObject({ ok: false, code: "hash_mismatch" });
    const signedOther = await ask(canonicalTerms(other), termsHash(other));
    expect(signedOther).toMatchObject({ ok: false, code: "not_approved" });
    expect(signedOther.reason).toContain("the passkey signed other terms");
  }, 60_000);

  it("refused when the co-signature is from a notary key not in the pinned set (another notary, or the key id forged)", async () => {
    const w = await notaryWorld();
    const impostor = inProcessNotary();
    // The impostor at N1's address, holding the same enrolment: Purser does not accept its answer.
    const held = w.notaries.N1.store.active(COMPANY, new Date())!;
    impostor.store.addEnrolment({ company: held.company, version: held.version, terms: held.terms, terms_sha256: held.terms_sha256, accepted_at: held.accepted_at, active_from: held.active_from, via: "console" });
    const fake = { ...w.notaries, N1: impostor, N2: impostor };
    expect(await askNotaries(w.db, w.proposalId, { transport: routed(fake) })).toMatchObject({ outcome: "short" });
    expect(w.db.prepare("SELECT COUNT(*) AS n FROM notary_cosignatures").get()).toEqual({ n: 0 });
    // Stored anyway (a database writer): the guard re-verifies and refuses, by key and by signature.
    const foreign = cosign(impostor.keys, shaOf(w), policyOf(w), w.terms.transfer_request_id, new Date().toISOString());
    store(w, foreign);
    expect(notaryRefusal(w.db, w.proposalId)).toContain("which is not in the pinned set");
    clear(w);
    store(w, { ...foreign, key_id: w.notaries.N1.keys.keyId });
    expect(notaryRefusal(w.db, w.proposalId)).toContain("N1: the Ed25519 half of the co-signature does not verify");
    // A forged co-signature on record is a tamper, not an outage (review C4): its own check, critical for the guard at once.
    expect(notaryRefusalDetail(w.db, w.proposalId)?.check).toBe("notary_tampered");
    await expect(executeInvoicePayment(w.db, w.rail, w.rail, w.proposalId)).rejects.toThrow(NEED);
    expect(w.rail.transfers).toEqual([]);
    expect(checks(w.db)).toContain("notary_tampered");
    expect(tamper(w.db)?.severity).toBe("critical");
    // /health shows it as a critical blocked approval: the check code is passed in, never read from the words (sentinel-notary).
    expect(blockedApprovals(w.db).find((b) => b.proposal_id === w.proposalId)).toMatchObject({ check: "notary_tampered", severity: "critical" });
  }, 60_000);

  it("refused when either half is invalid: the ML-DSA-65 half, the Ed25519 half; the genuine one pays", async () => {
    const w = await notaryWorld();
    const good = cosignBy(w, "N1");
    store(w, { ...good, ml_dsa_65: flip(good.ml_dsa_65) });
    expect(notaryRefusal(w.db, w.proposalId)).toContain("the ML-DSA-65 half of the co-signature does not verify");
    clear(w);
    store(w, { ...good, ed25519: flip(good.ed25519) });
    expect(notaryRefusal(w.db, w.proposalId)).toContain("the Ed25519 half of the co-signature does not verify");
    clear(w);
    // A notary answer with a broken half is not stored either.
    const broken = async (url: string, body: string) => {
      const r = await routed(w.notaries)(url, body);
      const a = JSON.parse(r.text) as { cosignature: { ml_dsa_65: string } };
      a.cosignature.ml_dsa_65 = flip(a.cosignature.ml_dsa_65);
      return { status: r.status, text: JSON.stringify(a) };
    };
    expect(await askNotaries(w.db, w.proposalId, { transport: broken })).toMatchObject({ outcome: "short", detail: expect.stringContaining("ML-DSA-65") as unknown as string });
    await expect(executeInvoicePayment(w.db, w.rail, w.rail, w.proposalId)).rejects.toThrow(NEED);
    expect(w.rail.transfers).toEqual([]);
    store(w, good);
    await executeInvoicePayment(w.db, w.rail, w.rail, w.proposalId);
    expect(w.rail.transfers).toHaveLength(1);
  }, 60_000);

  it("refused when a co-signature is replayed for a second payout: another request id, a replacement", async () => {
    const w = await notaryWorld();
    useNotaryTransport(w.db, routed(w.notaries));
    expect(await askNotaries(w.db, w.proposalId)).toMatchObject({ outcome: "cosigned" });
    const rid = w.terms.transfer_request_id;
    w.db.prepare("UPDATE notary_cosignatures SET request_id = ?").run(replacementRequestId(rid));
    expect(notaryRefusal(w.db, w.proposalId)).toContain("none is on record");
    w.db.prepare("UPDATE notary_cosignatures SET request_id = ?").run(rid);
    expect(notaryRefusal(w.db, w.proposalId)).toBeNull();
    expect(notaryRefusal(w.db, w.proposalId, new Date(), { replacement: true })).toContain("co-signed the first payout only");
    await executeInvoicePayment(w.db, w.rail, w.rail, w.proposalId);
    await expect(executeInvoicePayment(w.db, w.rail, w.rail, w.proposalId)).rejects.toThrow();
    expect(w.rail.transfers).toHaveLength(1);
  }, 60_000);
});

describe("the CFO's key and the notary policy cannot be changed from Cloudflare's side", () => {
  it("refused when Cloudflare's side swaps the CFO's key: the notaries' pinned key differs", async () => {
    const w = await notaryWorld({ approve: false });
    // Whoever controls the deployment enrols a passkey of their own in place of the CFO's and approves with it: Purser's
    // own checks pass.
    const attacker = await enrolPasskey(w.db, "cfo", new Date(), { replace: true });
    await approveWith(w.db, attacker, w.proposalId);
    expect(status(w.db, w.proposalId)).toBe("APPROVED");
    useNotaryTransport(w.db, routed(w.notaries));
    const asked = await askNotaries(w.db, w.proposalId);
    expect(asked.outcome).toBe("short");
    expect(asked.detail).toContain("a key the notary has not pinned");
    await expect(run(w)).rejects.toThrow(NEED);
    expect(w.rail.transfers).toEqual([]);
  }, 60_000);

  it("a policy change signed on Cloudflare's side only is refused: by the notaries, and by adoption", async () => {
    const w = await notaryWorld({ approve: false });
    const attacker = await enrolPasskey(w.db, "cfo", new Date(), { replace: true });
    await approveWith(w.db, attacker, w.proposalId);
    const pins = { N1: pinOf(w.notaries.N1.keys), N2: pinOf(w.notaries.N2.keys), N3: pinOf(w.notaries.N3.keys) };
    // A lowered policy: everything above EUR 100000 only (no notary for this payment), signed with the swapped key.
    const lowered = proposeNotaryEnrolment(w.db, { company: COMPANY, version: "2", policy: POLICY(w), quorum: defaultQuorum(pins, "100000.00", "200000.00") });
    await approveWith(w.db, attacker, lowered.proposal_id);
    const bundle = notaryEnrolmentBundle(w.db, lowered.proposal_id);
    // 1. The online notaries refuse to record it: not signed by the CFO keys they pinned.
    for (const n of ["N1", "N2"] as const) {
      const r = JSON.parse((await w.notaries[n].transport(`${URLS[n]}/v1/enrol`, JSON.stringify(bundle))).text) as { ok: boolean; code: string };
      expect(r).toMatchObject({ ok: false, code: "not_approved" });
    }
    // 2. Purser does not adopt it: the CFO keys pinned in version 1 did not sign it, receipts or not.
    expect(() => adoptNotaryPolicy(w.db, { terms: bundle.terms, assertions: bundle.assertions, receipts: [], urls: {} }, "cli")).toThrow("version 2 is not approved by the CFO's passkeys pinned in version 1");
    const own = { N1: inProcessNotary(), N2: inProcessNotary(), N3: inProcessNotary() };
    const theirs = proposeNotaryEnrolment(w.db, { company: COMPANY, version: "3", policy: POLICY(w), quorum: defaultQuorum({ N1: pinOf(own.N1.keys), N2: pinOf(own.N2.keys), N3: pinOf(own.N3.keys) }, "100000.00", "200000.00") });
    await approveWith(w.db, attacker, theirs.proposal_id);
    const theirBundle = notaryEnrolmentBundle(w.db, theirs.proposal_id);
    const theirReceipts = [own.N1, own.N2].map((n) => { const r = enrolOnConsole(n.deps, theirBundle, { replace: false }); if (!r.ok) throw new Error(r.reason); return r.receipt; });
    expect(() => adoptNotaryPolicy(w.db, { terms: theirBundle.terms, assertions: theirBundle.assertions, receipts: theirReceipts, urls: {} }, "cli")).toThrow("not approved by the CFO's passkeys pinned in version 1");
    expect(notaryRequirement(w.db)!.doc.version).toBe("1");
  }, 60_000);

  it("a single notary cannot change the policy either: a change the CFO signed, recorded by N1 alone, is not adopted", async () => {
    const w = await notaryWorld();
    const pins = { N1: pinOf(w.notaries.N1.keys), N2: pinOf(w.notaries.N2.keys), N3: pinOf(w.notaries.N3.keys) };
    const own = inProcessNotary();
    // N1 (compromised, say) records a version that swaps N2 for a notary of its own; the real N2 never recorded it.
    const change = proposeNotaryEnrolment(w.db, { company: COMPANY, version: "2", policy: POLICY(w), quorum: defaultQuorum({ ...pins, N2: pinOf(own.keys) }, "100.00", "1000.00") });
    await approveWith(w.db, w.cfo, change.proposal_id);
    const bundle = notaryEnrolmentBundle(w.db, change.proposal_id);
    const r1 = enrolOnConsole(w.notaries.N1.deps, bundle, { replace: true });
    const rOwn = enrolOnConsole(own.deps, bundle, { replace: false });
    if (!r1.ok || !rOwn.ok) throw new Error("console enrolment failed");
    expect(() => adoptNotaryPolicy(w.db, { terms: bundle.terms, assertions: bundle.assertions, receipts: [r1.receipt, rOwn.receipt], urls: {} }, "cli")).toThrow("version 2: N2 of version 1 has not recorded it");
  }, 60_000);

  it("a database writer who writes their own policy, receipts, audit row and co-signatures is refused: the chain does not reach the genesis pin", async () => {
    const w = await notaryWorld({ approve: false });
    // The attack (money-path review, 4 Dec, finding 1): swap the CFO's passkey row, approve with it, then write a policy
    // pinning the attacker's own notaries with self-issued receipts, a correctly hash-chained notary.policy_adopted row,
    // and the attacker notaries' co-signatures of the payment.
    const attacker = await enrolPasskey(w.db, "cfo", new Date(), { replace: true });
    await approveWith(w.db, attacker, w.proposalId);
    const own = { N1: inProcessNotary(), N2: inProcessNotary(), N3: inProcessNotary() };
    const forged = (version: string) => {
      const p = proposeNotaryEnrolment(w.db, { company: COMPANY, version, policy: POLICY(w), quorum: defaultQuorum({ N1: pinOf(own.N1.keys), N2: pinOf(own.N2.keys), N3: pinOf(own.N3.keys) }, "100.00", "1000.00") });
      return p;
    };
    const sign = async (id: string) => { await approveWith(w.db, attacker, id); return notaryEnrolmentBundle(w.db, id); };
    const receiptsFor = (b: { terms: string; assertions: unknown[] }) => [own.N1, own.N2, own.N3].map((n) => { const r = enrolOnConsole(n.deps, b, { replace: true }); if (!r.ok) throw new Error(r.reason); return r.receipt; });
    const writeLink = (version: number, b: { terms: string; assertions: unknown[] }, receipts: unknown[]) => {
      w.db.prepare("INSERT OR REPLACE INTO notary_policy_links (version, policy_terms, policy_sha256, assertions_json, receipts_json, adopted_at, adopted_by) VALUES (?, ?, ?, ?, ?, ?, 'cli')")
        .run(version, b.terms, sha256Hex(b.terms), JSON.stringify(b.assertions), JSON.stringify(receipts), new Date().toISOString());
      // A correctly hash-chained audit row (the log's own writer): the append-only triggers do not stop an INSERT.
      audit(w.db, "cli", "notary.policy_adopted", COMPANY, { policy_sha256: sha256Hex(b.terms), version: String(version) });
    };
    const attackerCosign = (policySha: string) => {
      w.db.prepare("DELETE FROM notary_cosignatures").run();
      for (const n of [own.N1, own.N2]) store(w, cosign(n.keys, shaOf(w), policySha, w.terms.transfer_request_id, new Date().toISOString()));
    };
    const pay = async () => {
      const seen: string[] = [];
      useNotaryTransport(w.db, async (url, body) => { seen.push(url); return routed(w.notaries)(url, body); });
      await expect(run(w)).rejects.toThrow("no payment out runs");
      expect(w.rail.transfers).toEqual([]);
      expect(seen).toEqual([]); // nothing is asked of a notary under a policy that does not stand
    };

    // A. Version 1 replaced by the attacker's own: it is not the genesis pinned outside the database.
    const v1 = await sign(forged("1").proposal_id);
    const v1Receipts = receiptsFor(v1);
    writeLink(1, v1, v1Receipts);
    attackerCosign(sha256Hex(v1.terms));
    expect(notaryRefusal(w.db, w.proposalId)).toContain("version 1 is not the genesis policy pinned outside the database");
    // A policy chain that does not stand is a tamper (review C4): its own check, and critical for the guard.
    expect(notaryRefusalDetail(w.db, w.proposalId)?.check).toBe("notary_tampered");
    await pay();
    expect(checks(w.db)).toContain("notary_tampered");
    expect(tamper(w.db)?.severity).toBe("critical");

    // B. The real version 1 restored and the attacker's appended as version 2: not signed by the CFO keys version 1 pins.
    w.db.prepare("DELETE FROM notary_policy_links").run();
    writeLink(1, w.bundle, w.receipts);
    const v2 = await sign(forged("2").proposal_id);
    writeLink(2, v2, receiptsFor(v2));
    attackerCosign(sha256Hex(v2.terms));
    expect(notaryRefusal(w.db, w.proposalId)).toContain("version 2 is not approved by the CFO's passkeys pinned in version 1");
    await pay();

    // C. Every version deleted: the pin outside the database still says one exists, so nothing pays out.
    w.db.prepare("DELETE FROM notary_policy_links").run();
    expect(notaryRefusal(w.db, w.proposalId)).toContain("a genesis pin is set, and no notary policy is in the database");
    await pay();

    // D. The attacker's chain with no pin at all (the pin removed too) still refuses: a policy without a pin stands for nothing.
    writeLink(1, v1, v1Receipts);
    attackerCosign(sha256Hex(v1.terms));
    useNotaryGenesis(w.db, []);
    expect(notaryRefusal(w.db, w.proposalId)).toContain("no genesis pin of the notary policy is held outside the database");
    await pay();
    // Only the pin's own holder can move it (the runner's environment; a Worker secret): with the attacker's genesis
    // pinned, their chain stands. That is the limit the threat model states.
    useNotaryGenesis(w.db, [sha256Hex(v1.terms)]);
    expect(notaryRefusal(w.db, w.proposalId)).toBeNull();
  }, 120_000);

  it("a change the CFO signed, recorded by both online notaries, counts after their delay", async () => {
    const w = await notaryWorld();
    const pins = { N1: pinOf(w.notaries.N1.keys), N2: pinOf(w.notaries.N2.keys), N3: pinOf(w.notaries.N3.keys) };
    const raised = proposeNotaryEnrolment(w.db, { company: COMPANY, version: "2", policy: POLICY(w), quorum: defaultQuorum(pins, "100.00", "200.00") });
    await approveWith(w.db, w.cfo, raised.proposal_id);
    const bundle = notaryEnrolmentBundle(w.db, raised.proposal_id);
    const receipts: PolicyReceipt[] = [];
    for (const n of ["N1", "N2"] as const) {
      const r = JSON.parse((await w.notaries[n].transport(`${URLS[n]}/v1/enrol`, JSON.stringify(bundle))).text) as { ok: boolean; receipt: PolicyReceipt };
      expect(r.ok).toBe(true);
      receipts.push(r.receipt);
    }
    const adopt = (now?: Date) => adoptNotaryPolicy(w.db, { terms: bundle.terms, assertions: bundle.assertions, receipts, urls: { N1: URLS.N1, N2: URLS.N2 } }, "cli", now);
    expect(() => adopt()).toThrow("counts at the notaries only from");
    adopt(new Date(Date.now() + 25 * 3_600_000));
    expect(events(w.db, "notary.policy_adopted")).toHaveLength(2);
    expect(notaryRequirement(w.db)!.doc.version).toBe("2");
  }, 60_000);

  it("after a policy change, a co-signature under the earlier verified version is old, not forged: refused, not enough co-signatures yet (sentinel-notary)", async () => {
    const w = await notaryWorld();
    const rid = w.terms.transfer_request_id;
    const v1 = policyOf(w);
    // N1 co-signed under version 1; then the policy changes (N3 offline throughout).
    const oldCos = cosign(w.notaries.N1.keys, shaOf(w), v1, rid, new Date().toISOString());
    const pins = { N1: pinOf(w.notaries.N1.keys), N2: pinOf(w.notaries.N2.keys), N3: pinOf(w.notaries.N3.keys) };
    const changed = proposeNotaryEnrolment(w.db, { company: COMPANY, version: "2", policy: POLICY(w), quorum: defaultQuorum(pins, "100.00", "200.00") });
    await approveWith(w.db, w.cfo, changed.proposal_id);
    const bundle = notaryEnrolmentBundle(w.db, changed.proposal_id);
    const receipts: PolicyReceipt[] = [];
    for (const n of ["N1", "N2"] as const) receipts.push((JSON.parse((await w.notaries[n].transport(`${URLS[n]}/v1/enrol`, JSON.stringify(bundle))).text) as { receipt: PolicyReceipt }).receipt);
    const later = new Date(Date.now() + 25 * 3_600_000);
    adoptNotaryPolicy(w.db, { terms: bundle.terms, assertions: bundle.assertions, receipts, urls: { N1: URLS.N1, N2: URLS.N2 } }, "cli", later);
    expect(notaryRequirement(w.db)!.doc.version).toBe("2");
    clear(w);
    store(w, oldCos);
    // Refused (it counts under no policy in force), but as "not enough co-signatures yet", never as a forgery.
    expect(notaryRefusalDetail(w.db, w.proposalId, later)).toMatchObject({ check: "notary_unsigned", reason: expect.stringContaining("under an earlier version of the notary policy") });
    // The same, with a signature that does not verify: forged, whatever version it names.
    clear(w);
    store(w, { ...oldCos, ed25519: oldCos.ed25519.slice(0, -4) + (oldCos.ed25519.endsWith("AAAA") ? "BBBB" : "AAAA") });
    expect(notaryRefusalDetail(w.db, w.proposalId, later)?.check).toBe("notary_tampered");
    // From a key no version ever pinned, under version 1: forged.
    clear(w);
    store(w, cosign(inProcessNotary().keys, shaOf(w), v1, rid, new Date().toISOString()));
    expect(notaryRefusalDetail(w.db, w.proposalId, later)?.check).toBe("notary_tampered");
  }, 60_000);
});

describe("unchanged where the notaries are not needed", () => {
  it("at or below the CFO's solo limit the notaries are not asked and the payment runs as before", async () => {
    const w = await notaryWorld({ tiers: ["240.00", "1000.00"] });
    let asked = 0;
    useNotaryTransport(w.db, async (u, b) => { asked += 1; return routed(w.notaries)(u, b); });
    await run(w);
    expect(asked).toBe(0);
    expect(w.rail.transfers).toHaveLength(1);
  }, 60_000);

  it("off by default: a company without a notary policy pays as before", async () => {
    const w = await notaryWorld({ adopt: false });
    expect(notaryRequirement(w.db)).toBeNull();
    expect(notaryRefusal(w.db, w.proposalId)).toBeNull();
    await executeInvoicePayment(w.db, w.rail, w.rail, w.proposalId);
    expect(w.rail.transfers).toHaveLength(1);
  }, 60_000);

  it("the notaries' own policy: an amount above its limit, or a payee off its allow-list, is refused there", async () => {
    const low = await notaryWorld({ policy: { max_amount: "200.00" } });
    expect(await askNotaries(low.db, low.proposalId, { transport: routed(low.notaries) })).toMatchObject({ outcome: "short", detail: expect.stringContaining("policy_amount") as unknown as string });
    const other = await notaryWorld({ policy: { payees: ["some-other-beneficiary"] } });
    expect(await askNotaries(other.db, other.proposalId, { transport: routed(other.notaries) })).toMatchObject({ outcome: "short", detail: expect.stringContaining("policy_payee") as unknown as string });
    await expect(executeInvoicePayment(other.db, other.rail, other.rail, other.proposalId)).rejects.toThrow(NEED);
    expect(other.rail.transfers).toEqual([]);
  }, 60_000);

  it("which payments need the notaries: by amount and currency; never a kind that moves no money out", async () => {
    const w = await notaryWorld();
    const s = notaryRequirement(w.db)!;
    expect(notaryNeed(s, { kind: "invoice_payment", amount: "100.00", currency: "EUR" })).toBeNull();
    expect(notaryNeed(s, { kind: "invoice_payment", amount: "100.01", currency: "EUR" })).toContain("above EUR 100.00");
    expect(notaryNeed(s, { kind: "invoice_payment", amount: "1000.01", currency: "EUR" })).toContain("above EUR 1000.00");
    expect(notaryNeed(s, { kind: "supplier_payment", amount: "5.00", currency: "USD" })).toContain("another currency");
    expect(notaryNeed(s, { kind: "payment_batch" })).toContain("an amount the guard cannot read");
    for (const kind of ["policy_change", "payee_change", "notary_enrolment", "fx_conversion"]) expect(notaryNeed(s, { kind })).toBeNull();
  }, 60_000);
});
