// The approval log in Purser Cloud (cloud/src/approvallog, docs/security/approval-log.md), through its routes: each
// company's decisions in a log of its own, its blinded leaves and signed head in D1 for whoever has the log's id, checked
// with purser-client by the company and by an outsider; an alarm on a log cut back or an approval nobody signed goes to
// the owners and stops no payment; and a cloud database that does not answer costs no approval. Test values only.
import { ml_dsa65 } from "@noble/post-quantum/ml-dsa.js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { companyApprovalLog } from "../cloud/src/approvallog/setup.js";
import { approvalLogAnswer, verifiedApprovalLog } from "../src/approvallog/log.js";
import { audit } from "../src/audit/log.js";
import type { DB } from "../src/db/open.js";
import { FakeAuthenticator } from "../src/redteam/authenticator.js";
import { checkApprovalLog, checkPublicLog, type ApprovalLogAnswer, type PublicApprovalLog } from "../sdk/typescript/src/approval-log.js";
import { checkKeyLog, type KeyLogAnswer } from "../sdk/typescript/src/keylog.js";
import { ORIGIN, RP, testCloud, type TestCloud, type TestTenant } from "./support/cloud.js";

/** Test values of the length the Worker's secret has: not secrets. */
const SECRET = "dGVzdC1vbmx5LWFwcHJvdmFsLWxvZy1zZWNyZXQtbm90LWE=", NEXT = "bmV4dC1vbmx5LWFwcHJvdmFsLWxvZy1zZWNyZXQtbm90LWE=";
const mlDsa65 = (pub: Uint8Array, msg: Uint8Array, sig: Uint8Array, ctx: Uint8Array) => ml_dsa65.verify(sig, msg, pub, { context: ctx });
type Answer = ApprovalLogAnswer & { state: string; reason: string | null; log_id: string; public_keys: { ed25519: string; ml_dsa_65: string }; not_logged: string[]; entries: { mine: boolean; signature: string; subject: string; payment: { payee: string; amount: string } }[] };

let c: TestCloud, counter = 0;
const ledgers = new Map<string, DB>();
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"], shouldAdvanceTime: true }); vi.setSystemTime(new Date("2026-11-10T09:00:00Z"));
  c = testCloud({ engine: true, keyLogSecret: SECRET, onLedger: (t, db) => { ledgers.set(t, db); } });
  c.env.retryDelayMs = 0;
});
afterEach(() => { vi.useRealTimers(); c.close(); });

async function company(slug: string): Promise<{ t: TestTenant; phone: FakeAuthenticator }> {
  const t = await c.tenant(slug), phone = new FakeAuthenticator();
  const s = await c.req("POST", "/v1/engine/passkey/start", { key: t.session });
  expect((await c.req("POST", "/v1/engine/passkey/finish", { key: t.session, body: { code: s.json.code, credential: phone.register({ challenge: s.json.challenge as string, origin: ORIGIN, rpId: RP }) } })).status).toBe(200);
  return { t, phone };
}
async function approved(t: TestTenant, phone: FakeAuthenticator): Promise<{ id: string; terms_sha256: string }> {
  const up = await c.req("POST", "/v1/engine/samples/clean", { key: t.session });
  const r = await c.req("POST", `/v1/engine/invoices/${(up.json.invoice as { id: string }).id}/pay`, { key: t.session });
  const p = r.json.proposal as { id: string; terms_sha256: string; challenge: string };
  const a = await c.req("POST", `/v1/engine/proposals/${p.id}/approve`, { key: t.session, body: { terms_sha256: p.terms_sha256, credential: phone.sign({ challenge: p.challenge, origin: ORIGIN, rpId: RP, counter: ++counter }) } });
  expect(a.json, JSON.stringify(a.json)).toMatchObject({ status: "approved" });
  return p;
}
const log = async (t: TestTenant, q = "") => (await c.req("GET", `/v1/engine/approval-log${q}`, { key: t.session })).json as unknown as Answer;
const pub = async (id: string) => c.req("GET", `/v1/approval-logs/${id}`);
const pinsOf = (a: Answer) => ({ logId: a.log_id, ed25519: a.public_keys.ed25519, mlDsa65: a.public_keys.ml_dsa_65 });
const alarms = async (t: TestTenant) => ((await c.req("GET", "/v1/security/events", { key: t.session })).json.items as { kind: string; detail: Record<string, string> }[]).filter((e) => e.kind === "approval_log.alarm");

describe("Purser Cloud's approval log", () => {
  it("logs an approval by itself; the approver checks it with their key log, an outsider with the blinded leaves; no company reads another's", { timeout: 60_000 }, async () => {
    const acme = await company("acme"), beta = await company("beta");
    const p = await approved(acme.t, acme.phone);
    const a = await log(acme.t, "?after=0&proofs=1");
    expect(a).toMatchObject({ state: "ok", next: null, not_logged: [], entries: [{ mine: true, signature: "verified", subject: p.id }] });
    expect(a.entries[0]!.payment.payee).not.toBe("");
    const k = (await c.req("GET", "/v1/engine/keylog", { key: acme.t.session })).json as unknown as KeyLogAnswer & Answer;
    expect(checkKeyLog(k, { pins: pinsOf(k), mlDsa65 }).ok).toBe(true);
    // Two logs, two ids, two keys: from one secret, and neither stands for the other.
    expect([a.log_id === k.log_id, a.public_keys.ed25519 === k.public_keys.ed25519]).toEqual([false, false]);
    expect(checkApprovalLog([a], { pins: pinsOf(a), mlDsa65, keys: k.entries, signed: [p.terms_sha256] })).toMatchObject({ ok: true, problems: [] });
    // The outsider: no sign-in, the log's id, and nothing in the answer that says whose it is or what was paid.
    const out = await pub(a.log_id);
    expect(out.status).toBe(200);
    expect(checkPublicLog([out.json as unknown as PublicApprovalLog], { pins: pinsOf(a), mlDsa65 })).toMatchObject({ ok: true });
    for (const x of [acme.t.id, "acme", p.id, p.terms_sha256, a.entries[0]!.payment.payee, a.entries[0]!.payment.amount, acme.phone.credentialId]) expect(JSON.stringify(out.json)).not.toContain(x);
    // Beta has decided nothing: an empty log of its own, and nothing in public.
    const b = await log(beta.t);
    expect(b).toMatchObject({ state: "ok", head: null, entries: [] });
    expect(b.log_id).not.toBe(a.log_id);
    expect((await pub(b.log_id)).status).toBe(404);
    for (const bad of ["ab".repeat(16), "x", acme.t.id]) expect((await pub(bad)).status).toBe(404);
    expect((await c.req("GET", "/v1/engine/approval-log?limit=0", { key: acme.t.session })).status).toBe(400);
    expect((await c.req("GET", "/v1/engine/approval-log")).status).toBe(401);
    expect(await alarms(acme.t)).toEqual([]);
  });

  it("an approval nobody signed, written into the company's database, and a log cut back: every owner is told, and the next payment is approved and paid as ever", { timeout: 60_000 }, async () => {
    const { t, phone } = await company("gamma"), db = ledgers.get(t.id)!;
    await approved(t, phone);
    const before = await log(t);
    audit(db, "human", "proposal.approved", "P-9999", { terms_sha256: "99".repeat(32), approver: "Gamma Owner", method: "passkey" }, new Date());
    await c.req("GET", "/v1/engine", { key: t.session });
    expect((await log(t)).entries.map((e) => e.signature)).toEqual(["verified", "unsigned"]);
    expect((await alarms(t)).map((e) => e.detail.kind)).toEqual(["unsigned"]);
    // Somebody takes that entry out again, head and all: D1 still holds the head and both leaves.
    db.prepare("DELETE FROM approval_log_entries WHERE i = 1").run();
    db.prepare("UPDATE approval_log_heads SET size = 1, head_json = ?").run(JSON.stringify(before.head));
    expect(await log(t)).toMatchObject({ state: "rollback", entries: [] });
    await c.req("GET", "/v1/engine", { key: t.session });
    expect((await alarms(t)).map((e) => e.detail.kind).sort()).toEqual(["rollback", "unsigned"]);
    expect(((await pub(before.log_id)).json as unknown as PublicApprovalLog).leaves).toHaveLength(2);
    const paid = () => (db.prepare("SELECT COUNT(*) AS n FROM audit_log WHERE event = 'proposal.executed'").get() as { n: number }).n, n = paid();
    await approved(t, phone);
    expect(paid()).toBe(n + 1);
    // Nothing was added to the broken log, nor taken out of what is public.
    expect(((await pub(before.log_id)).json as unknown as PublicApprovalLog).leaves).toHaveLength(2);
  });

  it("an alarm that could not be written is told after the next action, once", { timeout: 60_000 }, async () => {
    const { t } = await company("zeta"), sql = c.env.sql, batch = sql.batch.bind(sql);
    let down = true, refused = 0;
    sql.batch = async (s) => { if (down && s.some((x) => x.sql.includes("security_events"))) { refused++; throw new Error("D1_ERROR: try again"); } return batch(s); };
    audit(ledgers.get(t.id)!, "human", "proposal.approved", "P-9999", { terms_sha256: "99".repeat(32), approver: "Zeta Owner", method: "passkey" }, new Date());
    await c.req("GET", "/v1/engine", { key: t.session });
    down = false;
    expect([refused, await alarms(t)]).toEqual([1, []]);
    for (let i = 0; i < 2; i++) await c.req("GET", "/v1/engine", { key: t.session });
    expect((await alarms(t)).map((e) => e.detail.kind)).toEqual(["unsigned"]);
  });

  it("a cloud database that refuses the log's tables costs no approval; what was missed is logged the next time", { timeout: 60_000 }, async () => {
    const { t, phone } = await company("delta");
    const batch = c.env.sql.batch.bind(c.env.sql);
    c.env.sql.batch = async (s) => { if (s.some((x) => x.sql.includes("approval_log_leaves"))) throw new Error("D1_ERROR: try again"); return batch(s); };
    await approved(t, phone);
    const a = await log(t);
    expect(a.entries).toHaveLength(1);
    expect((await pub(a.log_id)).status).toBe(404);
    c.env.sql.batch = batch;
    await c.req("GET", "/v1/engine", { key: t.session });
    expect(((await pub(a.log_id)).json as unknown as PublicApprovalLog).leaves).toHaveLength(1);
  });

  it("a new Worker secret signs the same tree again under the same id; without the old one the head does not count, and an engine not accepted publishes nothing", { timeout: 60_000 }, async () => {
    const { t, phone } = await company("epsilon"), db = ledgers.get(t.id)!;
    await approved(t, phone);
    const a = await log(t), on = (secret: string, previousSecret?: string, other: string | null = null) => companyApprovalLog({ db, sql: c.env.sql, tenantId: t.id, secret, previousSecret, otherLedger: async () => other });
    await on(NEXT);
    expect(verifiedApprovalLog(db)).toMatchObject({ ok: false, kind: "bad_head" });
    audit(db, "human", "proposal.rejected", "P-8", { terms_sha256: "88".repeat(32), method: "cli" }, new Date());
    await on(NEXT, SECRET, "another company's key");
    expect(((await pub(a.log_id)).json as unknown as PublicApprovalLog).leaves).toHaveLength(1);
    await on(NEXT, SECRET);
    const out = (await pub(a.log_id)).json as unknown as PublicApprovalLog & Answer, mine = approvalLogAnswer(db, {});
    expect(mine).toMatchObject({ state: "ok", log_id: a.log_id, head: { size: 2 } });
    expect(mine.public_keys).not.toEqual(a.public_keys);
    expect(checkPublicLog([out], { pins: { ...pinsOf(a), ed25519: out.public_keys.ed25519, mlDsa65: out.public_keys.ml_dsa_65 }, previous: { size: 1, root: a.head!.root }, mlDsa65 })).toMatchObject({ ok: true });
    expect(checkPublicLog([out], { pins: pinsOf(a), mlDsa65 })).toEqual({ ok: false, reason: "the tree head is signed by a key you did not pin" });
    // The ML-DSA half gets a secret of its own (P03-012): the same tree, signed once more; without that secret it does not count.
    await companyApprovalLog({ db, sql: c.env.sql, tenantId: t.id, secret: NEXT, pqSecret: "test-only-ml-dsa-secret-of-its-own-0123456789ABCDEF", otherLedger: null });
    const apart = approvalLogAnswer(db, {});
    expect(apart).toMatchObject({ state: "ok", log_id: a.log_id, head: { size: 2, root: mine.head!.root } });
    expect(apart.public_keys!.ed25519).toBe(mine.public_keys!.ed25519);
    expect(apart.public_keys!.ml_dsa_65).not.toBe(mine.public_keys!.ml_dsa_65);
    await on(NEXT);
    expect(verifiedApprovalLog(db)).toMatchObject({ ok: false, kind: "bad_head" });
  });
});
