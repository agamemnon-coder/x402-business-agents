// The Purser PQ Authenticator without a browser (pq-authenticator/src/core): the bytes it makes (authenticatorData,
// attestation "none", the COSE AKP key) read back by Purser's own verifiers; what it agrees to sign (only a challenge
// that the shown claim hashes to); its key store (PRF or PIN, wrong ones refused, 8 wrong PINs erase the PIN); the
// whole authenticator with an in-memory store; and the seam to the native PQ key host (a fake host speaking
// purser.pq-key-host/v1, every malformed answer refused). Breaks if any of these signs, unlocks or accepts what it must not.
import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { ml_dsa65, ml_dsa87 } from "@noble/post-quantum/ml-dsa.js";
import type { AuthenticationResponseJSON } from "@simplewebauthn/server";
import { decodeAttestationObject, isoBase64URL, isoCBOR, parseAuthenticatorData } from "@simplewebauthn/server/helpers";
import { canonicalize } from "../src/approve/client.js";
import { MAX_MANDATE_PAYEES } from "../src/policy/taskMandateCore.js";
import { grantChange } from "../src/policy/taskMandates.js";
import { TERMS_SCHEMA, termsHash, type Terms } from "../src/lib/terms.js";
import { spkiSha256OfCose, type EnrolmentWindow, type PasskeyRow } from "../src/passkey/ledger.js";
import { pqBindHash as serverBindHash, pqRevokeHash as serverRevokeHash, PQ_AUTHENTICATOR_AAGUID, PQ_KEY_HOST_AAGUID } from "../src/passkey/pqLeg.js";
import { uvMethodOf } from "../src/passkey/pqLegGuard.js";
import { verifyStoredSignature } from "../src/passkey/storedSignature.js";
import { challengeFor, verifyEnrolmentResponse } from "../src/passkey/webauthn.js";
import { Authenticator, type Pending, type Store } from "../pq-authenticator/src/core/authenticator.js";
import { b64u, unb64u } from "../pq-authenticator/src/core/bytes.js";
import { HostRequest, hostAvailable, hostCreate, KEY_HOST_AAGUID, KEY_HOST_PROTOCOL, type HostTransport } from "../pq-authenticator/src/core/keyHost.js";
import { ALLOWED_ORIGINS, canonical, DEV_BUILD, explain, originAllowed, pqBindHash, pqRevokeHash, rpIdFor, taggedChallenge, termsSha256 } from "../pq-authenticator/src/core/purser.js";
import { createVault, kekFromPin, kekFromPrf, MAX_PIN_FAILURES, openSeed, sealSeed, SCRYPT, unlockWithPin, unwrapVk, type Vault } from "../pq-authenticator/src/core/vault.js";
import { AAGUID, chooseAlg, FLAG, getAssertion, makeCredential } from "../pq-authenticator/src/core/webauthn.js";

const ORIGIN = "https://kit11.max-31b.workers.dev";
const RP = "kit11.max-31b.workers.dev";
const rand = (n: number) => crypto.getRandomValues(new Uint8Array(n));
const terms: Terms = { schema: TERMS_SCHEMA, kind: "invoice_payment", proposal_id: "P-0007", expires_at: "2026-12-04T11:00:00Z", beneficiary_name: "Bergtex Textil GmbH", amount: "1850.00", currency: "EUR", invoice_no: "BTX-2026-21", iban_last4: "3000" };
const row = (id: string, cose: Uint8Array): PasskeyRow => ({ credential_id: id, public_key: b64u(cose), counter: 0, transports: null, rp_id: RP, origin: ORIGIN, label: "max", aaguid: null, registration_json: "{}", enrolled_at: "2026-12-04T09:00:00Z", status: "ACTIVE" });
const window = (challenge: string): EnrolmentWindow => ({ window_id: "W", challenge, user_id: "u", code_sha256: "", rp_id: RP, origin: ORIGIN, opened_at: "2026-12-04T09:00:00Z", expires_at: "2099-01-01T00:00:00Z", status: "OPEN" });
const coseOf = (attestationObject: Uint8Array<ArrayBuffer>) => parseAuthenticatorData(decodeAttestationObject(attestationObject).get("authData")).credentialPublicKey!;

describe("the bytes: what Purser's own verifiers read back", () => {
  it.each([[-49, ml_dsa65, 1952], [-50, ml_dsa87, 2592]] as const)("alg %i: authenticatorData, attestation none, COSE AKP key; the server enrols it", async (alg, lib, size) => {
    const challenge = rand(32);
    const m = await makeCredential({ alg, seed: rand(32), credentialId: rand(19), rpId: RP, origin: ORIGIN, challenge, uv: "prf" });
    const att = decodeAttestationObject(m.attestationObject as Uint8Array<ArrayBuffer>);
    expect(att.get("fmt")).toBe("none");
    expect(att.get("attStmt").size).toBe(0);
    const a = parseAuthenticatorData(att.get("authData"));
    expect(Buffer.from(a.rpIdHash).equals(createHash("sha256").update(RP).digest())).toBe(true);
    expect(a.flags.flagsInt).toBe(FLAG.UP | FLAG.UV | FLAG.AT | FLAG.ED);
    expect([a.flags.be, a.flags.bs, a.counter]).toEqual([false, false, 0]);
    expect(Buffer.from(a.aaguid!).toString("hex")).toBe(AAGUID.replace(/-/g, ""));
    const cose = isoCBOR.decodeFirst<Map<number, unknown>>(a.credentialPublicKey!);
    expect([...cose.keys()]).toEqual([1, 3, -1]);
    expect([cose.get(1), cose.get(3), (cose.get(-1) as Uint8Array).length]).toEqual([7, alg, size]);
    expect(a.extensionsData).toEqual({ "purser-uv": "prf" });
    expect(JSON.parse(new TextDecoder().decode(m.clientDataJSON))).toEqual({ type: "webauthn.create", challenge: b64u(challenge), origin: ORIGIN, crossOrigin: false });
    const v = await verifyEnrolmentResponse({ id: b64u(m.credentialId), rawId: b64u(m.credentialId), type: "public-key", clientExtensionResults: {}, response: { clientDataJSON: b64u(m.clientDataJSON), attestationObject: b64u(m.attestationObject) } }, window(b64u(challenge)));
    expect(v).toMatchObject({ ok: true, aaguid: PQ_AUTHENTICATOR_AAGUID, backupEligible: false });
    expect(spkiSha256OfCose(b64u(coseOf(m.attestationObject as Uint8Array<ArrayBuffer>)))).toBe(createHash("sha256").update(m.spki).digest("hex"));
    expect(lib.lengths.publicKey).toBe(size);
  });

  it("an assertion is pure ML-DSA (empty context) over authenticatorData ‖ SHA-256(clientDataJSON); Purser verifies it, and nothing else", async () => {
    for (const alg of [-49, -50] as const) {
      const seed = rand(32);
      const m = await makeCredential({ alg, seed, credentialId: rand(19), rpId: RP, origin: ORIGIN, challenge: rand(32), uv: "prf" });
      const hash = termsHash(terms);
      const s = await getAssertion({ alg, seed, rpId: RP, origin: ORIGIN, challenge: await taggedChallenge(hash), signCount: 3, uv: "pin" });
      const lib = alg === -49 ? ml_dsa65 : ml_dsa87;
      const msg = Buffer.concat([s.authenticatorData, createHash("sha256").update(s.clientDataJSON).digest()]);
      expect(lib.verify(s.signature, msg, m.publicKey)).toBe(true);
      expect(lib.verify(s.signature, msg, m.publicKey, { context: new Uint8Array([1]) })).toBe(false);
      const resp: AuthenticationResponseJSON = { id: "x", rawId: "x", type: "public-key", clientExtensionResults: {}, response: { clientDataJSON: b64u(s.clientDataJSON), authenticatorData: b64u(s.authenticatorData), signature: b64u(s.signature) } };
      const pk = row("x", coseOf(m.attestationObject as Uint8Array<ArrayBuffer>));
      expect(verifyStoredSignature(resp, hash, pk)).toEqual({ ok: true });
      expect(uvMethodOf(resp.response.authenticatorData)).toBe("pin");
      expect(verifyStoredSignature(resp, termsHash({ ...terms, amount: "1850.01" }), pk)).toMatchObject({ ok: false });
      const flipped = Buffer.from(s.signature);
      flipped[7] = flipped[7]! ^ 1;
      expect(verifyStoredSignature({ ...resp, response: { ...resp.response, signature: b64u(flipped) } }, hash, pk)).toMatchObject({ ok: false });
    }
  });

  it("makes ML-DSA-87 when the relying party offers it, else ML-DSA-65, else nothing (the request falls through)", () => {
    const p = (...algs: number[]) => algs.map((alg) => ({ type: "public-key", alg }));
    expect([chooseAlg(p(-49, -50, -7)), chooseAlg(p(-7, -49)), chooseAlg(p(-7, -257)), chooseAlg(p(-48)), chooseAlg("x")]).toEqual([-50, -49, null, null, null]);
  });
});

describe("what it agrees to sign: only a challenge the shown claim hashes to", () => {
  const own = { id: "pq1-own-credential", spkiSha256: "ab".repeat(32) };

  it("hashes the terms exactly as Purser does (RFC 8785 without numbers) and as the server's tags", async () => {
    expect(canonical(terms)).toBe(canonicalize(terms));
    expect(await termsSha256(terms)).toBe(termsHash(terms));
    expect(b64u(await taggedChallenge(termsHash(terms)))).toBe(challengeFor(termsHash(terms)));
    expect(await pqBindHash("hw-0001-credential", own.id, own.spkiSha256)).toBe(serverBindHash("hw-0001-credential", own.id, own.spkiSha256));
    expect(await pqRevokeHash(own.id)).toBe(serverRevokeHash(own.id));
    expect([AAGUID, KEY_HOST_AAGUID]).toEqual([PQ_AUTHENTICATOR_AAGUID, PQ_KEY_HOST_AAGUID]);
    expect(() => canonical({ amount: 1850 })).toThrow(/number/);
  });

  it("shows the payee and the amount of terms that hash to the challenge; one cent off is refused", async () => {
    const ch = await taggedChallenge(termsHash(terms));
    const ex = await explain(ch, { terms }, own);
    expect(ex).toMatchObject({ kind: "approve", sha256: termsHash(terms), headline: { payee: "Bergtex Textil GmbH", amount: "1850.00 EUR" } });
    expect(await explain(ch, { terms: { ...terms, amount: "1850.01" } }, own)).toEqual({ refused: "the challenge the page asked to sign is not the one of the terms shown here: nothing is signed" });
    expect(await explain(ch, { terms: { ...terms, amount: 1850 } }, own)).toMatchObject({ refused: expect.stringMatching(/number/) });
    expect(await explain(ch, {}, own)).toMatchObject({ refused: expect.stringMatching(/explained nothing/) });
    expect(await explain(ch, null, own)).toMatchObject({ refused: expect.any(String) });
  });

  /** Every value inside the terms, by its path, walked here on its own (not with the extension's code). */
  const leaves = (v: unknown, path: string): [string, unknown][] => {
    const kids = Array.isArray(v) ? v.map((x, i) => [`${path}[${i}]`, x] as const) : v !== null && typeof v === "object" ? Object.entries(v).map(([k, x]) => [`${path}.${k}`, x] as const) : [];
    return kids.length ? kids.flatMap(([p, x]) => leaves(x, p)) : [[path, v]];
  };
  const explained = async (t: Record<string, unknown>) => explain(await taggedChallenge(termsHash(t as Terms)), { terms: t }, own);
  const NAMED: Record<string, string> = { kind: "What", beneficiary_name: "Payee", amount: "Amount", currency: "Amount", invoice_no: "Invoice", iban_last4: "Account ends", bic: "BIC", proposal_id: "Proposal", expires_at: "Expires" };
  const base = { schema: TERMS_SCHEMA, proposal_id: "P-0009", expires_at: "2026-12-24T11:00:00Z" };

  it("shows every signed member, not only the ones it knows: an extra field, a nested one, a null, an empty text", async () => {
    const cases: Record<string, unknown>[] = [
      terms,
      { ...terms, vendor: "Another Name GmbH", beneficiary_id: "ben-0002", two_people: true, conversion: null, purpose: "", steps: [], payee_note: "  two  spaces" },
      { ...base, kind: "policy_change", changes: [{ key: "ap.alone_eur", from: "500.00", to: "250000.00" }], reason: "raise" },
      { ...base, kind: "payment_batch", totals: { EUR: "200.00" }, lines: [{ proposal_id: "P-1", terms: { payee: "A" } }, { proposal_id: "P-2", terms: { payee: "B" } }] },
      { ...base, kind: "bank_file_payment", amount: "10.00", currency: "EUR", creditor: { name: "Bergtex Textil GmbH", iban_last4: "3000" } },
      { ...base, kind: "invoice_payment", "Payee": "Someone Else", "odd.key": "x", total: "1.00", amount: "2.00" },
    ];
    for (const t of cases) {
      const ex = await explained(t);
      if ("refused" in ex || ex.kind !== "approve") throw new Error(JSON.stringify(ex));
      const missing = leaves(t, "terms").filter(([path, v]) => {
        const label = NAMED[path.replace(/^terms\./, "")];
        const quoted = path === "terms.odd.key" ? 'terms["odd.key"]' : path;
        return !ex.rows.some(([l, x]) => (l === quoted && x === JSON.stringify(v)) || (label !== undefined && l === label && typeof v === "string" && (x === v || x.split(" ").includes(v))));
      });
      expect(missing, String(t.kind)).toEqual([]);
      expect(new Set(ex.rows.map(([l]) => l)).size, "no two rows share a name").toBe(ex.rows.length);
    }
  });

  it("asks \"Approve this payment?\" for payments only; a policy change shows its new value and no payee or amount line", async () => {
    const paying = await explained(terms);
    expect(paying).toMatchObject({ title: "Approve this payment?", headline: { payee: "Bergtex Textil GmbH", amount: "1850.00 EUR" } });
    const change = await explained({ ...base, kind: "policy_change", changes: [{ key: "ap.alone_eur", from: "500.00", to: "250000.00" }] });
    expect(change).toMatchObject({ title: "Approve this request?", headline: null });
    expect(change).toMatchObject({ rows: expect.arrayContaining([["What", "policy_change"], ["terms.changes[0].key", '"ap.alone_eur"'], ["terms.changes[0].to", '"250000.00"']]) });
    // A kind it does not know, or none, is never called a payment; a payee inside the terms is not said to be missing.
    expect(await explained({ ...base, kind: "mandate_replace" })).toMatchObject({ title: expect.not.stringContaining("Approve this payment") });
    expect(await explained({ ...base, kind: "bank_file_payment", creditor: { name: "X" } })).toMatchObject({ title: "Approve this payment?", headline: { payee: "(the payee is in the list below)", amount: "(the amount is in the list below)" } });
  });

  // The review of 24 Dec: 400 characters for every value refused honest requests of a company that needs this key.
  it("shows the longest task mandate and the longest reason Purser itself writes, in full", async () => {
    const payees = Array.from({ length: MAX_MANDATE_PAYEES }, (_, i) => `"${String(i).padStart(3, "0")}" ${"\\".repeat(114)}`);
    expect(payees[0]).toHaveLength(120);
    const { key, to } = grantChange("nov", { agent: "treasury", purpose: "pay November supplier invoices", kinds: ["invoice_payment"], invoice_month: "2026-11", currency: "EUR", total: "5000.00", payees, from: "2026-11-01", until: "2026-11-30", status: "active" });
    const reason = "r".repeat(500);
    const ex = await explained({ ...base, kind: "policy_change", changes: [{ key, from: "", to }], reason });
    expect(ex).toMatchObject({ kind: "approve", rows: expect.arrayContaining([["terms.changes[0].to", JSON.stringify(to)], ["terms.reason", JSON.stringify(reason)]]) });
  });

  it("refuses by name what it cannot show in full: too long a value, a control or invisible character, also in a name", async () => {
    expect(await explained({ ...terms, note: "n".repeat(20_000) })).toMatchObject({ kind: "approve" });
    expect(await explained({ ...terms, note: "n".repeat(20_001) })).toEqual({ refused: "this window cannot show terms.note in full (longer than 20000 characters): nothing is signed" });
    // A fact it names stays short: a payee too long for its line is refused, never replaced by another member under that name.
    for (const k of ["beneficiary_name", "vendor", "amount", "currency", "invoice_no"]) expect(await explained({ ...terms, [k]: "n".repeat(401) }), k).toEqual({ refused: `this window cannot show terms.${k} in full (longer than 400 characters): nothing is signed` });
    expect(await explained({ ...terms, ["n".repeat(401)]: "x" })).toMatchObject({ refused: expect.stringMatching(/the name of a member of terms .*longer than 400/) });
    // Also what draws nothing though it counts as a letter, a mark or a symbol: Hangul fillers, a joiner, variation selectors, blank braille.
    for (const bad of ["a\nb", "a\u202eb", "a\u200bb", "a\u2028b", "a\u3164b", "a\u115fb", "a\u1160b", "a\uffa0b", "a\u034fb", "a\ufe0fb", "a\u{e0100}b", "a\u2800b"]) {
      expect(await explained({ ...terms, lines: [{ note: bad }] })).toEqual({ refused: "this window cannot show terms.lines[0].note in full (a control or invisible character): nothing is signed" });
      expect(await explained({ ...terms, vendor: bad })).toMatchObject({ refused: expect.stringContaining("terms.vendor") });
      expect(await explained({ ...terms, [bad]: "x" })).toMatchObject({ refused: expect.stringMatching(/the name of a member of terms .*control or invisible/) });
    }
  });

  it("binds only itself, vouches only for another key, removes only itself", async () => {
    const claim = { partner_credential_id: "hw-0001-credential", pq_credential_id: own.id, pq_spki_sha256: own.spkiSha256 };
    const ch = await taggedChallenge(await pqBindHash(claim.partner_credential_id, own.id, own.spkiSha256));
    expect(await explain(ch, { bind: claim }, own)).toMatchObject({ kind: "bind" });
    expect(await explain(ch, { bind: claim }, { ...own, id: "pq1-another-key-01" })).toMatchObject({ refused: expect.stringMatching(/different key/) });
    expect(await explain(ch, { vouch: claim }, own)).toMatchObject({ refused: "a key does not vouch for itself" });
    expect(await explain(ch, { vouch: claim }, { ...own, id: "pq1-voucher-key-01" })).toMatchObject({ kind: "vouch" });
    const rv = await taggedChallenge(await pqRevokeHash(own.id));
    expect(await explain(rv, { revoke: { pq_credential_id: own.id } }, own)).toMatchObject({ kind: "revoke" });
    expect(await explain(ch, { revoke: { pq_credential_id: own.id } }, own)).toMatchObject({ refused: expect.any(String) });
  });

  it("works for Purser's own origins only, with the origin's own host as RP ID; localhost only in a dev build", () => {
    expect(ALLOWED_ORIGINS).toEqual(["https://purser-try.max-31b.workers.dev", "https://kit11.max-31b.workers.dev"]);
    expect(DEV_BUILD).toBe(false); // unbuilt (as here) is not a dev build
    expect(["https://purser-try.max-31b.workers.dev", "https://kit11.max-31b.workers.dev"].every(originAllowed)).toBe(true);
    expect(["http://localhost", "http://localhost:9123", "https://evil.example", "http://127.0.0.1:9123", "https://kit11.max-31b.workers.dev.evil.example", "http://localhost.evil.example", "https://localhost", null].some(originAllowed)).toBe(false);
    expect(rpIdFor(ORIGIN, undefined)).toBe(RP);
    expect(rpIdFor(ORIGIN, "workers.dev")).toBeInstanceOf(Error);
  });
});

// Each PIN unlock key is the production scrypt (N = 2^17, r = 8, p = 1, 128 MiB) in pure JavaScript (@noble/hashes, as
// the extension runs it): about 2 s on a developer machine, up to about 6 s on a busy CI runner. Each test's time is
// that cost times the derivations it makes, not the 5 s default (the CI test shards timed out here on 4 Dec).
const SCRYPT_BUDGET_MS = 15_000;
describe("the key store: PRF or PIN, nothing unwrapped at rest", () => {
  it("a wrong PRF unlock key and a wrong PIN unwrap nothing; a seed opens only under its own id and RP", { timeout: 2 * SCRYPT_BUDGET_MS }, async () => {
    const prfKek = await kekFromPrf(rand(32));
    const { vault, vk } = await createVault({ prf: { kek: prfKek, credentialId: "prf-cred", salt: b64u(rand(32)) }, pin: "correct horse 1" });
    expect(await unwrapVk(vault.prf!.vk, prfKek)).not.toBeNull();
    expect(await unwrapVk(vault.prf!.vk, await kekFromPrf(rand(32)))).toBeNull();
    expect(await unwrapVk(vault.pin!.vk, await kekFromPin("correct horse 2", vault.pin!))).toBeNull();
    expect(vk.extractable).toBe(false);
    const seed = rand(32);
    const sealed = await sealSeed(vk, seed, "cred-1", RP);
    expect(JSON.stringify(vault) + JSON.stringify(sealed)).not.toContain(b64u(seed));
    expect(await openSeed(vk, sealed, "cred-1", RP)).toEqual(seed);
    await expect(openSeed(vk, sealed, "cred-2", RP)).rejects.toThrow();
    await expect(openSeed(vk, sealed, "cred-1", "other.example")).rejects.toThrow();
    expect([SCRYPT.N, SCRYPT.r, SCRYPT.p, MAX_PIN_FAILURES]).toEqual([2 ** 17, 8, 1, 8]);
    await expect(createVault({ pin: "short" })).rejects.toThrow(/at least 8/);
  });

  it("each try is counted before it is made; 8 wrong PINs erase the PIN; the right one resets the count", { timeout: 11 * SCRYPT_BUDGET_MS }, async () => {
    const { vault } = await createVault({ pin: "correct horse 1" });
    const saved: Vault[] = [];
    const save = async (v: Vault) => { saved.push(structuredClone(v)); };
    expect(await unlockWithPin(vault, "wrong horse 1", save)).toEqual({ error: "wrong PIN: 7 tries left", locked: false });
    expect(saved[0]!.pin!.failures).toBe(1);
    expect(await unlockWithPin(vault, "correct horse 1", save)).toMatchObject({ vk: expect.anything() });
    expect(vault.pin!.failures).toBe(0);
    for (let i = 1; i < MAX_PIN_FAILURES; i++) expect(await unlockWithPin(vault, `wrong ${i} horse`, save)).toMatchObject({ locked: false });
    expect(await unlockWithPin(vault, "wrong 8 horse", save)).toMatchObject({ locked: true, error: expect.stringMatching(/erased/) });
    expect(vault.pin).toBeNull();
    expect(await unlockWithPin(vault, "correct horse 1", save)).toMatchObject({ locked: true });
  });
});

/** An in-memory store, as chrome.storage.local holds it (JSON). */
function memory(): Store & { raw: () => string } {
  let v: string | null = null;
  return { load: async () => (v ? (JSON.parse(v) as Vault) : null), save: async (x) => { v = JSON.stringify(x); }, raw: () => v ?? "" };
}
const createOptions = (challenge: Uint8Array, extra: Record<string, unknown> = {}) => ({ challenge: b64u(challenge), rp: { id: RP, name: "Purser" }, user: { id: b64u(rand(8)), name: "max", displayName: "Max" }, pubKeyCredParams: [{ type: "public-key", alg: -49 }, { type: "public-key", alg: -50 }], extensions: { purserPqLeg: { partner_credential_id: "hw-0001-credential" } }, ...extra });

describe("the authenticator, without Chrome: what it takes, what it falls through, what it returns", () => {
  it("falls through for every create that is not a Purser post-quantum leg, and for another site", async () => {
    const a = new Authenticator(memory());
    const ch = rand(32);
    expect(await a.takeCreate("r1abcdefg", ORIGIN, { ...createOptions(ch), extensions: {} })).toEqual({ answer: { fallthrough: true } });
    expect(await a.takeCreate("r1abcdefg", ORIGIN, { ...createOptions(ch), pubKeyCredParams: [{ type: "public-key", alg: -7 }] })).toEqual({ answer: { fallthrough: true } });
    expect(await a.takeCreate("r1abcdefg", "https://evil.example", createOptions(ch))).toEqual({ answer: { fallthrough: true } });
    expect(await a.takeCreate("r1abcdefg", ORIGIN, { ...createOptions(ch), rp: { id: "workers.dev", name: "Purser" } })).toMatchObject({ answer: { error: { name: "SecurityError" } } });
    expect(await a.takeGet("r1abcdefg", ORIGIN, { challenge: b64u(ch), allowCredentials: [{ type: "public-key", id: "someone-else" }] })).toEqual({ answer: { fallthrough: true } });
  });

  // No PIN here, but ML-DSA-87 key generation and signatures in pure JavaScript, which timed out at 5 s on a CI shard.
  it("sets up with PRF, makes ML-DSA-87, signs only shown terms; the server verifies; a wrong unlock key signs nothing", { timeout: 30_000 }, async () => {
    const store = memory();
    const a = new Authenticator(store);
    const prf = rand(32);
    const kek = await kekFromPrf(Uint8Array.from(prf));
    const took = await a.takeCreate("r1abcdefg", ORIGIN, createOptions(rand(32))) as { pending: Pending };
    const made = await a.setup(took.pending, { prf: { kek, credentialId: "prf-cred", salt: b64u(rand(32)) } });
    if (!("credential" in made)) throw new Error(JSON.stringify(made));
    expect(made.credential.response.publicKeyAlgorithm).toBe(-50);
    const cose = coseOf(unb64u(made.credential.response.attestationObject!));
    expect(store.raw()).not.toMatch(/"seed":\{"iv":"[^"]+","ct":"[^"]{40,44}"\}/); // the seed is only ever wrapped (ciphertext + tag)
    const hash = termsHash(terms);
    const get = { challenge: challengeFor(hash), allowCredentials: [{ type: "public-key", id: made.credential.id }], extensions: { purser: { terms } } };
    const g = await a.takeGet("r2abcdefg", ORIGIN, get) as { pending: Pending };
    expect(g.pending.explained).toMatchObject({ kind: "approve", headline: { payee: "Bergtex Textil GmbH" } });
    expect(await a.approve(g.pending, { kek: await kekFromPrf(rand(32)) })).toEqual({ error: { name: "NotAllowedError", message: "this platform passkey does not unlock this authenticator" } });
    const signed = await a.approve(g.pending, { kek });
    if (!("credential" in signed)) throw new Error(JSON.stringify(signed));
    const resp = signed.credential as unknown as AuthenticationResponseJSON;
    expect(verifyStoredSignature(resp, hash, row(made.credential.id, cose))).toEqual({ ok: true });
    expect(parseAuthenticatorData(isoBase64URL.toBuffer(resp.response.authenticatorData)).counter).toBe(1);
    const lie = await a.takeGet("r3abcdefg", ORIGIN, { ...get, extensions: { purser: { terms: { ...terms, amount: "1.00" } } } }) as { pending: Pending };
    expect(lie.pending.refused).toMatch(/not the one of the terms shown here/);
    expect(await a.approve(lie.pending, { kek })).toMatchObject({ error: { name: "NotAllowedError" } });
    expect(await a.takeGet("r4abcdefg", "http://localhost:9000", get)).toEqual({ answer: { fallthrough: true } });
  });
});

/** A fake PQ key host: purser.pq-key-host/v1 over a function, the key "sealed" in this closure; `mess` corrupts answers. */
function fakeHost(mess?: (req: HostRequest, ans: Record<string, unknown>) => unknown): HostTransport & { calls: HostRequest[] } {
  const keys = new Map<string, { alg: -49 | -50; seed: Uint8Array }>();
  const calls: HostRequest[] = [];
  const t = async (m: unknown) => {
    const req = HostRequest.parse(m);
    calls.push(req);
    const head = { v: KEY_HOST_PROTOCOL, id: req.id };
    let ans: Record<string, unknown>;
    if (req.op === "hello") ans = { ...head, ok: true, op: "hello", host: { name: "fake-tpm-host", version: "0.0.1" }, algs: [-49, -50], sealing: "tpm2" };
    else if (req.op === "create") {
      const seed = rand(32), id = b64u(rand(24));
      keys.set(id, { alg: req.alg, seed });
      const lib = req.alg === -49 ? ml_dsa65 : ml_dsa87;
      ans = { ...head, ok: true, op: "create", alg: req.alg, credentialId: id, publicKey: b64u(lib.keygen(seed).publicKey), sealing: "tpm2" };
    } else {
      const k = keys.get(req.credentialId);
      if (!k) ans = { ...head, ok: false, error: { code: "not_found", message: "no such key" } };
      else {
        const lib = k.alg === -49 ? ml_dsa65 : ml_dsa87;
        ans = { ...head, ok: true, op: "sign", signature: b64u(lib.sign(Buffer.concat([unb64u(req.authenticatorData), unb64u(req.clientDataHash)]), lib.keygen(k.seed).secretKey)) };
      }
    }
    return mess ? mess(req, ans) : ans;
  };
  return Object.assign(t, { calls });
}

describe("the seam to the native PQ key host (purser.pq-key-host/v1)", () => {
  it("with a host, the key is made and used there (labelled TPM, purser-uv tpm), its signature checked before it leaves", async () => {
    const host = fakeHost();
    const a = new Authenticator(memory(), host);
    const took = await a.takeCreate("r1abcdefg", ORIGIN, createOptions(rand(32))) as { pending: Pending };
    expect((await a.view(took.pending)).keyHost).toMatchObject({ name: "fake-tpm-host" });
    const made = await a.approve(took.pending, { host: true });
    if (!("credential" in made)) throw new Error(JSON.stringify(made));
    const att = parseAuthenticatorData(decodeAttestationObject(unb64u(made.credential.response.attestationObject!)).get("authData"));
    expect(Buffer.from(att.aaguid!).toString("hex")).toBe(PQ_KEY_HOST_AAGUID.replace(/-/g, ""));
    expect(att.extensionsData).toEqual({ "purser-uv": "tpm" });
    const hash = termsHash(terms);
    const g = await a.takeGet("r2abcdefg", ORIGIN, { challenge: challengeFor(hash), allowCredentials: [{ type: "public-key", id: made.credential.id }], extensions: { purser: { terms } } }) as { pending: Pending };
    const signed = await a.approve(g.pending, { host: true });
    if (!("credential" in signed)) throw new Error(JSON.stringify(signed));
    const resp = signed.credential as unknown as AuthenticationResponseJSON;
    expect(verifyStoredSignature(resp, hash, row(made.credential.id, att.credentialPublicKey!))).toEqual({ ok: true });
    expect(host.calls.map((c) => c.op)).toEqual(["hello", "create", "sign"]);
    // The shown terms were checked before the host was asked: a mismatched claim never reaches it.
    const lie = await a.takeGet("r3abcdefg", ORIGIN, { challenge: challengeFor(hash), allowCredentials: [{ type: "public-key", id: made.credential.id }], extensions: { purser: { terms: { ...terms, amount: "9.99" } } } }) as { pending: Pending };
    expect(await a.approve(lie.pending, { host: true })).toMatchObject({ error: { name: "NotAllowedError" } });
    expect(host.calls).toHaveLength(3);
  });

  it("refuses every answer that is not exactly the protocol's, and a signature that does not verify", async () => {
    const bad: [string, (req: HostRequest, ans: Record<string, unknown>) => unknown][] = [
      ["another version", (_r, a) => ({ ...a, v: "purser.pq-key-host/v2" })],
      ["another request's id", (_r, a) => ({ ...a, id: "zzzzzzzzzzzz" })],
      ["an extra field", (_r, a) => ({ ...a, debug: "x" })],
      ["a public key of the wrong size", (r, a) => (r.op === "create" ? { ...a, publicKey: b64u(rand(1312)) } : a)],
      ["another algorithm than asked", (r, a) => (r.op === "create" ? { ...a, alg: r.alg === -49 ? -50 : -49 } : a)],
      ["a signature that does not verify", (r, a) => (r.op === "sign" ? { ...a, signature: b64u(rand(r.authenticatorData.length > 0 ? 4627 : 3309)) } : a)],
      ["an error", (r, a) => (r.op === "sign" ? { v: KEY_HOST_PROTOCOL, id: r.id, ok: false, error: { code: "pin_blocked", message: "the TPM is locked out" } } : a)],
    ];
    for (const [what, mess] of bad) {
      const a = new Authenticator(memory(), fakeHost((req, ans) => (req.op === "hello" ? ans : mess(req, ans))));
      const took = await a.takeCreate("r1abcdefg", ORIGIN, createOptions(rand(32))) as { pending: Pending };
      let out: unknown;
      try { out = await a.approve(took.pending, { host: true }); } catch (e) { out = { threw: (e as Error).message }; }
      if (out && typeof out === "object" && "credential" in out) {
        const id = (out as { credential: { id: string } }).credential.id;
        const g = await a.takeGet("r2abcdefg", ORIGIN, { challenge: challengeFor(termsHash(terms)), allowCredentials: [{ type: "public-key", id }], extensions: { purser: { terms } } }) as { pending: Pending };
        try { out = await a.approve(g.pending, { host: true }); } catch (e) { out = { threw: (e as Error).message }; }
      }
      expect(out, what).not.toHaveProperty("credential");
    }
  });

  it("no host installed, or one that answers wrongly: the software path (hello says null)", async () => {
    expect(await hostAvailable(async () => { throw new Error("Specified native messaging host not found."); })).toBeNull();
    expect(await hostAvailable(async () => ({ v: KEY_HOST_PROTOCOL }))).toBeNull();
    await expect(hostCreate(fakeHost(), { rpId: "Not A Host!", userHandle: rand(4), alg: -49 })).rejects.toThrow();
  });
});
