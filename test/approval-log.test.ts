// The approval log (X-PLAN-041; src/approvallog/log.ts, docs/security/approval-log.md): every decision on a payment is a
// blinded leaf in an append-only Merkle log with signed heads. The CFO's own check (purser-client/approval-log) finds an
// approval nobody signed and one that was left out; a log that forks, is cut back, or drops or changes a leaf is found;
// and no payment waits for the log or is stopped or let through by it. Test values only; no network.
import { ml_dsa65 } from "@noble/post-quantum/ml-dsa.js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useDocStore, type DocStore } from "../src/ap/docStore.js";
import { approvalHeads, approvalLeafHash, approvalLogAnswer, blindedLeaf, catchUpApprovalLog, publishedApprovals, useApprovalLog, verifiedApprovalLog, type ApprovalLogAlarm, type ApprovalLogAnswer } from "../src/approvallog/log.js";
import { audit } from "../src/audit/log.js";
import { openDb, type DB } from "../src/db/open.js";
import { EngineHost, parserOnly } from "../src/engine/host.js";
import { bankToText, standInBank } from "../src/engine/standInBank.js";
import { canonicalJson } from "../src/keylog/entry.js";
import { headRefusal, keyLogSignerFromSeed, signTreeHead } from "../src/keylog/head.js";
import { keyLogProofs, useKeyLog } from "../src/keylog/log.js";
import { rootOf, verifyInclusion } from "../src/keylog/merkle.js";
import { rejectionSha256, TERMS_SCHEMA } from "../src/lib/terms.js";
import { openEnrolment, recordPasskey } from "../src/passkey/ledger.js";
import { finishSecurityKey, startSecurityKey } from "../src/passkey/securityKey.js";
import { createProposal } from "../src/policy/approvals.js";
import { challengeFor } from "../src/passkey/storedSignature.js";
import { processAssertion } from "../src/passkey/process.js";
import { FakeAuthenticator } from "../src/redteam/authenticator.js";
import { checkApprovalLog, checkPublicLog, type ApprovalLogAnswer as SdkAnswer, type PublicApprovalLog } from "../sdk/typescript/src/approval-log.js";
import type { KeyLogEntry } from "../sdk/typescript/src/keylog.js";
import { EN } from "./fakes/apInvoices.js";
import { pdfOf } from "./fakes/pdf.js";
import { cosePublicKeyOf } from "./support/signedApproval.js";

const RP = "engine.test", ORIGIN = `https://${RP}`, TENANT = "t_acme";
const signer = keyLogSignerFromSeed(Buffer.alloc(32, 7), "ab".repeat(16)), keySigner = keyLogSignerFromSeed(Buffer.alloc(32, 9), "cd".repeat(16));
const mlDsa65 = (pub: Uint8Array, msg: Uint8Array, sig: Uint8Array, ctx: Uint8Array) => ml_dsa65.verify(sig, msg, pub, { context: ctx });
const pins = { logId: signer.logId, ed25519: signer.publicKey, mlDsa65: signer.pqPublicKey };

function memoryDocs(): DocStore {
  const kept = new Map<string, Buffer>();
  return { put: (sha, bytes) => { kept.set(`mem:${sha}`, Buffer.from(bytes)); return `mem:${sha}`; }, get: (path) => kept.get(path)! };
}
interface World { db: DB; host: EngineHost; clock: { now: Date }; alarms: ApprovalLogAlarm[]; phone: FakeAuthenticator; n: number }
const on = (w: World, lastSeen: { size: number; root: string } | null = null) =>
  useApprovalLog(w.db, { tenantId: TENANT, logId: signer.logId, pinned: signer, signer, lastSeen, onAlarm: (a) => w.alarms.push(a) });

async function world(): Promise<World> {
  const db = openDb(":memory:");
  useDocStore(db, memoryDocs());
  const kept = { text: null as string | null };
  const bank = standInBank({ load: () => kept.text, save: (t) => { kept.text = t; } });
  const clock = { now: new Date("2026-11-10T09:00:00Z") };
  const host = new EngineHost({ db, reader: parserOnly, rails: { rail: bank, sim: bank }, afterMoney: () => { kept.text = bankToText(bank); },
    rp: { rpId: RP, origin: ORIGIN }, company: { name: "Log Co", lang: "en" }, vault: null, feed: null, now: () => clock.now });
  useKeyLog(db, { tenantId: TENANT, logId: keySigner.logId, pinned: keySigner, signer: keySigner, lastSeen: null });
  const phone = new FakeAuthenticator();
  const s = await host.passkeyStart();
  await host.passkeyFinish({ code: s.code, credential: phone.register({ challenge: s.challenge, origin: ORIGIN, rpId: RP }), label: "Carla CFO", person: "u_carla" });
  await host.seed();
  return { db, host, clock, alarms: [], phone, n: 0 };
}
async function waiting(w: World, text: string) {
  const up = await w.host.upload({ bytes: await pdfOf(text), filename: "bill.pdf" });
  const p = await w.host.propose(up.invoice!.id);
  if (!p.ok) throw new Error(p.reason);
  return p.proposal;
}
const approve = async (w: World, p: { id: string; terms_sha256: string; challenge: string }) =>
  w.host.approve({ proposal_id: p.id, terms_sha256: p.terms_sha256, credential: w.phone.sign({ challenge: p.challenge, origin: ORIGIN, rpId: RP, counter: ++w.n }) });
/** The same supplier's next bill: another number and amount. */
const bill = (n: number) => EN.replaceAll("BTX-2026-21", `BTX-2026-${n}`).replace("1,554.62", `${n}0.00`).replace("295.38", `${(n * 1.9).toFixed(2)}`).replace("1,850.00", `${(n * 11.9).toFixed(2)}`);
const refuse = (w: World, p: { id: string; terms_sha256: string }) =>
  processAssertion(w.db, { ticket: `t-${++w.n}`, kind: "assertion", proposal_id: p.id, received_at: w.clock.now.toISOString(),
    body: JSON.stringify({ proposal_id: p.id, terms_sha256: p.terms_sha256, decision: "REJECTED", credential: w.phone.sign({ challenge: challengeFor(rejectionSha256(p.terms_sha256)), origin: ORIGIN, rpId: RP, counter: w.n }) }) }, w.clock.now);
const paid = (w: World) => (w.db.prepare("SELECT COUNT(*) AS n FROM audit_log WHERE event = 'proposal.executed'").get() as { n: number }).n;
const decided = async () => {
  const w = await world();
  on(w);
  const a = await waiting(w, EN), b = await waiting(w, bill(33));
  expect((await approve(w, a)).status).toBe("approved");
  expect((await refuse(w, b)).status).toBe("rejected");
  expect(catchUpApprovalLog(w.db, w.clock.now)).toBe(2);
  return { w, a, b };
};
const keysOf = (w: World) => keyLogProofs(w.db)!.entries as unknown as KeyLogEntry[];
const pages = (w: World, limit = 500): SdkAnswer[] => {
  const out: ApprovalLogAnswer[] = [];
  for (let after: number | null = 0; after !== null; after = out.at(-1)!.next) out.push(approvalLogAnswer(w.db, { after, limit, proofs: true }));
  return JSON.parse(JSON.stringify(out)) as SdkAnswer[];
};
const seen = (w: World) => { const h = approvalLogAnswer(w.db, {}).head!; return { size: h.size, root: h.root }; };
/** What someone with the ledger file and the log's own signing key does: the entries as they stand, signed again. */
const signAgain = (w: World) => {
  const rows = w.db.prepare("SELECT i, entry_json, leaf_key FROM approval_log_entries ORDER BY i").all() as { i: number; entry_json: string; leaf_key: string }[];
  const root = rootOf(rows.map((r) => approvalLeafHash(blindedLeaf(JSON.parse(r.entry_json) as Parameters<typeof blindedLeaf>[0], r.leaf_key))));
  w.db.prepare("DELETE FROM approval_log_heads").run();
  w.db.prepare("INSERT INTO approval_log_heads (tenant_id, size, head_json) VALUES (?, ?, ?)").run(TENANT, rows.length, JSON.stringify(approvalHeads.sign(signer, rows.length, root, w.clock.now.toISOString())));
};

beforeEach(() => { vi.useFakeTimers({ toFake: ["Date"], shouldAdvanceTime: true }); vi.setSystemTime(new Date("2026-11-10T09:00:00Z")); });
afterEach(() => { vi.useRealTimers(); });

describe("the approval log", () => {
  it("holds each approval and each refusal, with the signature checked again; nothing twice, nothing without a decision", async () => {
    const { w, a, b } = await decided();
    const view = approvalLogAnswer(w.db, { me: "u_carla" });
    expect(view).toMatchObject({ on: true, state: "ok", next: null, not_logged: [], head: { size: 2 } });
    expect(view.entries.map((e) => [e.entry.decision, e.subject, e.entry.terms_sha256, e.signature, e.mine])).toEqual([["approved", a.id, a.terms_sha256, "verified", true], ["refused", b.id, b.terms_sha256, "verified", true]]);
    expect(approvalLogAnswer(w.db, { me: "u_dirk" }).entries.map((e) => e.mine)).toEqual([false, false]);
    expect(catchUpApprovalLog(w.db, w.clock.now)).toBe(0);
    expect(approvalLogAnswer(w.db, {}).head).toEqual(view.head);
    expect(w.alarms).toEqual([]);
    const one = approvalLogAnswer(w.db, { entry: 1, from: 1 });
    expect(verifyInclusion(1, 2, one.inclusion!.leaf_hash, one.inclusion!.proof, view.head!.root)).toBe(true);
    expect(one.consistency).toMatchObject({ from_size: 1 });
  });

  it("gives outsiders nothing but leaves that say nothing: the same decision never gives the same leaf, and none can be guessed from what is known of it", async () => {
    const { w } = await decided(), out = publishedApprovals(w.db, 0)!;
    expect(Object.keys(out)).toEqual(["head", "leaves"]);
    expect(out.leaves.every((l) => /^[0-9a-f]{64}$/.test(l))).toBe(true);
    const inside = approvalLogAnswer(w.db, {}).entries.flatMap((e) => [e.entry.terms_sha256!, e.entry.credential_id!, e.entry.row_hash, e.key, e.subject!, "Carla", TENANT]);
    for (const x of inside) expect(JSON.stringify(out)).not.toContain(x);
    const e = approvalLogAnswer(w.db, {}).entries[0]!;
    expect(blindedLeaf(e.entry, e.key)).toBe(out.leaves[0]);
    expect(blindedLeaf(e.entry, "00".repeat(32))).not.toBe(out.leaves[0]);
    // The same history logged again (another copy of the ledger) gives other leaves.
    w.db.exec("DELETE FROM approval_log_entries; DELETE FROM approval_log_heads");
    on(w);
    catchUpApprovalLog(w.db, w.clock.now);
    expect(publishedApprovals(w.db, 0)!.leaves[0]).not.toBe(out.leaves[0]);
    expect(publishedApprovals(w.db, 2)).toBeNull();
  });

  it("a head of it is no head of the key log, nor the other way round", async () => {
    const { w } = await decided(), h = approvalLogAnswer(w.db, {}).head!;
    expect(approvalHeads.refusal(h, signer, signer.logId)).toBeNull();
    expect(headRefusal(h, signer, signer.logId)).toBe("the tree head is malformed");
    expect(headRefusal({ ...h, v: "purser.keylog.head/v1" }, signer, signer.logId)).toMatch(/does not verify/);
    expect(approvalHeads.refusal({ ...signTreeHead(signer, 2, h.root, h.ts), v: h.v }, signer, signer.logId)).toMatch(/does not verify/);
  });
});

describe("the CFO's own check (purser-client/approval-log)", () => {
  it("every approval I gave is in it, and none I did not give: from the log, my key log and my own notes alone", async () => {
    const { w, a, b } = await decided();
    for (const limit of [500, 1]) {
      const r = checkApprovalLog(pages(w, limit), { pins, mlDsa65, keys: keysOf(w), signed: [a.terms_sha256, b.terms_sha256] });
      expect(r).toMatchObject({ ok: true, pq: "verified", problems: [] });
      expect(r.ok && r.entries.map((e) => e.decision)).toEqual(["approved", "refused"]);
    }
    // One I signed and do not find.
    expect(checkApprovalLog(pages(w), { pins, mlDsa65, keys: keysOf(w), signed: [a.terms_sha256, "77".repeat(32)] })).toMatchObject({ ok: true, problems: [{ i: null, problem: expect.stringContaining("you signed 7777777777777777…") as string }] });
    // Without the key log nothing counts as signed; without the ML-DSA verifier the head does not count.
    expect(checkApprovalLog(pages(w), { pins, mlDsa65 })).toMatchObject({ ok: true, problems: [{ i: 0 }, { i: 1 }] });
    expect(checkApprovalLog(pages(w), { pins, keys: keysOf(w) })).toMatchObject({ ok: false, reason: expect.stringContaining("not checked") as string });
  });

  it("an approval written into the database in the CFO's name: logged, named as unsigned, alarmed, and found by the CFO's own check", async () => {
    const { w, a } = await decided();
    const signed = approvalLogAnswer(w.db, {}).entries[0]!.entry;
    // With no signature; with one borrowed from another payment; with one that does not exist.
    for (const passkey of [undefined, { credential_id: signed.credential_id, assertion_sha256: signed.assertion_sha256 }, { credential_id: signed.credential_id, assertion_sha256: "55".repeat(32) }])
      audit(w.db, "human", "proposal.approved", "P-9999", { terms_sha256: "99".repeat(32), approver: "Carla CFO", method: "passkey", ...(passkey ? { passkey } : {}) }, w.clock.now);
    expect(catchUpApprovalLog(w.db, w.clock.now)).toBe(3);
    expect(w.alarms.map((x) => [x.kind, x.detail.split(", but ")[1]])).toEqual([["unsigned", "it names no signature"], ["unsigned", "it signs other terms"], ["unsigned", "no such signature is stored"]]);
    expect(approvalLogAnswer(w.db, {}).entries.map((e) => e.signature)).toEqual(["verified", "verified", "unsigned", "unsigned", "unsigned"]);
    const r = checkApprovalLog(pages(w), { pins, mlDsa65, keys: keysOf(w), signed: [a.terms_sha256] });
    expect(r.ok && r.problems.map((p) => p.i)).toEqual([2, 3, 4]);
    expect(r.ok && r.problems[1]!.problem).toContain("it signs something else");
  });

  it("a true signature of another payment, borrowed whole or through a signed list, does not count for this one", async () => {
    const { w, a } = await decided();
    const signed = approvalLogAnswer(w.db, {}).entries[0]!.entry, passkey = { credential_id: signed.credential_id, assertion_sha256: signed.assertion_sha256 };
    const other = await waiting(w, bill(44));
    // The row is about the other payment, and carries the first one's terms and signature.
    audit(w.db, "human", "proposal.approved", other.id, { terms_sha256: a.terms_sha256, approver: "Carla CFO", method: "passkey", passkey }, w.clock.now);
    // Or it says it was a line of a list the CFO did sign.
    audit(w.db, "human", "proposal.approved", other.id, { terms_sha256: other.terms_sha256, approver: "Carla CFO", method: "passkey", batch: { id: a.id, terms_sha256: a.terms_sha256 }, passkey }, w.clock.now);
    expect(catchUpApprovalLog(w.db, w.clock.now)).toBe(2);
    expect(w.alarms.map((x) => x.detail.split(", but ")[1])).toEqual(["it was given for another payment", "it was given for another payment"]);
    expect(approvalLogAnswer(w.db, { me: "u_carla" }).entries.map((e) => e.signature)).toEqual(["verified", "verified", "unsigned", "unsigned"]);
    // The CFO's own check, with no word of Purser's taken for it.
    const r = checkApprovalLog(pages(w), { pins, mlDsa65, keys: keysOf(w) });
    expect(r.ok && r.problems).toEqual([{ i: 3, problem: expect.stringContaining("the list that was signed does not hold it") as string }]);
  });

  it("a signed list: each line stands under its one signature, checked by the CFO too; terms changed afterwards do not", async () => {
    const w = await world();
    on(w);
    const ids: string[] = [];
    for (const n of [51, 52]) ids.push((await w.host.upload({ bytes: await pdfOf(bill(n)), filename: `b${n}.pdf` })).invoice!.id);
    const b = await w.host.proposeBatch(ids);
    if (!b.ok) throw new Error(b.reason);
    expect((await approve(w, b.proposal)).status).toBe("approved");
    expect(catchUpApprovalLog(w.db, w.clock.now)).toBe(3);
    expect(w.alarms).toEqual([]);
    const view = approvalLogAnswer(w.db, { me: "u_carla", proofs: true });
    expect(view.entries.map((e) => [e.signature, e.mine, e.entry.batch_sha256 !== null])).toEqual([["verified", true, false], ["verified", true, true], ["verified", true, true]]);
    const check = (p = pages(w)) => { const r = checkApprovalLog(p, { pins, mlDsa65, keys: keysOf(w), signed: [b.proposal.terms_sha256] }); return r.ok ? r.problems.map((x) => x.problem.split(": ")[1]) : r.reason; };
    expect(check()).toEqual([]);
    const without = pages(w); delete without[0]!.batches;
    expect(check(without)).toEqual(Array(2).fill("the signed list it was in was not in the answer (ask with proofs)"));
    const altered = pages(w), sha = b.proposal.terms_sha256;
    altered[0]!.batches![sha] = altered[0]!.batches![sha]!.replace("EUR", "USD");
    expect(check(altered)).toEqual(Array(2).fill("the list it comes with is not the one that was signed"));
    // The payee or amount shown beside a signature are the signed ones, or it is red.
    w.db.prepare("UPDATE proposals SET terms_json = replace(terms_json, '606.90', '906.90') WHERE proposal_id = ?").run(b.planned[0]!.proposal_id);
    expect(approvalLogAnswer(w.db, {}).entries.map((e) => e.signature)).toEqual(["verified", "unsigned", "verified"]);
  });

  it("the other ways a decision is signed raise no alarm: a first of two people, a first of two keys, and one signed too late", async () => {
    const db = openDb(":memory:"), t0 = new Date("2026-11-10T09:00:00Z"), alarmed: ApprovalLogAlarm[] = [];
    let n = 0;
    const set = (k: string, v: string) => db.prepare("INSERT INTO settings (key, value, updated_at) VALUES (?, ?, 'x') ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(k, v);
    const enrol = (label: string, more: object = {}) => {
      const key = new FakeAuthenticator();
      const { window } = openEnrolment(db, { rpId: RP, origin: ORIGIN, ...more }, t0);
      recordPasskey(db, { window, credentialId: key.credentialId, publicKey: cosePublicKeyOf(key), counter: 0, transports: null, aaguid: null, registrationJson: "{}", label }, t0);
      return key;
    };
    const max = enrol("max"), eva = enrol("eva", { addPerson: "eva" }), yubi = new FakeAuthenticator("cross-platform");
    const s = startSecurityKey(db, { label: "max", rpId: RP, origin: ORIGIN }, t0);
    expect((await finishSecurityKey(db, { label: "max", credential: yubi.register({ challenge: s.challenge, origin: ORIGIN, rpId: RP }) }, t0)).ok).toBe(true);
    const pay = (amount: string) => {
      const id = `P-${String(++n).padStart(4, "0")}`;
      return createProposal(db, { createdBy: "treasury", terms: { schema: TERMS_SCHEMA, kind: "invoice_payment", proposal_id: id, expires_at: "2026-11-10T10:00:00Z", amount, currency: "EUR", vendor: `Payee ${n}`, beneficiary_id: `ben-${n}`, iban_last4: "3000", bic: "COBADEFFXXX", invoice_no: `BTX-${n}` } }, t0);
    };
    const sign = async (key: FakeAuthenticator, p: { proposal_id: string; terms_sha256: string }, at = t0) => (await processAssertion(db, { ticket: `t-${++n}`, kind: "assertion", proposal_id: p.proposal_id, received_at: at.toISOString(),
      body: JSON.stringify({ proposal_id: p.proposal_id, terms_sha256: p.terms_sha256, credential: key.sign({ challenge: challengeFor(p.terms_sha256), origin: ORIGIN, rpId: RP, counter: n }) }) }, at)).status;
    useApprovalLog(db, { tenantId: TENANT, logId: signer.logId, pinned: signer, signer, lastSeen: null, onAlarm: (a) => alarmed.push(a) });
    expect(catchUpApprovalLog(db, t0)).toBe(0); // from here on an unsigned decision is an alarm
    set("approval.four_eyes_eur", "500.00");
    const two = pay("900.00");
    expect([await sign(max, two), await sign(eva, two)]).toEqual(["cosigned", "approved"]);
    set("approval.four_eyes_eur", "");
    set("approval.second_key_eur", "500.00");
    const keys = pay("900.00");
    expect([await sign(yubi, keys), await sign(max, keys)]).toEqual(["second_key", "approved"]);
    set("approval.second_key_eur", "");
    expect(await sign(max, pay("10.00"), new Date("2026-11-10T11:00:00Z"))).toBe("too_late");
    expect(catchUpApprovalLog(db, t0)).toBe(5);
    expect(alarmed).toEqual([]);
    expect(approvalLogAnswer(db, {}).entries.map((e) => [e.entry.decision, e.signature, e.why])).toEqual(["first_of_two_people", "approved", "first_of_two_keys", "approved", "too_late"].map((d) => [d, "verified", null]));
  });

  it("a row no code of ours writes does not stop the log or the page: it is logged, alarmed, and those after it too", async () => {
    const { w } = await decided();
    const odd: [string, Parameters<typeof audit>[4]][] = [["m", { terms_sha256: "99".repeat(32), method: "x".repeat(41) }], ["c", { terms_sha256: "99".repeat(32), method: "passkey", passkey: { credential_id: "A".repeat(2000), assertion_sha256: "55".repeat(32) } }], ["n", null], ["l", ["passkey"]]];
    for (const [id, payload] of odd) audit(w.db, "human", "proposal.approved", id, payload, w.clock.now);
    expect((await refuse(w, await waiting(w, bill(45)))).status).toBe("rejected");
    expect(catchUpApprovalLog(w.db, w.clock.now)).toBe(5);
    expect(w.alarms.map((x) => x.kind)).toEqual(Array(4).fill("unsigned"));
    w.db.prepare("INSERT INTO proposals (proposal_id, kind, terms_json, terms_sha256, created_by, status, expires_at, created_at) VALUES ('m', 'invoice_payment', '{', 'x', 'treasury', 'APPROVED', '', '')").run();
    expect(approvalLogAnswer(w.db, {}).entries.map((e) => e.signature)).toEqual(["verified", "verified", "unsigned", "unsigned", "unsigned", "unsigned", "verified"]);
  });

  it("many forged at once are counted in one alarm after the first five", async () => {
    const { w } = await decided();
    for (let i = 0; i < 40; i++) audit(w.db, "human", "proposal.approved", `P-9${i}`, { terms_sha256: "99".repeat(32), method: "passkey" }, w.clock.now);
    catchUpApprovalLog(w.db, w.clock.now);
    expect(w.alarms).toHaveLength(6);
    expect(w.alarms[5]!.detail).toMatch(/^35 more like it, up to audit row \d+/);
  });

  it("a signed approval the audit log does not tell of is named", async () => {
    const { w, a } = await decided();
    w.db.prepare("INSERT INTO passkey_assertions SELECT ?, proposal_id, credential_id, terms_sha256, assertion_json, counter, outcome, verified_at FROM passkey_assertions WHERE proposal_id = ?").run("66".repeat(32), a.id);
    expect(approvalLogAnswer(w.db, {}).not_logged).toEqual([a.id]);
  });
});

describe("a log that was tampered with", () => {
  it("a leaf changed, dropped or slipped in, and a log cut back or rewritten, are found: here, by the CFO and by an outsider who kept a head", async () => {
    const { w } = await decided(), before = seen(w), good = pages(w), blinded = publishedApprovals(w.db, 0)!;
    const state = () => { const v = verifiedApprovalLog(w.db)!; return v.ok ? "ok" : `${v.kind}: ${v.reason}`; };
    const outside = (o: Partial<PublicApprovalLog>) => checkPublicLog([{ log: signer.logId, head: blinded.head, from: 0, leaves: blinded.leaves, next: null, ...o } as PublicApprovalLog], { pins, previous: before, mlDsa65 });
    expect(outside({})).toMatchObject({ ok: true, pq: "verified" });
    expect(outside({ leaves: [blinded.leaves[1]!, blinded.leaves[0]!] })).toMatchObject({ ok: false, reason: expect.stringContaining("changed, dropped or slipped in") as string });
    expect(outside({ leaves: blinded.leaves.slice(1) })).toMatchObject({ ok: false, reason: "the answer holds 1 leaves for a tree head of 2" });

    const entry = JSON.parse((w.db.prepare("SELECT entry_json FROM approval_log_entries WHERE i = 1").get() as { entry_json: string }).entry_json) as { decision: string };
    const put = (e: unknown) => w.db.prepare("UPDATE approval_log_entries SET entry_json = ? WHERE i = 1").run(canonicalJson(e));
    put({ ...entry, decision: "approved" });
    expect(state()).toBe("tampered: its entries no longer hash to the root its signed head names");
    const changed = structuredClone(good);
    changed[0]!.entries[1]!.entry.decision = "approved";
    expect(checkApprovalLog(changed, { pins, mlDsa65, keys: keysOf(w) })).toMatchObject({ ok: false, reason: expect.stringContaining("one was changed") as string });
    // Signed again by whoever holds the log's own key: a fork, against the head kept outside.
    signAgain(w);
    expect(state()).toMatch(/^fork: /);
    const forked = publishedApprovals(w.db, 0);
    expect(forked).toBeNull();
    put(entry);
    signAgain(w);
    expect(state()).toBe("ok");

    // A leaf dropped and signed over: cut back. The CFO's device and the outsider hold the old head.
    const row = w.db.prepare("SELECT * FROM approval_log_entries WHERE i = 1").get() as { entry_json: string; leaf_key: string };
    w.db.prepare("DELETE FROM approval_log_entries WHERE i = 1").run();
    expect(state()).toBe("tampered: it holds 1 entries, and its signed head covers 2");
    signAgain(w);
    expect(state()).toBe("rollback: it was cut back to 1 entries, below the 2 last seen");
    const head = JSON.parse((w.db.prepare("SELECT head_json FROM approval_log_heads").get() as { head_json: string }).head_json) as PublicApprovalLog["head"];
    expect(outside({ head, leaves: blinded.leaves.slice(0, 1) })).toEqual({ ok: false, reason: "the log was cut back from 2 leaves to 1" });
    // Even where nobody kept a head: the audit log still holds the decision.
    on(w);
    expect(state()).toBe("ok");
    expect(catchUpApprovalLog(w.db, w.clock.now)).toBe(1);
    expect(checkApprovalLog(pages(w), { pins, previous: before, mlDsa65, keys: keysOf(w) })).toMatchObject({ ok: false, reason: expect.stringContaining("the log forked") as string });
    void row;
  });

  it("a decision left out of the middle, or one the audit log does not hold, is found though signed by the log's own key", async () => {
    const { w } = await decided();
    const later = await waiting(w, bill(77));
    await refuse(w, later);
    catchUpApprovalLog(w.db, w.clock.now);
    const rows = w.db.prepare("SELECT entry_json, leaf_key FROM approval_log_entries ORDER BY i").all() as { entry_json: string; leaf_key: string }[];
    expect(rows).toHaveLength(3);
    const lay = (es: { e: Record<string, unknown>; k: string }[]) => {
      w.db.exec("DELETE FROM approval_log_entries");
      es.forEach(({ e, k }, i) => w.db.prepare("INSERT INTO approval_log_entries (tenant_id, i, entry_json, leaf_key) VALUES (?, ?, ?, ?)").run(TENANT, i, canonicalJson({ ...e, i }), k));
      signAgain(w); on(w);
      const v = verifiedApprovalLog(w.db)!;
      return v.ok ? "ok" : `${v.kind}: ${v.reason}`;
    };
    const all = rows.map((r) => ({ e: JSON.parse(r.entry_json) as Record<string, unknown>, k: r.leaf_key }));
    expect(lay(all)).toBe("ok");
    expect(lay([all[0]!, all[2]!])).toBe(`left_out: the decision in audit row ${String(all[1]!.e.row)} is not in it`);
    expect(lay([all[0]!, { e: { ...all[1]!.e, row: Number(all[0]!.e.row) + 1 }, k: all[1]!.k }, all[2]!])).toMatch(/^tampered: entry 1 is a decision the audit log does not hold/);
  });

  it("a head somebody else signed is refused, and nothing is added to a broken log", async () => {
    const { w } = await decided();
    const other = keyLogSignerFromSeed(Buffer.alloc(32, 8), signer.logId), h = approvalLogAnswer(w.db, {}).head!;
    w.db.prepare("UPDATE approval_log_heads SET head_json = ?").run(JSON.stringify(approvalHeads.sign(other, h.size, h.root, h.ts)));
    expect(verifiedApprovalLog(w.db)).toMatchObject({ ok: false, kind: "bad_head" });
    await refuse(w, await waiting(w, bill(78)));
    expect(catchUpApprovalLog(w.db, w.clock.now)).toBe(-1);
    expect(w.db.prepare("SELECT COUNT(*) AS n FROM approval_log_entries").get()).toEqual({ n: 2 });
    expect(publishedApprovals(w.db, 0)).toBeNull();
    expect(w.alarms.map((x) => x.kind)).toEqual(["bad_head"]);
  });
});

describe("the log never decides a payment", () => {
  it("off, behind or broken, the same payment is approved and paid as with a good one, and a refused one is not", async () => {
    for (const how of ["off", "behind", "broken"] as const) {
      const w = await world();
      if (how !== "off") on(w);
      if (how === "broken") { audit(w.db, "human", "proposal.rejected", "P-0", { terms_sha256: "11".repeat(32), method: "cli" }, w.clock.now); catchUpApprovalLog(w.db, w.clock.now); w.db.exec("DROP TABLE approval_log_entries"); }
      const a = await waiting(w, EN), b = await waiting(w, bill(33));
      expect((await approve(w, a)).status, how).toBe("approved");
      expect(paid(w), how).toBe(1);
      expect((await refuse(w, b)).status, how).toBe("rejected");
      expect(paid(w), how).toBe(1);
    }
  });

  it("no code that approves, guards or executes a payment knows of the log", async () => {
    const { readdirSync, readFileSync } = await import("node:fs");
    const files = readdirSync("src", { recursive: true, encoding: "utf8" }).filter((f) => f.endsWith(".ts") && !f.startsWith("approvallog"));
    expect(files.length).toBeGreaterThan(500);
    expect(files.filter((f) => /approvallog\/|approval_log_(entries|heads|anchors|leaves)/.test(readFileSync(`src/${f}`, "utf8").replace(/^\s*(\/\/|\*|\/\*).*$/gm, "").replace(/\/\*\*.*?\*\//g, "")))).toEqual(["compliance/gdpr.ts"]);
  });
});
