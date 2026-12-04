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
import { adoptNotaryPolicy, cosignatureSha256, notaryNeed, notaryRefusal, notaryRequirement, NOTARY_TABLES, setNotaryUrl } from "../src/notary/guard.js";
import { notaryEnrolmentBundle, proposeNotaryEnrolment, defaultQuorum } from "../src/notary/enrolment.js";
import { canonicalTerms, termsHash, type Terms } from "../src/lib/terms.js";
import type { DB } from "../src/db/open.js";
import type { PolicyReceipt } from "../src/notary/cosignature.js";
import { cosign, type Cosignature } from "../notary/src/cosign.js";
import { sha256Hex } from "../notary/src/canonical.js";
import { enrolOnConsole } from "../notary/src/notarize.js";
import { approveWith, COMPANY, enrolPasskey, inProcessNotary, notaryWorld, pinOf, routed, URLS, type NotaryName } from "./support/notaryWorld.js";

const NEED = "must co-sign these exact terms";
const events = (db: DB, event: string) => db.prepare("SELECT subject, payload_json FROM audit_log WHERE event = ? ORDER BY seq").all(event) as { subject: string; payload_json: string }[];
const status = (db: DB, id: string) => (db.prepare("SELECT status FROM proposals WHERE proposal_id = ?").get(id) as { status: string }).status;
const hub = { fetch: () => { throw new Error("no network in tests"); }, log: () => {}, env: {} } as unknown as Parameters<typeof execute>[3];
type World = Awaited<ReturnType<typeof notaryWorld>>;
const run = (w: World) => execute(w.db, w.proposalId, undefined, hub, { rail: w.rail, sim: w.rail });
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
    const body = JSON.stringify({ company: COMPANY, terms: canonicalTerms(w.terms as unknown as Terms), terms_sha256: shaOf(w), request_id: w.terms.transfer_request_id, assertions: (w.db.prepare("SELECT assertion_json FROM passkey_assertions WHERE proposal_id = ?").all(w.proposalId) as { assertion_json: string }[]).map((r) => JSON.parse(r.assertion_json) as unknown) });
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
    const ask = async (terms: string, sha: string) => JSON.parse((await w.notaries.N1.transport(`${URLS.N1}/v1/notarize`, JSON.stringify({ company: COMPANY, terms, terms_sha256: sha, request_id: w.terms.transfer_request_id, assertions }))).text) as { ok: boolean; code: string; reason: string };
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
    await expect(executeInvoicePayment(w.db, w.rail, w.rail, w.proposalId)).rejects.toThrow(NEED);
    expect(w.rail.transfers).toEqual([]);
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

  it("a policy change signed on Cloudflare's side only is refused: by the notaries, by adoption, and by the guard", async () => {
    const w = await notaryWorld({ approve: false });
    const attacker = await enrolPasskey(w.db, "cfo", new Date(), { replace: true });
    await approveWith(w.db, attacker, w.proposalId);
    const pins = { N1: pinOf(w.notaries.N1.keys), N2: pinOf(w.notaries.N2.keys), N3: pinOf(w.notaries.N3.keys) };
    // A lowered policy: everything above EUR 100000 only (no notary for this payment), signed with the swapped key.
    const lowered = proposeNotaryEnrolment(w.db, { company: COMPANY, version: "2", policy: { currency: "EUR", max_amount: "100000.00", min_people: "1", payees: [w.terms.beneficiary_id], max_window_hours: "24" }, quorum: defaultQuorum(pins, "100000.00", "200000.00") });
    await approveWith(w.db, attacker, lowered.proposal_id);
    const bundle = notaryEnrolmentBundle(w.db, lowered.proposal_id);
    // 1. The online notaries refuse to record it: not signed by the CFO keys they pinned.
    for (const n of ["N1", "N2"] as const) {
      const r = JSON.parse((await w.notaries[n].transport(`${URLS[n]}/v1/enrol`, JSON.stringify(bundle))).text) as { ok: boolean; code: string };
      expect(r).toMatchObject({ ok: false, code: "not_approved" });
    }
    // 2. Purser does not adopt it without their receipts; nor with receipts from notaries of the attacker's own...
    expect(() => adoptNotaryPolicy(w.db, { terms: bundle.terms, receipts: [], urls: {} }, "cli")).toThrow("N1 has not recorded the notary policy");
    const own = { N1: inProcessNotary(), N2: inProcessNotary(), N3: inProcessNotary() };
    const theirs = proposeNotaryEnrolment(w.db, { company: COMPANY, version: "3", policy: { currency: "EUR", max_amount: "100000.00", min_people: "1", payees: [w.terms.beneficiary_id], max_window_hours: "24" }, quorum: defaultQuorum({ N1: pinOf(own.N1.keys), N2: pinOf(own.N2.keys), N3: pinOf(own.N3.keys) }, "100000.00", "200000.00") });
    await approveWith(w.db, attacker, theirs.proposal_id);
    const theirBundle = notaryEnrolmentBundle(w.db, theirs.proposal_id);
    const theirReceipts = [own.N1, own.N2].map((n) => { const r = enrolOnConsole(n.deps, theirBundle, { replace: false }); if (!r.ok) throw new Error(r.reason); return r.receipt; });
    expect(() => adoptNotaryPolicy(w.db, { terms: theirBundle.terms, receipts: theirReceipts, urls: {} }, "cli")).toThrow("N1 of the policy in force has not recorded the change");
    // ...nor with one of the two online notaries only (a single notary cannot change it either).
    const oneOnly = proposeNotaryEnrolment(w.db, { company: COMPANY, version: "4", policy: { currency: "EUR", max_amount: "100000.00", min_people: "1", payees: [w.terms.beneficiary_id], max_window_hours: "24" }, quorum: defaultQuorum({ ...pins, N2: pinOf(own.N2.keys) }, "100000.00", "200000.00") });
    await approveWith(w.db, attacker, oneOnly.proposal_id);
    const oneBundle = notaryEnrolmentBundle(w.db, oneOnly.proposal_id);
    const n1Console = enrolOnConsole(w.notaries.N1.deps, oneBundle, { replace: true });
    const ownN2 = enrolOnConsole(own.N2.deps, oneBundle, { replace: true });
    if (!n1Console.ok || !ownN2.ok) throw new Error("console enrolment failed");
    expect(() => adoptNotaryPolicy(w.db, { terms: oneBundle.terms, receipts: [n1Console.receipt, ownN2.receipt], urls: {} }, "cli")).toThrow("N2 of the policy in force has not recorded the change");
    // 3. Written straight into the database, the lowered policy has no receipts that verify: the guard refuses the
    //    payment (fail closed), it does not switch the notaries off.
    //    At EUR 240.00 the lowered policy would need no notary; a policy that does not stand decides nothing.
    w.db.prepare("UPDATE notary_settings SET policy_terms = ?, policy_sha256 = ? WHERE id = 1").run(bundle.terms, sha256Hex(bundle.terms));
    expect(notaryRefusal(w.db, w.proposalId)).toContain("not the one the audit log says was adopted last");
    // The attacker's own notaries' policy with their own receipts: it stands on its own, and is still not the one adopted.
    w.db.prepare("UPDATE notary_settings SET policy_terms = ?, policy_sha256 = ?, receipts_json = ? WHERE id = 1").run(theirBundle.terms, sha256Hex(theirBundle.terms), JSON.stringify(theirReceipts));
    expect(notaryRefusal(w.db, w.proposalId)).toContain("not the one the audit log says was adopted last");
    // The policy row deleted: the audit log says one was adopted, so nothing pays out; the notaries are not switched off.
    w.db.exec("DELETE FROM notary_settings");
    expect(notaryRefusal(w.db, w.proposalId)).toContain("missing from the database");
    await expect(executeInvoicePayment(w.db, w.rail, w.rail, w.proposalId)).rejects.toThrow("no payment out runs");
    expect(w.rail.transfers).toEqual([]);
  }, 60_000);

  it("a change the CFO signed, recorded by both online notaries, counts after their delay", async () => {
    const w = await notaryWorld();
    const pins = { N1: pinOf(w.notaries.N1.keys), N2: pinOf(w.notaries.N2.keys), N3: pinOf(w.notaries.N3.keys) };
    const raised = proposeNotaryEnrolment(w.db, { company: COMPANY, version: "2", policy: { currency: "EUR", max_amount: "100000.00", min_people: "1", payees: [w.terms.beneficiary_id], max_window_hours: "24" }, quorum: defaultQuorum(pins, "100.00", "200.00") });
    await approveWith(w.db, w.cfo, raised.proposal_id);
    const bundle = notaryEnrolmentBundle(w.db, raised.proposal_id);
    const receipts: PolicyReceipt[] = [];
    for (const n of ["N1", "N2"] as const) {
      const r = JSON.parse((await w.notaries[n].transport(`${URLS[n]}/v1/enrol`, JSON.stringify(bundle))).text) as { ok: boolean; receipt: PolicyReceipt };
      expect(r.ok).toBe(true);
      receipts.push(r.receipt);
    }
    expect(() => adoptNotaryPolicy(w.db, { terms: bundle.terms, receipts, urls: { N1: URLS.N1, N2: URLS.N2 } }, "cli")).toThrow("in force at N1 only from");
    adoptNotaryPolicy(w.db, { terms: bundle.terms, receipts, urls: { N1: URLS.N1, N2: URLS.N2 } }, "cli", new Date(Date.now() + 25 * 3_600_000));
    expect(events(w.db, "notary.policy_adopted")).toHaveLength(2);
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
