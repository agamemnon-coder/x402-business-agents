// Domain separation of what a passkey signs (security review, 30 November, finding 1). Before it, a sign-in signed the
// relay's random bytes as is and an approval the raw terms hash, with the same passkey: a modified relay could serve a
// waiting terms hash as a "sign-in" challenge and get a valid approval. Now an approval signs SHA-256("purser/approve/v1"
// ‖ hash) and a sign-in SHA-256("purser/signin/v1" ‖ nonce), derived by the page. This holds every party to that:
// the runner, the synchronous re-check, the phone page, the relay, Purser Cloud, the receipt and proof-bundle verifiers
// (Node and browser), and that a stored v0 approval made before the switch still verifies while one dated after it
// does not. Breaks if any of them signs or accepts the other ceremony's challenge, or a raw hash after the switch.
import { cfoStopPage } from "../cloud/src/cfoStop.js";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import Database from "better-sqlite3";
import { isoCBOR } from "@simplewebauthn/server/helpers";
import { describe, expect, it } from "vitest";
import { WAIT_JS } from "../cloud/src/consoleWait.js";
import * as domain from "../src/lib/challengeDomain.js";
import { approvalChallenge, signInChallenge } from "../src/approve/client.js";
import type { PasskeyRow } from "../src/passkey/ledger.js";
import { challengeFor, rawChallengeFor, signInChallengeFor, verifyStoredSignature, V0_AFTER_SWITCH } from "../src/passkey/storedSignature.js";
import { verifyApprovalSignature } from "../src/passkey/webauthn.js";
import { FakeAuthenticator } from "../src/redteam/authenticator.js";
import { sha256Hex } from "../src/lib/terms.js";
import { canonicalTerms, verifyReceipt, type TryReceipt } from "../src/try/receipt.js";
import { VERIFY_CORE } from "../src/try/verify.js";
import { PROOF_VERIFY_JS, verifyProofBundle } from "../src/proof/bundle.js";
import { softPasskey, type SoftPasskey } from "../src/metal/softPasskey.js";
import { openDb } from "../src/db/open.js";
import { TERMS_SCHEMA, type Terms } from "../src/lib/terms.js";
import { openEnrolment, recordPasskey } from "../src/passkey/ledger.js";
import { createProposal } from "../src/policy/approvals.js";
import { buildRelayState, stateHash, type RelayState } from "../src/relay/state.js";
import { Relay, viewKeyForWeek, type Sql } from "../worker/src/core.js";
import { consoleText } from "./support/consoleText.js";

const RP = "purser.example";
const ORIGIN = `https://${RP}`;
const HASH = sha256Hex("the exact terms");
const BEFORE = "2026-11-20T10:00:00.000Z";
const AFTER = "2026-12-02T10:00:00.000Z";
const b64 = (b: Uint8Array) => Buffer.from(b).toString("base64url");
const tagged = (tag: string, payload: Buffer) => createHash("sha256").update(Buffer.concat([Buffer.from(tag, "utf8"), payload])).digest("base64url");

function pinned(phone: FakeAuthenticator): PasskeyRow {
  const reg = phone.register({ challenge: "x", origin: ORIGIN, rpId: RP });
  const att = isoCBOR.decodeFirst<Map<string, Uint8Array>>(new Uint8Array(Buffer.from(reg.response.attestationObject, "base64url")));
  const auth = Buffer.from(att.get("authData")!);
  const cose = auth.subarray(55 + auth.readUInt16BE(53));
  return { credential_id: phone.credentialId, public_key: b64(cose), counter: 0, transports: null, rp_id: RP, origin: ORIGIN, label: "max", aaguid: null, registration_json: "{}", enrolled_at: "2026-11-01T10:00:00Z", status: "ACTIVE" };
}

describe("the two tags, the same everywhere", () => {
  it("an approval's challenge is SHA-256(\"purser/approve/v1\" ‖ hash), a sign-in's SHA-256(\"purser/signin/v1\" ‖ nonce), in the runner, the shared module and the phone page", async () => {
    const nonce = b64(Buffer.from("a relay's thirty-two random bytes"));
    const approve = tagged("purser/approve/v1", Buffer.from(HASH, "hex"));
    const signIn = tagged("purser/signin/v1", Buffer.from(nonce, "base64url"));
    expect(challengeFor(HASH)).toBe(approve);
    expect(await domain.approvalChallengeOf(HASH)).toBe(approve);
    expect(b64(await approvalChallenge(HASH))).toBe(approve);
    expect(signInChallengeFor(nonce)).toBe(signIn);
    expect(await domain.signInChallengeOf(nonce)).toBe(signIn);
    expect(b64(await signInChallenge(nonce))).toBe(signIn);
    // Never the raw bytes, and never each other, even when the relay's "nonce" is the terms hash itself.
    const hashAsNonce = Buffer.from(HASH, "hex").toString("base64url");
    expect(new Set([challengeFor(HASH), rawChallengeFor(HASH), signInChallengeFor(hashAsNonce)]).size).toBe(3);
  });

  it("the browser verifiers carry the same tag and switch moment as the runner", () => {
    expect(PROOF_VERIFY_JS).toContain(`PV_APPROVE_TAG = "${domain.APPROVE_TAG}", PV_V1_SINCE = "${domain.CHALLENGE_V1_SINCE}"`);
    expect(VERIFY_CORE).toContain(`var APPROVE_TAG = ${JSON.stringify(domain.APPROVE_TAG)}, V1_SINCE = ${JSON.stringify(domain.CHALLENGE_V1_SINCE)}`);
    expect(consoleText()).toContain("encode('purser/signin/v1')");
    expect(readFileSync("src/try/sign.ts", "utf8")).toContain('encode("purser/approve/v1")');
  });
});

describe("a sign-in never verifies as an approval, and the other way round", () => {
  const max = new FakeAuthenticator();
  const pk = pinned(max);

  it("the runner refuses a sign-in over the terms hash as nonce, and the raw hash an old page would have signed", async () => {
    const nonce = Buffer.from(HASH, "hex").toString("base64url");
    const signIn = max.sign({ challenge: signInChallengeFor(nonce), origin: ORIGIN, rpId: RP, counter: 3 });
    const raw = max.sign({ challenge: nonce, origin: ORIGIN, rpId: RP, counter: 4 });
    const good = max.sign({ challenge: challengeFor(HASH), origin: ORIGIN, rpId: RP, counter: 5 });
    expect(await verifyApprovalSignature(signIn, HASH, pk, 0)).toMatchObject({ ok: false });
    expect(await verifyApprovalSignature(raw, HASH, pk, 0)).toEqual({ ok: false, reason: V0_AFTER_SWITCH });
    expect(await verifyApprovalSignature(good, HASH, pk, 0)).toMatchObject({ ok: true });
    expect(verifyStoredSignature(signIn, HASH, pk)).toMatchObject({ ok: false });
    expect(verifyStoredSignature(raw, HASH, pk)).toEqual({ ok: false, reason: V0_AFTER_SWITCH });
    expect(verifyStoredSignature(good, HASH, pk)).toEqual({ ok: true });
  });

  it("a stored v0 approval verifies when it was signed before the switch, never after it (or undated)", async () => {
    const raw = max.sign({ challenge: rawChallengeFor(HASH), origin: ORIGIN, rpId: RP, counter: 6 });
    expect(await verifyApprovalSignature(raw, HASH, pk, 0, { signedAt: BEFORE })).toMatchObject({ ok: true });
    expect(verifyStoredSignature(raw, HASH, pk, { signedAt: BEFORE })).toEqual({ ok: true });
    for (const signedAt of [AFTER, domain.CHALLENGE_V1_SINCE, null, "not a date"]) {
      expect(await verifyApprovalSignature(raw, HASH, pk, 0, { signedAt }), String(signedAt)).toEqual({ ok: false, reason: V0_AFTER_SWITCH });
      expect(verifyStoredSignature(raw, HASH, pk, { signedAt }), String(signedAt)).toEqual({ ok: false, reason: V0_AFTER_SWITCH });
    }
    // An owners_execute signs the on-chain digest as is (raw), and only that: a v1 one is not the contract's.
    expect(await verifyApprovalSignature(raw, HASH, pk, 0, { raw: true })).toMatchObject({ ok: true });
    const v1 = max.sign({ challenge: challengeFor(HASH), origin: ORIGIN, rpId: RP, counter: 7 });
    expect(await verifyApprovalSignature(v1, HASH, pk, 0, { raw: true })).toMatchObject({ ok: false });
  });
});

// ── The relay: its sign-in takes only SHA-256("purser/signin/v1" ‖ its nonce); its approval queue only approval challenges.

const RT = "kit11.example.workers.dev";
const BASE = `https://${RT}`;
const TOKEN = "t".repeat(64);
const t0 = new Date("2026-11-05T10:00:00Z");
const terms: Terms = { schema: TERMS_SCHEMA, kind: "refund_batch", proposal_id: "P-0001", expires_at: "2026-11-05T10:10:00Z", total: "0.60" };
const sqlOver = (db: Database.Database): Sql => ({ exec(query, ...bindings) { const st = db.prepare(query); const rows = st.reader ? st.all(...bindings) : (st.run(...bindings), []); return { toArray: () => rows }; } });
const xy = (p: SoftPasskey) => ({ x: Buffer.from(p.key.qx.slice(2), "hex").toString("base64url"), y: Buffer.from(p.key.qy.slice(2), "hex").toString("base64url") });

function relayWith(p: SoftPasskey): { r: Relay; s: RelayState } {
  const db = openDb(":memory:");
  createProposal(db, { terms, createdBy: "support" }, t0);
  const { window } = openEnrolment(db, { rpId: RT, origin: BASE }, t0);
  recordPasskey(db, { window, credentialId: "cred-1", publicKey: "pk", counter: 0, transports: null, aaguid: null, registrationJson: "{}", label: "max" }, t0);
  const s = buildRelayState(db, { rpId: RT, relayToken: TOKEN }, t0);
  s.approvals.passkey.credentials = [{ id: "cred-1", label: "max", enrolled_at: t0.toISOString(), public_key: xy(p) }];
  const r = new Relay(sqlOver(new Database(":memory:")), { relayToken: TOKEN, now: () => t0, mfa: true });
  return { r, s };
}
const rq = (path: string, o: { method?: string; view?: string; body?: unknown } = {}) => new Request(`${BASE}${path}`, {
  method: o.method ?? "GET", headers: { origin: BASE, "content-type": "application/json", ...(o.view ? { "x-kit11-view": o.view } : {}) },
  ...(o.body !== undefined ? { body: JSON.stringify(o.body) } : {}),
});
const cred = (a: { authenticatorData: Uint8Array; clientDataJSON: Uint8Array; signature: Uint8Array }) => ({ id: "cred-1", response: { authenticatorData: b64(a.authenticatorData), clientDataJSON: b64(a.clientDataJSON), signature: b64(a.signature) } });

describe("the relay", () => {
  it("signs in only with the sign-in challenge of its own nonce: not the nonce as is, not an approval's challenge", async () => {
    const p = softPasskey();
    const { r, s } = relayWith(p);
    expect((await r.fetch(new Request(`${BASE}/api/runner/sync`, { method: "POST", headers: { authorization: `Bearer ${TOKEN}`, "content-type": "application/json" }, body: JSON.stringify({ state_hash: stateHash(s), state: s, acks: [] }) }))).status).toBe(200);
    const view = await viewKeyForWeek(TOKEN, t0);
    const tryWith = async (sign: (nonce: string) => string) => {
      const { challenge } = (await (await r.fetch(rq("/api/session/options", { method: "POST", view, body: {} }))).json()) as { challenge: string };
      const a = p.assert("0x00", { challenge: sign(challenge), origin: BASE, rpId: RT });
      return (await r.fetch(rq("/api/session", { method: "POST", view, body: { challenge, credential: cred(a) } }))).status;
    };
    expect(await tryWith((n) => n)).toBe(401);
    expect(await tryWith((n) => challengeFor(Buffer.from(n, "base64url").toString("hex")))).toBe(401);
    expect(await tryWith((n) => signInChallengeFor(n))).toBe(200);
    // And its approval queue takes no sign-in: a signature over the sign-in challenge of the terms hash is not for the terms.
    const p1 = s.approvals.proposals[0]!;
    const asSignIn = p.assert("0x00", { challenge: signInChallengeFor(Buffer.from(p1.terms_sha256, "hex").toString("base64url")), origin: BASE, rpId: RT });
    const raw = p.assert("0x00", { challenge: rawChallengeFor(p1.terms_sha256), origin: BASE, rpId: RT });
    for (const a of [asSignIn, raw]) {
      const res = await r.fetch(rq("/api/assertions", { method: "POST", view, body: { proposal_id: p1.proposal_id, terms_sha256: p1.terms_sha256, credential: { ...cred(a), rawId: "cred-1", type: "public-key", clientExtensionResults: {} } } }));
      expect(res.status).toBe(400);
    }
    const good = p.assert("0x00", { challenge: challengeFor(p1.terms_sha256), origin: BASE, rpId: RT });
    expect((await r.fetch(rq("/api/assertions", { method: "POST", view, body: { proposal_id: p1.proposal_id, terms_sha256: p1.terms_sha256, credential: { ...cred(good), rawId: "cred-1", type: "public-key", clientExtensionResults: {} } } }))).status).toBe(202);
  });
});

// ── The offline verifiers: a receipt (npm run verify-approval, and /try/verify) and a proof bundle (/verify).

const verifyReceiptWeb = new Function(`${VERIFY_CORE}\nreturn verifyReceiptWeb;`)() as (r: unknown) => Promise<{ ok: boolean; checks: { check: string; ok: boolean; detail: string }[] }>;

function receipt(challenge: (sha: string) => string, extra: Partial<TryReceipt> = {}): TryReceipt {
  const p = softPasskey();
  const t = { schema: "kit11.approval-terms/v1", kind: "invoice_payment", proposal_id: "P-0009", amount: "240.00", currency: "EUR" };
  const sha = createHash("sha256").update(canonicalTerms(t)).digest("hex");
  const a = p.assert("0x00", { challenge: challenge(sha), origin: ORIGIN, rpId: RP });
  return {
    receipt: "purser.try-sign-receipt/v1", note: "test", terms: t, terms_sha256: sha, algorithm: "ES256", public_key: { kty: "EC", crv: "P-256", ...xy(p) },
    credential_id: "c", rp_id: RP, origin: ORIGIN, assertion: { authenticatorData: b64(a.authenticatorData), clientDataJSON: b64(a.clientDataJSON), signature: b64(a.signature) }, ...extra,
  };
}
const challengeOk = async (r: TryReceipt) => {
  const node = verifyReceipt(r), web = await verifyReceiptWeb(r);
  expect(web).toEqual(node);
  return { ok: node.ok, detail: node.checks.find((c) => c.check === "challenge")!.detail };
};

describe("the offline verifiers", () => {
  it("a receipt: v1 passes; the raw hash passes only without a scheme and not verified after the switch; a v1 receipt over the raw hash fails", async () => {
    expect(await challengeOk(receipt(challengeFor, { challenge_scheme: "v1" }))).toMatchObject({ ok: true, detail: expect.stringContaining("scheme v1") });
    expect(await challengeOk(receipt(rawChallengeFor, { verified_by_server_at: BEFORE }))).toMatchObject({ ok: true, detail: "the passkey signed a challenge equal to the terms hash" });
    expect(await challengeOk(receipt(rawChallengeFor, { verified_by_server_at: AFTER }))).toMatchObject({ ok: false, detail: expect.stringContaining("after the switch") });
    expect(await challengeOk(receipt(rawChallengeFor, { challenge_scheme: "v1" }))).toMatchObject({ ok: false, detail: expect.stringContaining("says scheme v1") });
    expect(await challengeOk(receipt((sha) => signInChallengeFor(Buffer.from(sha, "hex").toString("base64url")), { challenge_scheme: "v1" }))).toMatchObject({ ok: false });
    expect(await challengeOk(receipt(challengeFor, { challenge_scheme: "v2" as never }))).toMatchObject({ ok: false, detail: expect.stringContaining("not one this check knows") });
    // The committed approval (P-0002, 7 Nov, a real phone, v0) still verifies: npm run verify-approval.
    const p0002 = JSON.parse(readFileSync("docs/runs/2026-11-07-awx-1/receipt-P-0002.json", "utf8")) as TryReceipt;
    expect(verifyReceipt(p0002).ok).toBe(true);
    expect((await verifyReceiptWeb(p0002)).ok).toBe(true);
  });

  it("a proof bundle: the committed v0 samples still verify; the same signature in a bundle made after the switch, or one saying v1, does not", async () => {
    const paid = JSON.parse(readFileSync("docs/proof/try-paid.json", "utf8")) as Record<string, unknown>;
    expect((await verifyProofBundle(paid)).ok).toBe(true);
    const late = await verifyProofBundle({ ...paid, made_at: AFTER });
    expect(late.checks.find((c) => c.check === "challenge")).toMatchObject({ ok: false, detail: expect.stringContaining("made on or after") });
    const says = await verifyProofBundle({ ...paid, challenge_scheme: "v1" });
    expect(says.checks.find((c) => c.check === "challenge")).toMatchObject({ ok: false, detail: expect.stringContaining("says scheme v1") });
  });
});

describe("the second person's tag (24 Dec 2026)", () => {
  it("is its own: what a second person signs to start a waiting change is no approval, no sign-in and no access review", async () => {
    const text = "a".repeat(64);
    const all = await Promise.all([domain.secondPersonChallengeOf(text), domain.accessReviewChallengeOf(text), domain.signInChallengeOf(text), domain.approvalChallengeOf(text)]);
    expect(new Set(all).size).toBe(all.length);
    // The console's page signs the same words (cloud/src/consoleWait.ts).
    expect(WAIT_JS).toContain(`enc.encode('${domain.SECOND_PERSON_TAG}')`);
  });
});

describe("the tag of a CFO who says no (26 Dec 2026)", () => {
  it("is its own: what stops a removal is no sign-in, no approval and no second person, and the page signs exactly that", async () => {
    const text = "a".repeat(64);
    const all = await Promise.all([domain.cfoStopChallengeOf(text), domain.secondPersonChallengeOf(text), domain.accessReviewChallengeOf(text), domain.signInChallengeOf(text), domain.approvalChallengeOf(text)]);
    expect(new Set(all).size).toBe(all.length);
    expect(cfoStopPage("n", { rpId: "app.example", nl: false })).toContain(`encode('${domain.CFO_STOP_TAG}')`);
  });
});
