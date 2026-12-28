// The approval notary service itself (notary/src), offline: its canonical hash against Purser's, its signatures against
// Purser's own verifier (src/notary/cosignature.ts), its key files, its store across a restart, its HTTP face, and each
// refusal of its decision (the window, the post-quantum passkey leg, the quorum, the replay store). No network: the
// HTTP handler is called in-process, keys and store live in temporary folders.
import { createPublicKey } from "node:crypto";
import { appendFileSync, chmodSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { termsHash, type Terms } from "../src/lib/terms.js";
import { verifyCosignature, verifyReceipt } from "../src/notary/cosignature.js";
import { canonical, parseCanonical, sha256Hex } from "../notary/src/canonical.js";
import { cosign, policyReceipt } from "../notary/src/cosign.js";
import { handler, networkOf } from "../notary/src/http.js";
import { checkPrivate, ED25519_FILE, loadOrCreateKeys, ML_DSA_FILE, type NotaryKeys } from "../notary/src/keys.js";
import { enrolOnConsole, notarize, type NotaryDeps } from "../notary/src/notarize.js";
import { NotaryStore } from "../notary/src/store.js";
import { FakeAuthenticator } from "../src/redteam/authenticator.js";
import { approveChallenge } from "../notary/src/webauthn.js";
import { PqAuthenticator } from "./support/pqAuthenticator.js";
import { pinOf } from "./support/notaryWorld.js";

const RP = "notary-unit.invalid";
const ORIGIN = `https://${RP}`;
const tmp = () => mkdtempSync(join(tmpdir(), "purser-notary-unit-"));
/** The SPKI of a software ES256 passkey, from its public JWK (what the phone's getPublicKey() gives). */
const spkiOf = (a: FakeAuthenticator) => createPublicKey({ key: a.publicJwk, format: "jwk" }).export({ type: "spki", format: "der" }).toString("base64url");
const PQ_SPKI_HEAD = "308207b2300b0609608648016503040312038207a100";

function notary(o: { now?: () => Date; dir?: string } = {}) {
  const dir = o.dir ?? tmp();
  const { keys } = loadOrCreateKeys(dir);
  const deps: NotaryDeps = { keys, store: new NotaryStore(dir), now: o.now ?? (() => new Date()), enrolDelayMs: 24 * 3_600_000 };
  return { dir, keys, deps };
}

/** A hand-made enrolment: the CFO's passkeys, a policy, and a quorum in which `keys` is N1 (and two others). */
function enrolment(keys: NotaryKeys, passkeys: { credential_id: string; alg: string; spki: string; bound_to?: string }[], o: { version?: string; tiers?: [string, string]; expires?: string; hybrid?: boolean } = {}) {
  const others = [loadOrCreateKeys(tmp()).keys, loadOrCreateKeys(tmp()).keys];
  const [b, c] = o.tiers ?? ["100.00", "1000.00"];
  const payees = ["bene-1"];
  const doc = {
    schema: "kit11.approval-terms/v1", kind: "notary_enrolment", proposal_id: "P-0009", expires_at: o.expires ?? new Date(Date.now() + 3_600_000).toISOString(),
    company: "acme", version: o.version ?? "1",
    passkeys: passkeys.map((p) => ({ ...p, rp_id: RP, origin: ORIGIN, person: "cfo" })),
    policy: { currency: "EUR", max_amount: "5000.00", min_people: "1", payees, payees_sha256: sha256Hex(canonical(payees)), max_window_hours: "24", ...(o.hybrid ? { hybrid: "required" } : {}) },
    quorum: {
      notaries: [{ name: "N1", ...pinOf(keys), online: "yes" }, { name: "N2", ...pinOf(others[0]!), online: "yes" }, { name: "N3", ...pinOf(others[1]!), online: "no" }],
      tiers: [{ above: b, k: "1", from: ["N1", "N2"] }, { above: c, k: "2", from: ["N1", "N2", "N3"] }],
    },
  };
  const text = canonical(doc);
  return { text, sha: sha256Hex(text) };
}

/** Invoice payment terms as Purser files them (only what the notary reads, plus the fields every terms carry). */
function payment(o: { amount?: string; rid?: string; expires?: string; kind?: string } = {}) {
  const t = {
    schema: "kit11.approval-terms/v1", kind: o.kind ?? "invoice_payment", proposal_id: "P-0001", expires_at: o.expires ?? new Date(Date.now() + 1_200_000).toISOString(),
    amount: o.amount ?? "240.00", currency: "EUR", beneficiary_id: "bene-1", transfer_request_id: o.rid ?? "0f2c3a8e-5b1d-5c3e-9a7f-1d2e3f4a5b6c", vendor: "Stockline Data GmbH",
  };
  const text = canonical(t);
  return { t, text, sha: sha256Hex(text) };
}

const sign = (a: FakeAuthenticator | PqAuthenticator, sha: string) => a.sign({ challenge: approveChallenge(sha), origin: ORIGIN, rpId: RP, counter: 1 });
const ask = (d: NotaryDeps, p: ReturnType<typeof payment>, assertions: unknown[], o: { company?: string; rid?: string; hybrid?: boolean } = {}) =>
  notarize(d, { v: "purser.notarize/v2", company: o.company ?? "acme", terms: p.text, terms_sha256: p.sha, request_id: o.rid ?? p.t.transfer_request_id, assertions, hybrid_required: o.hybrid ?? false });

describe("the notary's canonical form and signatures, against Purser's own code", () => {
  it("hashes terms exactly as Purser does, and refuses JSON that is not canonical or carries a number", () => {
    const p = payment();
    expect(p.sha).toBe(termsHash(p.t as unknown as Terms));
    expect(() => parseCanonical(JSON.stringify(p.t, null, 1), "terms")).toThrow("not in canonical form");
    expect(() => parseCanonical('{"a":"1","a":"2"}', "terms")).toThrow("not in canonical form");
    expect(() => canonical({ amount: 240 })).toThrow("no JSON numbers");
  });

  it("a co-signature and a receipt it makes verify with Purser's verifier; neither passes for the other, nor for other terms", () => {
    const { keys } = loadOrCreateKeys(tmp());
    const pin = pinOf(keys);
    const p = payment();
    const policy = "a".repeat(64);
    const c = cosign(keys, p.sha, policy, p.t.transfer_request_id, new Date().toISOString());
    expect(verifyCosignature(c, pin, { terms_sha256: p.sha, request_id: p.t.transfer_request_id, policy_sha256: policy })).toEqual({ ok: true });
    expect(verifyCosignature(c, pin, { terms_sha256: p.sha, request_id: p.t.transfer_request_id, policy_sha256: "b".repeat(64) })).toMatchObject({ ok: false, reason: expect.stringContaining("another notary policy") as unknown as string });
    const r = policyReceipt(keys, "acme", policy, new Date().toISOString());
    expect(verifyReceipt(r, pin, { company: "acme", policy_sha256: policy })).toEqual({ ok: true });
    expect(verifyReceipt(r, pin, { company: "other", policy_sha256: policy }).ok).toBe(false);
    // Context separation: a receipt's signatures over its own bytes never verify as a co-signature's.
    expect(verifyCosignature({ ...c, ed25519: r.ed25519, ml_dsa_65: r.ml_dsa_65 }, pin, { terms_sha256: p.sha, request_id: p.t.transfer_request_id, policy_sha256: policy }).ok).toBe(false);
  });
});

describe("the notary's key pair", () => {
  it("is made once, in files only its owner can read, and never overwritten", () => {
    const dir = tmp();
    const a = loadOrCreateKeys(dir);
    expect(a.created).toBe(true);
    for (const f of [ED25519_FILE, ML_DSA_FILE]) expect(statSync(join(dir, f)).mode & 0o777).toBe(0o600);
    const before = readFileSync(join(dir, ED25519_FILE), "utf8");
    const b = loadOrCreateKeys(dir);
    expect(b.created).toBe(false);
    expect(b.keys.keyId).toBe(a.keys.keyId);
    expect(readFileSync(join(dir, ED25519_FILE), "utf8")).toBe(before);
  });

  it("refuses a key file others can read (POSIX), and half a key pair; on Windows the NTFS ACL is the install script's", () => {
    const dir = tmp();
    loadOrCreateKeys(dir);
    chmodSync(join(dir, ML_DSA_FILE), 0o644);
    expect(() => loadOrCreateKeys(dir)).toThrow("readable or writable by others");
    expect(() => checkPrivate(join(dir, ML_DSA_FILE), "win32")).not.toThrow();
    rmSync(join(dir, ML_DSA_FILE));
    expect(() => loadOrCreateKeys(dir)).toThrow("half a key pair");
  });
});

describe("the notary's decision", () => {
  it("refuses a signature whose client data says anything but crossOrigin false (24 Dec 2026)", () => {
    const n = notary();
    const cfo = new FakeAuthenticator();
    const e = enrolment(n.keys, [{ credential_id: cfo.credentialId, alg: "ES256", spki: spkiOf(cfo) }]);
    expect(enrolOnConsole(n.deps, { terms: e.text, assertions: [sign(cfo, e.sha)] }, { replace: false })).toMatchObject({ ok: true });
    const p = payment();
    for (const crossOrigin of [true, "true", 1, null]) {
      const framed = cfo.sign({ challenge: approveChallenge(p.sha), origin: ORIGIN, rpId: RP, counter: 1, clientData: (honest) => Buffer.from(JSON.stringify({ ...(JSON.parse(honest) as object), crossOrigin })) });
      expect(ask(n.deps, p, [framed]).ok, JSON.stringify(crossOrigin)).toBe(false);
    }
    expect(ask(n.deps, p, [sign(cfo, p.sha)])).toMatchObject({ ok: true });
  });

  it("co-signs a payment the CFO signed, within the window, policy and tier; the same ask again returns the same co-signature", () => {
    const n = notary();
    const cfo = new FakeAuthenticator();
    const e = enrolment(n.keys, [{ credential_id: cfo.credentialId, alg: "ES256", spki: spkiOf(cfo) }]);
    expect(enrolOnConsole(n.deps, { terms: e.text, assertions: [sign(cfo, e.sha)] }, { replace: false })).toMatchObject({ ok: true });
    const p = payment();
    const first = ask(n.deps, p, [sign(cfo, p.sha)]);
    expect(first).toMatchObject({ ok: true, again: false });
    const again = ask(n.deps, p, [sign(cfo, p.sha)]);
    expect(again).toMatchObject({ ok: true, again: true });
    if (first.ok && again.ok) expect(again.cosignature).toEqual(first.cosignature);
  });

  it("refuses: not enrolled, expired terms, a window longer than the policy, a kind it does not co-sign, below every tier, another request id", () => {
    const n = notary();
    const cfo = new FakeAuthenticator();
    const e = enrolment(n.keys, [{ credential_id: cfo.credentialId, alg: "ES256", spki: spkiOf(cfo) }]);
    enrolOnConsole(n.deps, { terms: e.text, assertions: [sign(cfo, e.sha)] }, { replace: false });
    const code = (p: ReturnType<typeof payment>, o: { company?: string; rid?: string } = {}) => { const r = ask(n.deps, p, [sign(cfo, p.sha)], o); return r.ok ? "ok" : r.code; };
    expect(code(payment(), { company: "nobody" })).toBe("not_enrolled");
    expect(code(payment({ expires: new Date(Date.now() - 1000).toISOString() }))).toBe("outside_window");
    expect(code(payment({ expires: new Date(Date.now() + 48 * 3_600_000).toISOString() }))).toBe("outside_window");
    expect(code(payment({ kind: "payment_batch" }))).toBe("not_a_payment");
    expect(code(payment({ amount: "100.00" }))).toBe("below_tiers");
    expect(code(payment({ amount: "6000.00" }))).toBe("policy_amount");
    expect(code(payment(), { rid: "another-request" })).toBe("request_id_mismatch");
  });

  it("refuses the same terms under a second request id, and a request id already used for other terms (the replay store), also after a restart", () => {
    const n = notary();
    const cfo = new FakeAuthenticator();
    const e = enrolment(n.keys, [{ credential_id: cfo.credentialId, alg: "ES256", spki: spkiOf(cfo) }]);
    enrolOnConsole(n.deps, { terms: e.text, assertions: [sign(cfo, e.sha)] }, { replace: false });
    const p = payment();
    expect(ask(n.deps, p, [sign(cfo, p.sha)]).ok).toBe(true);
    // Other terms (one cent more) under the same request id: a second payout of the bill.
    const q = payment({ amount: "240.01" });
    expect(ask(n.deps, q, [sign(cfo, q.sha)])).toMatchObject({ ok: false, code: "replay" });
    // After a restart the store still knows: a new process, the same folder.
    const again = notary({ dir: n.dir });
    expect(ask(again.deps, q, [sign(cfo, q.sha)])).toMatchObject({ ok: false, code: "replay" });
    expect(ask(again.deps, p, [sign(cfo, p.sha)])).toMatchObject({ ok: true, again: true });
  });

  it("with a post-quantum passkey enrolled, both legs must sign: ES256 alone or ML-DSA alone is refused", () => {
    const n = notary();
    const cfo = new FakeAuthenticator();
    const pq = new PqAuthenticator(-49);
    const pqSpki = Buffer.concat([Buffer.from(PQ_SPKI_HEAD, "hex"), pq.publicKey]).toString("base64url");
    const e = enrolment(n.keys, [{ credential_id: cfo.credentialId, alg: "ES256", spki: spkiOf(cfo) }, { credential_id: pq.credentialId, alg: "ML-DSA-65", spki: pqSpki }]);
    expect(enrolOnConsole(n.deps, { terms: e.text, assertions: [sign(cfo, e.sha), sign(pq, e.sha)] }, { replace: false })).toMatchObject({ ok: true });
    const p = payment();
    expect(ask(n.deps, p, [sign(cfo, p.sha)])).toMatchObject({ ok: false, code: "not_approved", reason: expect.stringContaining("both the ML-DSA leg and the ES256 leg") as unknown as string });
    expect(ask(n.deps, p, [sign(pq, p.sha)])).toMatchObject({ ok: false, code: "not_approved" });
    expect(ask(n.deps, p, [sign(cfo, p.sha), sign(pq, p.sha)])).toMatchObject({ ok: true });
  });

  describe("both legs of each CFO signature (PAP-1 section 7; D1): a post-quantum leg pinned bound to its passkey", () => {
    const world = (o: { hybrid?: boolean } = {}) => {
      const n = notary();
      const cfo = new FakeAuthenticator();
      const leg = new PqAuthenticator(-49);
      const legSpki = Buffer.concat([Buffer.from(PQ_SPKI_HEAD, "hex"), leg.publicKey]).toString("base64url");
      const e = enrolment(n.keys, [{ credential_id: cfo.credentialId, alg: "ES256", spki: spkiOf(cfo) }, { credential_id: leg.credentialId, alg: "ML-DSA-65", spki: legSpki, bound_to: cfo.credentialId }], o);
      expect(enrolOnConsole(n.deps, { terms: e.text, assertions: [sign(cfo, e.sha), sign(leg, e.sha)] }, { replace: false })).toMatchObject({ ok: true });
      return { n, cfo, leg };
    };

    it("refuses the ES256 signature alone when its ML-DSA leg is pinned", () => {
      const { n, cfo } = world();
      const p = payment();
      expect(ask(n.deps, p, [sign(cfo, p.sha)])).toMatchObject({ ok: false, code: "not_approved", reason: expect.stringContaining("both the ML-DSA leg and the ES256 leg must sign") as unknown as string });
    });

    it("refuses an ML-DSA leg over other terms (one cent more)", () => {
      const { n, cfo, leg } = world();
      const p = payment(), other = payment({ amount: "240.01" });
      expect(ask(n.deps, p, [sign(cfo, p.sha), sign(leg, other.sha)])).toMatchObject({ ok: false, code: "not_approved", reason: expect.stringContaining("signed other terms") as unknown as string });
    });

    it("refuses a leg from another key: the pinned leg's credential id, signed by another ML-DSA key", () => {
      const { n, cfo, leg } = world();
      const p = payment();
      const forged = sign(new PqAuthenticator(-49), p.sha) as { id: string; rawId: string };
      forged.id = forged.rawId = leg.credentialId;
      expect(ask(n.deps, p, [sign(cfo, p.sha), forged])).toMatchObject({ ok: false, code: "not_approved", reason: expect.stringContaining("does not verify with the pinned key") as unknown as string });
    });

    it("refuses the leg alone: a leg approves nothing without its passkey", () => {
      const { n, leg } = world();
      const p = payment();
      expect(ask(n.deps, p, [sign(leg, p.sha)])).toMatchObject({ ok: false, code: "not_approved", reason: expect.stringContaining("a leg approves nothing alone") as unknown as string });
    });

    it("co-signs when both legs are valid over the same challenge", () => {
      const { n, cfo, leg } = world({ hybrid: true });
      const p = payment();
      expect(ask(n.deps, p, [sign(cfo, p.sha), sign(leg, p.sha)], { hybrid: true })).toMatchObject({ ok: true, again: false });
    });

    it("once the company requires hybrid, an enrolment that pins ES256 only refuses: by its own policy, or by the request's signal", () => {
      const byPolicy = notary();
      const cfo = new FakeAuthenticator();
      const e = enrolment(byPolicy.keys, [{ credential_id: cfo.credentialId, alg: "ES256", spki: spkiOf(cfo) }], { hybrid: true });
      // A hybrid enrolment that pins no leg cannot even be signed: the CFO's own signature over it is ES256 alone.
      expect(enrolOnConsole(byPolicy.deps, { terms: e.text, assertions: [sign(cfo, e.sha)] }, { replace: false })).toMatchObject({ ok: false, code: "not_approved", reason: expect.stringContaining("requires hybrid") as unknown as string });
      const bySignal = notary();
      const plain = enrolment(bySignal.keys, [{ credential_id: cfo.credentialId, alg: "ES256", spki: spkiOf(cfo) }]);
      expect(enrolOnConsole(bySignal.deps, { terms: plain.text, assertions: [sign(cfo, plain.sha)] }, { replace: false })).toMatchObject({ ok: true });
      const p = payment();
      expect(ask(bySignal.deps, p, [sign(cfo, p.sha)], { hybrid: true })).toMatchObject({ ok: false, code: "not_approved", reason: expect.stringContaining("requires hybrid") as unknown as string });
      expect(ask(bySignal.deps, p, [sign(cfo, p.sha)])).toMatchObject({ ok: true });
    });

    it("the wire is versioned: a v1 request (no v) is refused as malformed, never misread", () => {
      const { n, cfo, leg } = world();
      const p = payment();
      const v1 = { company: "acme", terms: p.text, terms_sha256: p.sha, request_id: p.t.transfer_request_id, assertions: [sign(cfo, p.sha), sign(leg, p.sha)] };
      expect(notarize(n.deps, v1)).toMatchObject({ ok: false, status: 400, code: "bad_request" });
    });

    it("an enrolment whose leg is bound to a key that is not a pinned ES256 passkey, or to another person's, is refused", () => {
      const n = notary();
      const cfo = new FakeAuthenticator();
      const leg = new PqAuthenticator(-49);
      const legSpki = Buffer.concat([Buffer.from(PQ_SPKI_HEAD, "hex"), leg.publicKey]).toString("base64url");
      const e = enrolment(n.keys, [{ credential_id: cfo.credentialId, alg: "ES256", spki: spkiOf(cfo) }, { credential_id: leg.credentialId, alg: "ML-DSA-65", spki: legSpki, bound_to: "bm90LXBpbm5lZA" }]);
      expect(enrolOnConsole(n.deps, { terms: e.text, assertions: [sign(cfo, e.sha), sign(leg, e.sha)] }, { replace: false })).toMatchObject({ ok: false, code: "bad_enrolment" });
    });
  });

  it("a notary not pinned in the company's quorum refuses to co-sign", () => {
    const n = notary();
    const stranger = loadOrCreateKeys(tmp()).keys;
    const cfo = new FakeAuthenticator();
    const e = enrolment(stranger, [{ credential_id: cfo.credentialId, alg: "ES256", spki: spkiOf(cfo) }]);
    enrolOnConsole(n.deps, { terms: e.text, assertions: [sign(cfo, e.sha)] }, { replace: false });
    const p = payment();
    expect(ask(n.deps, p, [sign(cfo, p.sha)])).toMatchObject({ ok: false, code: "not_in_quorum" });
  });
});

describe("the notary's store and HTTP face", () => {
  it("drops a last line a crash cut short, and refuses to start on any other unreadable line", () => {
    const n = notary();
    const cfo = new FakeAuthenticator();
    const e = enrolment(n.keys, [{ credential_id: cfo.credentialId, alg: "ES256", spki: spkiOf(cfo) }]);
    enrolOnConsole(n.deps, { terms: e.text, assertions: [sign(cfo, e.sha)] }, { replace: false });
    appendFileSync(join(n.dir, "notarized.jsonl"), '{"type":"notarized","comp');
    expect(new NotaryStore(n.dir).counts()).toEqual({ companies: 1, notarized: 0 });
    expect(readFileSync(join(n.dir, "notarized.jsonl"), "utf8")).toBe("");
    writeFileSync(join(n.dir, "notarized.jsonl"), "not json\n{}\n");
    expect(() => new NotaryStore(n.dir)).toThrow("a person checks the file");
  });

  it("answers health, refuses the first enrolment over the network, bad JSON and unknown routes, and rate limits", () => {
    // A fixed clock (15 Dec 2026): the limit counts per wall-clock minute, so a run that crossed a minute reset the count
    // and the sixth request was let through (CI, test shard 1/4). Fixed inside one minute, the count is the test's own.
    const n = notary({ now: () => new Date("2026-12-15T12:00:30Z") });
    const logs: Record<string, unknown>[] = [];
    const handle = handler(n.deps, { log: (l) => logs.push(l), limits: { perClientPerMinute: 5, totalPerMinute: 100 } });
    expect(handle("GET", "/healthz", null, "a")).toMatchObject({ status: 200, body: { ok: true, key_id: n.keys.keyId } });
    const cfo = new FakeAuthenticator();
    const e = enrolment(n.keys, [{ credential_id: cfo.credentialId, alg: "ES256", spki: spkiOf(cfo) }]);
    expect(handle("POST", "/v1/enrol", JSON.stringify({ terms: e.text, assertions: [sign(cfo, e.sha)] }), "a")).toMatchObject({ status: 403, body: { code: "first_enrolment_on_console" } });
    expect(handle("POST", "/v1/notarize", "{not json", "a").status).toBe(400);
    expect(handle("POST", "/v1/elsewhere", "{}", "a").status).toBe(404);
    expect(handle("GET", "/healthz", null, "a").status).toBe(200); // the fifth in this minute
    expect(handle("GET", "/healthz", null, "a").status).toBe(429);
    expect(handle("GET", "/healthz", null, "b").status).toBe(200);
    expect(JSON.stringify(logs)).not.toContain(e.text.slice(0, 40));
  });
});

describe("a stranger's requests and a payment that waits for its co-signature", () => {
  const world = () => {
    let now = new Date("2026-12-15T12:00:01Z");
    const n = notary({ now: () => now }), cfo = new FakeAuthenticator(), e = enrolment(n.keys, [{ credential_id: cfo.credentialId, alg: "ES256", spki: spkiOf(cfo) }]);
    enrolOnConsole(n.deps, { terms: e.text, assertions: [sign(cfo, e.sha)] }, { replace: false });
    const handle = handler(n.deps, { log: () => {}, limits: { perClientPerMinute: 30, totalPerMinute: 300 } });
    const p = payment({ expires: "2026-12-15T12:20:00.000Z" });
    const body = JSON.stringify({ v: "purser.notarize/v2", company: "acme", terms: p.text, terms_sha256: p.sha, request_id: p.t.transfer_request_id, assertions: [sign(cfo, p.sha)], hybrid_required: false });
    return { handle, purser: (ip = "192.0.2.10") => handle("POST", "/v1/notarize", body, ip).status, minute: () => { now = new Date(now.getTime() + 60_000); } };
  };
  const flood = (w: ReturnType<typeof world>, ips: number, path = "/v1/keys", method = "GET") => { for (let a = 1; a <= ips; a++) for (let i = 0; i < 40; i++) w.handle(method, path, method === "GET" ? null : "{}", `198.51.100.${a}`); };

  it("one address, or health asked from many, never uses up the total", () => {
    const w = world();
    for (let i = 0; i < 1_000; i++) w.handle("GET", "/v1/keys", null, "203.0.113.66");
    for (let i = 0; i < 1_000; i++) w.handle("GET", "/v1/keys", null, `2001:db8:0:1::${i.toString(16)}`);
    flood(w, 40, "/healthz");
    expect(w.purser()).toBe(200);
  });

  it("strangers from many networks do not keep a known sender waiting; a refused request makes nobody known", () => {
    const w = world();
    expect(w.purser()).toBe(200);
    w.minute();
    flood(w, 12, "/v1/notarize", "POST");
    expect(w.purser("192.0.2.99")).toBe(429); // a sender not seen before shares the strangers' total
    expect(w.purser()).toBe(200);
    w.minute();
    flood(w, 12, "/v1/notarize", "POST");
    expect(w.handle("GET", "/v1/keys", null, "198.51.100.1").status).toBe(429);
    for (let i = 0; i < 40; i++) w.purser();
    expect(w.purser()).toBe(429); // its own limit stands
  });

  it("an IPv6 machine is one client whatever its address", () => {
    // Passed on over a link: two networks of one /48, and two IPv4 addresses, stay apart.
    const link = ["2001:db8:1:2::1", "2001:db8:1:ffff::9", "::ffff:192.0.2.10", "::ffff:198.51.100.7", "192.0.2.10"].map((x) => networkOf(`link:${x}`));
    expect(link).toEqual(["link:2001:db8:1:2::/64", "link:2001:db8:1:ffff::/64", "link:::ffff:192.0.2.10", "link:::ffff:198.51.100.7", "link:192.0.2.10"]);
    expect([networkOf("2001:db8:0:1::5"), networkOf("2001:0DB8:0:0001:ffff:1:2:3"), networkOf("::1"), networkOf("::ffff:192.0.2.1"), networkOf("192.0.2.1"), networkOf("fe80::1%eth0")])
      .toEqual(["2001:db8:0:1::/64", "2001:db8:0:1::/64", "0:0:0:0::/64", "::ffff:192.0.2.1", "192.0.2.1", "fe80:0:0:0::/64"]);
  });
});

describe("Purser's side of D1: the leg signatures it sends beside each passkey's", () => {
  it("legAssertionsFor returns the bound leg's stored signature over these terms, for the passkeys that signed, and nothing else", async () => {
    const { openDb } = await import("../src/db/open.js");
    const { ensurePqLegTables, legAssertionsFor } = await import("../src/passkey/pqLeg.js");
    const db = openDb(":memory:");
    expect(legAssertionsFor(db, "P-1", "a".repeat(64), ["pk-1"])).toEqual([]); // no leg tables: nothing, and none created
    expect(db.prepare("SELECT 1 FROM sqlite_master WHERE name = 'pq_legs'").get()).toBeUndefined();
    ensurePqLegTables(db);
    const row = (id: string, partner: string, proposal: string, sha: string) => db.prepare("INSERT INTO pq_leg_assertions (assertion_sha256, proposal_id, credential_id, partner_credential_id, terms_sha256, assertion_json, counter, uv, verified_at) VALUES (?, ?, ?, ?, ?, ?, 0, 'prf', ?)")
      .run(`${id}-${proposal}-${sha.slice(0, 4)}`, proposal, id, partner, sha, JSON.stringify({ id }), new Date().toISOString());
    row("leg-1", "pk-1", "P-1", "a".repeat(64));
    row("leg-2", "pk-2", "P-1", "a".repeat(64));
    row("leg-1", "pk-1", "P-1", "b".repeat(64));
    row("leg-1", "pk-1", "P-2", "a".repeat(64));
    expect(legAssertionsFor(db, "P-1", "a".repeat(64), ["pk-1"])).toEqual([{ id: "leg-1" }]);
    expect(legAssertionsFor(db, "P-1", "a".repeat(64), ["pk-1", "pk-2"])).toEqual([{ id: "leg-1" }, { id: "leg-2" }]);
    expect(legAssertionsFor(db, "P-1", "c".repeat(64), ["pk-1"])).toEqual([]);
    db.close();
  });
});
