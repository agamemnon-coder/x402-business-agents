// Hybrid post-quantum approval (passkey + ML-DSA-87), 4 Dec: the default kind of post-quantum leg (src/passkey/pqLeg.ts).
// A platform passkey signs ES256 only, so an ML-DSA WebAuthn credential is made and held by the console's dedicated Web
// Worker (src/passkey/pqWorker.ts, pqClient.ts), its seed wrapped under the passkey's PRF output, bound to that passkey
// with the leg model's own binding, checked by its own approve, pay and guard paths. Never weaker than the passkey
// alone: the passkey's signature over SHA-256("purser/approve/v1" ‖ terms_sha256) stays required (invariant 1) and is
// re-checked (2); once a company has a leg, both are required over the same challenge.
// The browser's own worker code runs here (handle()), with a PRF authenticator (test/support/prfAuthenticator.ts), on a
// ledger (the leg model's functions) and in Purser Cloud (its routes).
// Breaks if: a worker leg binds without its wrapped seed, or with one for another passkey or company; once bound, ES256
// alone or ML-DSA alone approves, or a leg over other terms, by another key or replayed; a wrong PRF output unwraps; the
// stored leg is tampered and the guard runs the transfer; a classical key approves once the company requires hybrid; a
// new company is not "require hybrid" on, an existing one not off until its first leg; the PRF output or a seed reaches
// the server; the console stops being hybrid by default, labelling the fallback or offering the upgrade; the worker is
// served from elsewhere or under a looser policy.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { signedNote } from "../src/policy/signedNote.js";
import { ml_dsa87 } from "@noble/post-quantum/ml-dsa.js";
import type { AuthenticationResponseJSON } from "@simplewebauthn/server";
import { openDb, type DB } from "../src/db/open.js";
import { TERMS_SCHEMA, termsHash, type Terms } from "../src/lib/terms.js";
import { confirmPasskey, fingerprintOf, hasMlDsaKey, openEnrolment } from "../src/passkey/ledger.js";
import { processAssertion, processRegistration, type InboxItem } from "../src/passkey/process.js";
import {
  activeLegs, checkPqLeg, CLASSICAL_LABEL, finishPqLeg, hybridPolicyOf, legWraps, pqCompanyId, PQ_PRF_LEG_LABEL, PQ_PRF_WORKER_AAGUID, pqRequired, recordPqAssertion, revokePqLeg, startPqLeg,
} from "../src/passkey/pqLeg.js";
import { fromB64u, prfExtension, prfOutputOf, toB64u, withoutPrf, type LegRecord } from "../src/passkey/pqClient.js";
import { PQ_PRF_LABEL, PQ_PRF_SALT_HEX, PQ_PRF_WORKER_AAGUID as WORKER_AAGUID_SHARED, PQ_WRAPPED_BYTES } from "../src/passkey/pqShared.js";
import { handle, pendingKeys, type PqResponse } from "../src/passkey/pqWorker.js";
import { applyModelList } from "../src/passkey/pqSecurityKeyLeg.js";
import { challengeFor } from "../src/passkey/webauthn.js";
import { beginExecution, createProposal } from "../src/policy/approvals.js";
import { consoleCsp } from "../cloud/src/console.js";
import { PQ_LEG_JS, PQ_PRF_SALT_HEX_UI } from "../cloud/src/pqHybridUi.js";
import { PAY_BODY_MAX_BYTES } from "../cloud/src/try/engineRoutes.js";
import { ADMIN_TOKEN, ORIGIN as CLOUD_ORIGIN, RP as CLOUD_RP, testCloud, type TestCloud } from "./support/cloud.js";
import { PrfAuthenticator } from "./support/prfAuthenticator.js";

const RP = "kit11.example.workers.dev";
const ORIGIN = `https://${RP}`;
const C = { origin: ORIGIN, rpId: RP };
const RPW = { rpId: RP, origin: ORIGIN };
const t0 = new Date("2026-12-04T10:00:00Z");
const SALT = prfExtension().prf.eval.first;
let tickets = 0, ids = 0;
const item = (kind: InboxItem["kind"], body: unknown, proposalId: string | null = null): InboxItem =>
  ({ ticket: `pqh-${++tickets}`, kind, proposal_id: proposalId, body: JSON.stringify(body), received_at: t0.toISOString() });
const refundTerms = (id: string, total: string): Terms => ({ schema: TERMS_SCHEMA, kind: "refund_batch", proposal_id: id, expires_at: "2026-12-04T10:10:00Z", total });
function propose(db: DB, id: string, total = "0.60"): string {
  const terms = refundTerms(id, total);
  createProposal(db, { terms, createdBy: "support" }, t0);
  return termsHash(terms);
}
/** The worker's answer, or its error thrown. */
async function ask<T>(m: Record<string, unknown>): Promise<T> {
  const r: PqResponse = await handle({ id: ++ids, ...m } as never);
  if (!r.ok) throw new Error(r.error);
  return r.value as T;
}
const prfBuf = (credential: AuthenticationResponseJSON): ArrayBuffer | null => {
  const p = prfOutputOf(credential.clientExtensionResults);
  return p ? (p.buffer.slice(p.byteOffset, p.byteOffset + p.byteLength) as ArrayBuffer) : null;
};

interface Co { db: DB; hw: PrfAuthenticator; n: number }
/** A ledger with `hw` as an approval passkey (a new company's first key, or another person's). */
async function company(hw = new PrfAuthenticator(), db = openDb(":memory:"), person?: string): Promise<Co> {
  const { window, code } = openEnrolment(db, { ...C, ...(person ? { addPerson: person } : {}) }, t0);
  expect(await processRegistration(db, item("registration", { code, credential: withoutPrf(hw.registerWithPrf({ challenge: window.challenge, ...C })) }), { label: person ?? "max" }, t0)).toMatchObject({ status: "pending" });
  confirmPasskey(db, fingerprintOf(hw.spkiSha256), t0);
  return { db, hw, n: 0 };
}

/** The page's binding of a worker leg (as pqHybridUi.ts pqEnrol runs it): start, create in the worker, one Face ID with PRF, bind. */
async function bindBody(c: Co, o: { company?: string; previous?: LegRecord } = {}) {
  const w = startPqLeg(c.db, { partner: c.hw.credentialId, ...C }, t0);
  const n = await ask<{ handle: string; credential_id: string; registration: Record<string, unknown>; bind_challenge: string }>({ op: "create", partner: c.hw.credentialId, challenge: w.challenge, rp: RPW });
  const hw = c.hw.assert({ challenge: n.bind_challenge, ...C, counter: ++c.n }, SALT);
  const b = await ask<{ pq_binding: Record<string, unknown>; wrap: Record<string, unknown>; vouch?: Record<string, unknown> }>({ op: "bind", handle: n.handle, prf: prfBuf(hw), company_id: o.company ?? pqCompanyId(c.db, t0), ...(o.previous ? { previous: o.previous } : {}) });
  return { partner: c.hw.credentialId, credential: n.registration, partner_binding: withoutPrf(hw), pq_binding: b.pq_binding, wrap: b.wrap, ...(b.vouch ? { vouch: b.vouch } : {}), legId: n.credential_id };
}
async function bindLeg(c: Co) {
  const { legId, ...body } = await bindBody(c);
  const out = await finishPqLeg(c.db, body, t0);
  expect(out, JSON.stringify(out)).toMatchObject({ ok: true, credential_id: legId, label: PQ_PRF_LEG_LABEL });
  return legId;
}
const recordOf = (c: Co): LegRecord => legWraps(c.db, [c.hw.credentialId], t0).legs[0]! as LegRecord;

/** One Face ID: the passkey's assertion over the unchanged challenge AND the PRF output; the worker's leg signs the same challenge. */
async function bothLegs(c: Co, hash: string, o: { legOver?: string; record?: LegRecord } = {}) {
  const hw = c.hw.assert({ challenge: challengeFor(hash), ...C, counter: ++c.n }, SALT);
  const pq = await ask<Record<string, unknown>>({ op: "assert", record: o.record ?? recordOf(c), prf: prfBuf(hw), challenge: challengeFor(o.legOver ?? hash), rp: RPW });
  return { hw: withoutPrf(hw), pq: pq as unknown as AuthenticationResponseJSON };
}
/** The engine's approval (src/engine/host.ts approve): the leg checked, the passkey's approval, the leg's signature stored. */
async function approve(c: Co, id: string, hash: string, s: { hw?: AuthenticationResponseJSON; pq?: AuthenticationResponseJSON }) {
  const keyId = s.hw?.id ?? s.pq?.id ?? null;
  const leg = await checkPqLeg(c.db, { keyId, termsSha256: hash, pq: s.pq });
  if (!leg.ok) return { status: "refused", message: leg.reason };
  const out = await processAssertion(c.db, item("assertion", { proposal_id: id, terms_sha256: hash, credential: s.hw ?? s.pq }, id), t0);
  if (out.status === "approved" && leg.leg) recordPqAssertion(c.db, { proposalId: id, termsSha256: hash, leg: leg.leg, pq: s.pq, counter: leg.counter }, t0);
  return out;
}

describe("the bytes the worker and the engine agree on", () => {
  it("the PRF input is SHA-256(\"purser/pq-approval-key/v1\") everywhere; the worker's AAGUID is the engine's; the PRF output never leaves the page", () => {
    expect(PQ_PRF_SALT_HEX).toBe(createHash("sha256").update(PQ_PRF_LABEL).digest("hex"));
    expect([PQ_PRF_SALT_HEX_UI, Buffer.from(SALT).toString("hex")]).toEqual([PQ_PRF_SALT_HEX, PQ_PRF_SALT_HEX]);
    expect(WORKER_AAGUID_SHARED).toBe(PQ_PRF_WORKER_AAGUID);
    const a = new PrfAuthenticator();
    const signed = a.assert({ challenge: "AAAA", ...C }, SALT);
    expect(prfOutputOf(signed.clientExtensionResults)).toHaveLength(32);
    expect(withoutPrf(signed).clientExtensionResults).toEqual({});
    expect(withoutPrf({ clientExtensionResults: { prf: { enabled: true, results: { first: "x" } } } })).toEqual({ clientExtensionResults: { prf: { enabled: true } } });
    // No user verification: no PRF output (the PRF for user-verified requests, WebAuthn L3 10.1.4).
    expect(a.assert({ challenge: "AAAA", ...C, userVerified: false }, SALT).clientExtensionResults).toEqual({});
  });
});

describe("the worker leg on a ledger: bound with the leg model, both signatures required", () => {
  it("binds an ML-DSA-87 worker leg: wrapped seed kept, never the seed or the PRF output; labelled; required from then on", async () => {
    const c = await company();
    expect(pqRequired(c.db)).toBe(false);
    const legId = await bindLeg(c);
    expect(pqRequired(c.db)).toBe(true);
    expect(activeLegs(c.db)).toEqual([expect.objectContaining({ credential_id: legId, partner_credential_id: c.hw.credentialId, alg: "ML-DSA-87", aaguid: PQ_PRF_WORKER_AAGUID, label: PQ_PRF_LEG_LABEL })]);
    expect(PQ_PRF_LEG_LABEL).toBe("hybrid post-quantum approval (passkey + ML-DSA-87, unlocked by the passkey's PRF)");
    expect(fromB64u(recordOf(c).wrapped_seed)).toHaveLength(PQ_WRAPPED_BYTES);
    expect(hasMlDsaKey(c.db)).toBe(true);
    const prf = c.hw.prfOf(SALT)!.toString("base64url");
    const dump = (c.db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as { name: string }[]).map((t) => JSON.stringify(c.db.prepare(`SELECT * FROM "${t.name}"`).all())).join("");
    expect(dump.includes(prf)).toBe(false);
    expect(pendingKeys()).toBe(0);
  });

  it("refuses a worker leg without its wrapped seed, or with a seed for another company; and any credential carrying the PRF output", async () => {
    const c = await company();
    // The PRF output in a credential: refused at the passkey's door and at the leg's, and nothing is stored.
    const h0 = propose(c.db, "P-0009");
    const leaked = c.hw.assert({ challenge: challengeFor(h0), ...C, counter: ++c.n }, SALT);
    expect(await processAssertion(c.db, item("assertion", { proposal_id: "P-0009", terms_sha256: h0, credential: leaked }, "P-0009"), t0)).toMatchObject({ status: "refused", message: expect.stringMatching(/PRF output/) });
    const { legId: _l, ...good } = await bindBody(c);
    expect(await finishPqLeg(c.db, { ...good, partner_binding: { ...good.partner_binding, clientExtensionResults: { prf: { results: { first: "AAAA" } } } } }, t0)).toMatchObject({ ok: false, reason: expect.stringMatching(/PRF output/) });
    expect(c.db.prepare("SELECT COUNT(*) AS n FROM passkey_assertions").get()).toEqual({ n: 0 });
    const { legId: _a, wrap: _w, ...noWrap } = await bindBody(c);
    expect(await finishPqLeg(c.db, noWrap, t0)).toMatchObject({ ok: false, reason: expect.stringMatching(/comes with its seed wrapped/) });
    const { legId: _b, ...other } = await bindBody(c, { company: "co_other" });
    expect(await finishPqLeg(c.db, other, t0)).toMatchObject({ ok: false, reason: "the wrapped seed is for another passkey or another company" });
    expect(activeLegs(c.db)).toEqual([]);
  });

  it("approves with both legs from one Face ID; the guard re-checks the stored leg before any transfer", async () => {
    const c = await company();
    await bindLeg(c);
    const hash = propose(c.db, "P-0001");
    expect(await approve(c, "P-0001", hash, await bothLegs(c, hash))).toMatchObject({ status: "approved" });
    expect(c.db.prepare("SELECT uv FROM pq_leg_assertions").get()).toEqual({ uv: "prf" });
    expect(beginExecution(c.db, "P-0001", undefined, t0)).toEqual(refundTerms("P-0001", "0.60"));
  });

  it("ES256 alone and ML-DSA alone are refused; a leg over 0.61 when the terms are 0.60, a replayed leg and another key's leg too", async () => {
    const c = await company();
    await bindLeg(c);
    const h60 = propose(c.db, "P-0001", "0.60");
    const both = await bothLegs(c, h60);
    expect(await approve(c, "P-0001", h60, { hw: both.hw })).toMatchObject({ status: "refused", message: expect.stringMatching(/the post-quantum one is missing/) });
    expect(await approve(c, "P-0001", h60, { pq: both.pq })).toMatchObject({ status: "refused", message: expect.stringMatching(/alone approves nothing/) });
    const over61 = await bothLegs(c, h60, { legOver: termsHash(refundTerms("P-0001", "0.61")) });
    expect(await approve(c, "P-0001", h60, over61)).toMatchObject({ status: "refused", message: expect.stringMatching(/does not verify over these terms/) });
    // A leg made for P-0002 replayed beside a fresh passkey signature for P-0001.
    const h2 = propose(c.db, "P-0002");
    const forP2 = await bothLegs(c, h2);
    const forP1 = await bothLegs(c, h60);
    expect(await approve(c, "P-0001", h60, { hw: forP1.hw, pq: forP2.pq })).toMatchObject({ status: "refused", message: expect.stringMatching(/does not verify over these terms/) });
    // Another ML-DSA-87 key's signature under this leg's id.
    const { secretKey } = ml_dsa87.keygen(new Uint8Array(32).fill(9));
    const pqForged = JSON.parse(JSON.stringify(forP1.pq)) as AuthenticationResponseJSON;
    pqForged.response.signature = toB64u(ml_dsa87.sign(new Uint8Array(1), secretKey));
    expect(await approve(c, "P-0001", h60, { hw: forP1.hw, pq: pqForged })).toMatchObject({ status: "refused", message: expect.stringMatching(/does not verify/) });
    expect(await approve(c, "P-0001", h60, forP1)).toMatchObject({ status: "approved" });
  });

  it("a wrong PRF output does not unwrap (AES-GCM refuses): the worker answers an error and nothing is sent", async () => {
    const c = await company();
    await bindLeg(c);
    const hash = propose(c.db, "P-0001");
    const rec = recordOf(c);
    const sign = (prf: ArrayBuffer | null, r = rec) => ask({ op: "assert", record: r, prf, challenge: challengeFor(hash), rp: RPW });
    await expect(sign(new Uint8Array(32).fill(7).buffer)).rejects.toThrow(/does not unlock this post-quantum key \(AES-GCM refused it\); nothing was sent/);
    const other = new PrfAuthenticator().prfOf(SALT)!;
    await expect(sign(other.buffer.slice(other.byteOffset, other.byteOffset + 32) as ArrayBuffer)).rejects.toThrow(/AES-GCM refused/);
    await expect(sign(null)).rejects.toThrow(/gave no PRF output/);
    // The wrapped seed moved to another company, another passkey or another leg (its AES-GCM additional data) does not open.
    const right = c.hw.prfOf(SALT)!;
    for (const moved of [{ company_id: "co_other" }, { partner_credential_id: "another" }, { credential_id: "another-leg" }]) {
      await expect(sign(right.buffer.slice(right.byteOffset, right.byteOffset + 32) as ArrayBuffer, { ...rec, ...moved })).rejects.toThrow(/AES-GCM refused/);
    }
    expect(c.db.prepare("SELECT COUNT(*) AS n FROM passkey_assertions").get()).toEqual({ n: 0 });
  });

  it("a payment's note names both keys, and there is none once its terms are not what they signed", async () => {
    const c = await company();
    await bindLeg(c);
    const terms = { ...refundTerms("P-0001", "0.60"), kind: "supplier_payment", payee: "Bergtex Textil GmbH", amount: "0.60", currency: "EUR", invoice_no: "BTX-1" } as unknown as ReturnType<typeof refundTerms>;
    createProposal(c.db, { terms, createdBy: "support" }, t0);
    const hash = termsHash(terms);
    expect(signedNote(c.db, "P-0001")).toBeNull();
    expect(await approve(c, "P-0001", hash, await bothLegs(c, hash))).toMatchObject({ status: "approved" });
    expect(signedNote(c.db, "P-0001")).toMatchObject({ payee: "Bergtex Textil GmbH", signatures: ["passkey", "post_quantum"], terms_sha256: hash });
    c.db.prepare("UPDATE proposals SET terms_json = ? WHERE proposal_id = 'P-0001'").run(JSON.stringify({ ...terms, payee: "Someone else" }));
    expect(signedNote(c.db, "P-0001")).toBeNull();
  });

  it("the guard refuses a transfer when the stored leg was tampered with or deleted", async () => {
    for (const tamper of ["flip", "delete"] as const) {
      const c = await company();
      await bindLeg(c);
      const hash = propose(c.db, "P-0001");
      expect(await approve(c, "P-0001", hash, await bothLegs(c, hash))).toMatchObject({ status: "approved" });
      if (tamper === "flip") {
        const row = c.db.prepare("SELECT assertion_json FROM pq_leg_assertions").get() as { assertion_json: string };
        const r = JSON.parse(row.assertion_json) as AuthenticationResponseJSON;
        const raw = fromB64u(r.response.signature); raw[100] = raw[100]! ^ 1;
        r.response.signature = toB64u(raw);
        c.db.prepare("UPDATE pq_leg_assertions SET assertion_json = ?").run(JSON.stringify(r));
      } else c.db.prepare("DELETE FROM pq_leg_assertions").run();
      expect(() => beginExecution(c.db, "P-0001", undefined, t0)).toThrow(tamper === "flip" ? /stored post-quantum signature does not verify over the exact terms/ : /no post-quantum signature of the key bound to passkey/);
    }
  });

  it("the leg is removed only with its own signature (unlocked in one Face ID); the passkey then approves nothing until a new leg", async () => {
    const c = await company();
    const legId = await bindLeg(c);
    const { challenge } = await ask<{ challenge: string }>({ op: "revoke_challenge", credential_id: legId });
    const hw = c.hw.assert({ challenge, ...C, counter: ++c.n }, SALT);
    const own = await ask<Record<string, unknown>>({ op: "assert", record: recordOf(c), prf: prfBuf(hw), challenge, rp: RPW });
    // The passkey's own signature is not the leg's.
    expect(await revokePqLeg(c.db, { credential_id: legId, assertion: withoutPrf(hw) }, t0)).toMatchObject({ ok: false });
    expect(await revokePqLeg(c.db, { credential_id: legId, assertion: own }, t0)).toEqual({ ok: true, revoked: legId });
    const hash = propose(c.db, "P-0001");
    expect(await approve(c, "P-0001", hash, { hw: c.hw.sign({ challenge: challengeFor(hash), ...C, counter: ++c.n }) })).toMatchObject({ status: "refused", message: expect.stringMatching(/no post-quantum key bound/) });
    // 4 Dec review (M1): the requirement in force, a new worker leg needs a vouch or a recovery (two people and a
    // cooling-off, src/passkey/pqLegRecovery.ts; test/pq-leg.test.ts): never the passkey alone.
    const { legId: _again, ...again } = await bindBody(c);
    expect(await finishPqLeg(c.db, again, t0)).toMatchObject({ ok: false, reason: expect.stringMatching(/none is active to vouch for a new one, or after a recovery/) });
    expect(pqRequired(c.db)).toBe(true);
  });
});

describe("hybrid by default: \"require hybrid approvals\" per company", () => {
  it("a new company: on by default, in force from its first leg; then a classical key's approval is refused", async () => {
    const c = await company();
    expect(hybridPolicyOf(c.db)).toEqual({ on: true, enforced: false, since: null, how: "on for a new company: in force from its first post-quantum leg", large_above: null });
    // Before any leg (a device without PRF), the classical key approves: the fallback, not a lock-out.
    const h1 = propose(c.db, "P-0001");
    expect(await approve(c, "P-0001", h1, { hw: c.hw.sign({ challenge: challengeFor(h1), ...C, counter: ++c.n }) })).toMatchObject({ status: "approved" });
    const anna = await company(new PrfAuthenticator({ prf: false }), c.db, "anna");
    await bindLeg(c);
    expect(hybridPolicyOf(c.db)).toMatchObject({ on: true, enforced: true });
    const h2 = propose(c.db, "P-0002");
    expect(await approve(anna, "P-0002", h2, { hw: anna.hw.sign({ challenge: challengeFor(h2), ...C, counter: ++anna.n }) })).toMatchObject({ status: "refused", message: expect.stringMatching(/requires the post-quantum signature beside the passkey, and this passkey has no post-quantum key bound/) });
    // The classical approval made before does not run now either: the guard asks for the leg before money moves.
    expect(() => beginExecution(c.db, "P-0001", undefined, t0)).toThrow(/post-quantum signature/);
  });

  it("an existing company: off until its CFO signs the policy change (binding a leg does not switch it on: 4 Dec review, M1)", async () => {
    const db = openDb(":memory:");
    // It had an approval key before hybrid approvals were the default.
    db.prepare("INSERT INTO passkeys (credential_id, public_key, counter, transports, rp_id, origin, label, aaguid, registration_json, enrolled_at, status) VALUES ('old-key-0001', 'AA', 0, NULL, ?, ?, 'max', NULL, '{}', ?, 'REVOKED')").run(RP, ORIGIN, t0.toISOString());
    const c = await company(new PrfAuthenticator(), db);
    expect(hybridPolicyOf(c.db)).toMatchObject({ on: false, enforced: false, how: "off: the CFO switches it on with a signed policy change (approval.pq_required)" });
    await bindLeg(c);
    expect(hybridPolicyOf(c.db)).toMatchObject({ on: false, enforced: false });
    // An unsigned settings row only tightens, and counts; deleting the policy rows beside it lifts nothing.
    c.db.prepare("INSERT INTO settings (key, value, updated_at) VALUES ('approval.pq_required', 'on', ?)").run(t0.toISOString());
    expect(hybridPolicyOf(c.db)).toMatchObject({ on: true, enforced: true, how: "required by the CFO's signed policy; in force since the company's first post-quantum leg" });
    c.db.prepare("DELETE FROM pq_policy").run();
    expect(pqRequired(c.db)).toBe(true);
  });

  it("the fallback: a passkey without PRF gets no leg (the worker says so), is labelled classical and approves as before", async () => {
    const c = await company(new PrfAuthenticator({ prf: false }));
    await expect(bindBody(c)).rejects.toThrow(/gave no PRF output: it cannot hold a post-quantum key, so it stays classical \(no post-quantum leg\)/);
    expect(CLASSICAL_LABEL).toBe("classical (no post-quantum leg)");
    expect(pqRequired(c.db)).toBe(false);
    const hash = propose(c.db, "P-0001");
    expect(await approve(c, "P-0001", hash, { hw: c.hw.sign({ challenge: challengeFor(hash), ...C, counter: ++c.n }) })).toMatchObject({ status: "approved" });
    expect(beginExecution(c.db, "P-0001", undefined, t0)).toMatchObject({ total: "0.60" });
  });

  it("the console binds a new key's worker leg by default, labels the fallback, and prompts the upgrade when a classical key's ceremony gives a PRF output", async () => {
    const { PQ_HYBRID_JS } = await import("../cloud/src/pqHybridUi.js");
    const page = readFileSync(new URL("../cloud/src/console.ts", import.meta.url), "utf8");
    expect(page).toContain("const pq=r&&r.credential_id?await pqAfterCreate(r.credential_id,made):{kind:'classical'};");
    expect(page).toContain("clientExtensionResults:noPrfResults(c.getClientExtensionResults())");
    // Every approval ceremony asks for the PRF: the emergency stop directly and, through approvalCredential
    // (cloud/src/consoleSpc.ts, which never takes SPC's dialog for a key with a worker leg), the payment card's and
    // awxSign's: Pay all ready, Pay selected and the CFO's rules (cloud/src/changeStep.ts).
    const asks = page.match(/challenge:fromB64u\(p\.challenge\),rpId:CFG\.rpId,allowCredentials:[^}]*\}\}/g) ?? [];
    expect(asks).toHaveLength(1);
    for (const a of asks) expect(a).toContain("extensions:pqExt()");
    expect(page).toContain("try{c=await approvalCredential(p,allow,keyNext||legged,pqExt())}");
    expect(readFileSync(new URL("../cloud/src/awxActUi.ts", import.meta.url), "utf8")).toContain("const c=await approvalCredential(p,allow,key||legged,pqExt());");
    expect(readFileSync(new URL("../cloud/src/changeStep.ts", import.meta.url), "utf8")).toContain("const a=await awxSign(p);");
    expect(page).not.toContain("body:{terms_sha256:p.terms_sha256,credential:signedOf(c)}");
    expect(PQ_HYBRID_JS).toContain("async function pqAfterCreate(credId,made){if(!prfReported(made))return {kind:'classical'};");
    expect(PQ_HYBRID_JS).toContain("'/v1/engine/passkey/pq/finish'");
    const run = new Function("t", "el", "btn", "note", `${PQ_HYBRID_JS}\nreturn { prfReported, noPrfResults, pqOffer, set: (id) => { pqOfferFor = id } };`);
    const words: string[] = [];
    const el = (_tag: string, _cls: string, kids?: unknown) => ({ kids, setAttribute() {}, replaceChildren() {} });
    const ui = run((k: string) => { words.push(k); return k; }, el, (label: string) => ({ label, id: "", onclick: null }), (text: string) => ({ text })) as
      { prfReported: (m: unknown) => boolean; noPrfResults: (r: unknown) => unknown; pqOffer: () => unknown; set: (id: string) => void };
    expect(ui.prfReported({ getClientExtensionResults: () => ({ prf: { enabled: true } }) })).toBe(true);
    expect(ui.prfReported({ getClientExtensionResults: () => ({ prf: { enabled: false } }) })).toBe(false);
    expect(ui.prfReported({ getClientExtensionResults: () => ({}) })).toBe(false);
    expect(ui.noPrfResults({ prf: { enabled: true, results: { first: new ArrayBuffer(32) } }, credProps: { rk: true } })).toEqual({ prf: { enabled: true }, credProps: { rk: true } });
    expect(ui.pqOffer()).toBeNull();
    ui.set("cred-1");
    expect(ui.pqOffer()).not.toBeNull();
    expect(words).toEqual(expect.arrayContaining(["cs.pq.add", "cs.pq.upgrade_q"]));
    expect(PQ_HYBRID_JS).toContain("if(!rec){if(prf){new Uint8Array(prf).fill(0);pqOfferFor=id}return body}");
    const { MESSAGES } = await import("../src/ui/i18n.js");
    expect([MESSAGES.en["cs.pq.classical"], MESSAGES.nl["cs.pq.classical"]]).toEqual(["classical (no post-quantum leg)", "klassiek (geen post-kwantumhandtekening)"]);
  });
});

/**
 * A /try visitor's test company keeps the post-quantum requirement off by default (X-PLAN-029, TRY_DEMO_DEFAULTS); this
 * one switches it on, as the settings row may (an unsigned "on" only tightens: src/passkey/pqLegGuard.ts pqPolicyOn).
 */
const requireHybrid = (db: DB) => db.prepare("INSERT INTO settings (key, value, updated_at) VALUES ('approval.pq_required', 'on', '2026-12-10T09:00:00Z') ON CONFLICT(key) DO UPDATE SET value = 'on'").run();

describe("Purser Cloud: a worker leg bound over the routes, both signatures to approve and pay", () => {
  let c: TestCloud;
  const ledgers = new Map<string, DB>();
  let s: string, tenant: string;
  const phone = new PrfAuthenticator({ aaguid: "6a5f1c3e-1111-4222-8333-444455556666" });
  const cc = { origin: CLOUD_ORIGIN, rpId: CLOUD_RP };
  const rp = { rpId: CLOUD_RP, origin: CLOUD_ORIGIN };
  let n = 0;
  const engine = async () => (await c.req("GET", "/v1/engine", { key: s })).json as { passkeys: { credential_id: string; kind: string; kind_words: string }[]; require_hybrid: { on: boolean; enforced: boolean } };

  beforeAll(async () => {
    c = testCloud({ engine: true, tryIt: {}, onLedger: (tenantId, db) => { ledgers.set(tenantId, db); } });
    expect((await c.req("POST", "/v1/try/admin", { key: ADMIN_TOKEN, body: { op: "set", key: "starts", value: "on" } })).status).toBe(200);
    const started = (await c.req("POST", "/v1/try/start", { body: {}, headers: { "cf-connecting-ip": "203.0.113.79" } })).json;
    s = started.session as string; tenant = started.tenant as string;
    expect((await c.req("GET", "/v1/engine", { key: s })).status).toBe(200);
    requireHybrid(ledgers.get(started.tenant as string)!);
    const st = await c.req("POST", "/v1/engine/passkey/start", { key: s });
    const fin = await c.req("POST", "/v1/engine/passkey/finish", { key: s, body: { code: st.json.code, credential: withoutPrf(phone.registerWithPrf({ challenge: st.json.challenge as string, ...cc })) } });
    expect(fin.status, JSON.stringify(fin.json)).toBe(200);
  });
  afterAll(() => c.close());

  it("labels the key classical and the company \"require hybrid\" on; binds the worker leg over the routes; then hybrid and in force", { timeout: 60_000 }, async () => {
    expect(await engine()).toMatchObject({ passkeys: [expect.objectContaining({ credential_id: phone.credentialId, kind: "classical", kind_words: CLASSICAL_LABEL })], require_hybrid: { on: true, enforced: false } });
    const ps = (await c.req("POST", "/v1/engine/passkey/pq/start", { key: s })).json as { challenge: string; partner: string; vouch_keys: string[] };
    expect(ps).toMatchObject({ partner: phone.credentialId, vouch_keys: [] });
    const wraps0 = (await c.req("GET", "/v1/engine/passkey/pq/wraps", { key: s })).json as { company_id: string; legs: unknown[] };
    expect(wraps0.legs).toEqual([]);
    const k = await ask<{ handle: string; registration: Record<string, unknown>; bind_challenge: string }>({ op: "create", partner: ps.partner, challenge: ps.challenge, rp });
    const hw = phone.assert({ challenge: k.bind_challenge, ...cc, counter: ++n }, SALT);
    const b = await ask<{ pq_binding: Record<string, unknown>; wrap: Record<string, unknown> }>({ op: "bind", handle: k.handle, prf: prfBuf(hw), company_id: wraps0.company_id });
    const fin = await c.req("POST", "/v1/engine/passkey/pq/finish", { key: s, body: { credential: k.registration, partner_binding: withoutPrf(hw), pq_binding: b.pq_binding, wrap: b.wrap } });
    expect(fin.status, JSON.stringify(fin.json)).toBe(200);
    expect(fin.json.label).toBe(PQ_PRF_LEG_LABEL);
    expect(await engine()).toMatchObject({ passkeys: [expect.objectContaining({ kind: "hybrid", kind_words: PQ_PRF_LEG_LABEL })], require_hybrid: { on: true, enforced: true } });
    const wraps = (await c.req("GET", "/v1/engine/passkey/pq/wraps", { key: s })).json as { legs: LegRecord[] };
    expect(wraps.legs).toHaveLength(1);
    expect(fromB64u(wraps.legs[0]!.wrapped_seed)).toHaveLength(PQ_WRAPPED_BYTES);
  });

  it("approves only with both, pays the exact terms with both (one Face ID each), and refuses one cent more", { timeout: 60_000 }, async () => {
    const invoice = ((await c.req("POST", "/v1/engine/samples/clean", { key: s })).json.invoice as { id: string }).id;
    const p = (await c.req("POST", `/v1/engine/invoices/${invoice}/pay`, { key: s })).json.proposal as { id: string; challenge: string; terms_sha256: string };
    const rec = ((await c.req("GET", "/v1/engine/passkey/pq/wraps", { key: s })).json as { legs: LegRecord[] }).legs[0]!;
    const hw = phone.assert({ challenge: p.challenge, ...cc, counter: ++n }, SALT);
    const pq = await ask<Record<string, unknown>>({ op: "assert", record: rec, prf: prfBuf(hw), challenge: p.challenge, rp });
    const credential = withoutPrf(hw);
    const ap = (body: Record<string, unknown>) => c.req("POST", `/v1/engine/proposals/${p.id}/approve`, { key: s, body: { terms_sha256: p.terms_sha256, ...body } });
    expect((await ap({ credential })).json).toMatchObject({ status: "refused" });
    expect((await ap({ credential: pq })).json).toMatchObject({ status: "refused" });
    expect((await ap({ credential, pq })).json).toMatchObject({ status: "approved" });
    const terms = (await c.req("GET", `/v1/engine/proposals/${p.id}/terms`, { key: s })).json.terms as Record<string, unknown>;
    expect(JSON.stringify({ terms, credential, pq }).length).toBeLessThanOrEqual(PAY_BODY_MAX_BYTES);
    expect((await c.req("POST", `/v1/engine/proposals/${p.id}/pay`, { key: s, body: { terms, credential } })).json.outcome).toBe("refused");
    expect((await c.req("POST", `/v1/engine/proposals/${p.id}/pay`, { key: s, body: { terms: { ...terms, amount: "1850.01" }, credential, pq } })).json.outcome).toBe("refused");
    const paid = await c.req("POST", `/v1/engine/proposals/${p.id}/pay`, { key: s, body: { terms, credential, pq } });
    expect(paid.json.outcome, JSON.stringify(paid.json).slice(0, 400)).toBe("paid");
  });

  it("beside a passkey of a kind reported unsafe, the page binds the new passkey's leg itself: the old leg signs for it after one ceremony of the old passkey", { timeout: 60_000 }, async () => {
    const next = new PrfAuthenticator({ aaguid: "7b5f1c3e-1111-4222-8333-444455556666" }), keys = [phone, next];
    const st = await c.req("POST", "/v1/engine/passkey/start", { key: s, body: { add: true } });
    const made = { code: st.json.code, credential: withoutPrf(next.registerWithPrf({ challenge: st.json.challenge as string, ...cc })) };
    const asked = await c.req("POST", "/v1/engine/passkey/finish", { key: s, body: made });
    const fin = await c.req("POST", "/v1/engine/passkey/finish", { key: s, body: { ...made, endorsement: withoutPrf(phone.assert({ challenge: (asked.json.endorse as { challenge: string }).challenge, ...cc, counter: ++n })) } });
    expect(fin.status, JSON.stringify(fin.json)).toBe(200);
    applyModelList(ledgers.get(tenant)!, { no: 1, nextUpdate: "2027-01-20", models: [{ aaguid: phone.aaguid, status: "REVOKED", description: null }] }, new Date());
    // The page's own script, with the browser's passkeys and worker played here.
    const asks: string[] = [];
    const get = async ({ publicKey: o }: { publicKey: { challenge: Uint8Array; allowCredentials: { id: Uint8Array }[]; extensions: { prf: { eval: { first: Uint8Array } } } } }) => {
      const k = keys.find((x) => x.credentialId === toB64u(o.allowCredentials[0]!.id))!;
      asks.push(k === phone ? "old" : "new");
      const a = k.assert({ challenge: toB64u(o.challenge), ...cc, counter: ++n }, o.extensions.prf.eval.first), first = new Uint8Array(prfBuf(a)!);
      return { signed: withoutPrf(a), getClientExtensionResults: () => ({ prf: { results: { first } } }) };
    };
    class PageWorker { onmessage: ((e: { data: unknown }) => void) | null = null; postMessage(m: never) { void handle(m).then((data) => this.onmessage?.({ data })); } terminate() { /* nothing runs */ } }
    const engineCall = async (path: string, o?: { method: string; body?: unknown }) => { const r = await c.req(o?.method ?? "GET", path, { key: s, ...(o?.body ? { body: o.body } : {}) }); if (r.status > 299) throw new Error(String(r.json.error)); return r.json; };
    const page = { CFG: rp, location: { origin: CLOUD_ORIGIN }, navigator: { credentials: { get } }, Worker: PageWorker, engineCall, engineStale: () => undefined, t: (k: string) => k, Expired: class extends Error {}, b64u: toB64u, fromB64u, signedOf: (x: { signed: unknown }) => x.signed };
    const { pqEnrol } = new Function(...Object.keys(page), `${PQ_LEG_JS}\nreturn { pqEnrol };`)(...Object.values(page)) as { pqEnrol: () => Promise<Record<string, unknown>> };
    expect(await pqEnrol()).toMatchObject({ partner_credential_id: next.credentialId, replaced: null });
    expect(asks).toEqual(["new", "old"]);
    expect((await engine()).passkeys.map((k) => k.kind)).toEqual(["hybrid", "hybrid"]);
  });

  it("the committed worker is what npm run pq:worker builds, served from this origin under a CSP of its own; the console's CSP stays strict", async () => {
    const { pqWorkerGen, pqWorkerSource } = await import("../scripts/pqWorkerBuild.js");
    expect(readFileSync(new URL("../cloud/src/pqWorker.gen.ts", import.meta.url), "utf8")).toBe(pqWorkerGen(await pqWorkerSource()));
    const res = await c.fetch(`${CLOUD_ORIGIN}/assets/pq-approval-worker.mjs`);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("text/javascript; charset=utf-8");
    expect(res.headers.get("content-security-policy")).toBe("default-src 'none'; script-src 'none'; connect-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'");
    expect(await res.text()).not.toMatch(/\beval\(|new Function|importScripts|fetch\(|XMLHttpRequest|document\./);
    const csp = consoleCsp("n0nce");
    expect(csp).toContain("worker-src 'self'");
    expect(csp).not.toContain("unsafe-eval");
    expect(readFileSync(new URL("../src/passkey/pqWorker.ts", import.meta.url), "utf8")).not.toMatch(/document\.|window\.\w/);
  });
});
