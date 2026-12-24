// Purser's signature on a /try proof bundle (4 Dec; src/proof/bundleSignature.ts, docs/security/post-quantum.md): the
// engine countersigns the whole file with the company's audit checkpoint key pair, Ed25519 and ML-DSA-65 (FIPS 204,
// context purser.proof-bundle/v2), and the checks (/verify, npm run verify-bundle) verify both halves where they can.
// A real bundle from the pay route with checkpoints on; then the refusals: a change after signing, the ML-DSA-65 half
// stripped or forged by someone who can make Ed25519 signatures, another key, another company's key; a browser's
// checks, which have no ML-DSA-65, say that half was NOT checked (never a pass); and the bundles made before verify as
// they did, labelled. Test keys and test money only.
import { execFileSync } from "node:child_process";
import { createHash, generateKeyPairSync, sign as edSign, sign as nodeSign } from "node:crypto";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { isoCBOR } from "@simplewebauthn/server/helpers";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { validVerdict } from "../scripts/try-verdict.js";
import { keyIdOf, rawPublicKey } from "../src/audit/checkpoint.js";
import { withPq } from "../src/audit/checkpointer.js";
import { pqSignerFor, simulatePqMissing } from "../src/audit/pq.js";
import { companyCheckpointKey } from "../cloud/src/engine/checkpoints.js";
import {
  PROOF_SIGNATURE_V, PROOF_SIGNED_MEANS, PROOF_SIGNED_SINCE, PROOF_UNSIGNED, PROOF_VERIFY_JS, proofMeans, verifyProofBundle, type ProofBundle, type ProofResult,
} from "../src/proof/bundle.js";
import { pqProofVerify, proofSigningMessage, signProofBundle } from "../src/proof/bundleSignature.js";
import { verifyProofBundleIndependent } from "../src/proof/verifyIndependent.js";
import { uncheckedLine, VERIFY_BUNDLE_VERDICT, verdictWords } from "../src/proof/verifyPage.js";
import { FakeAuthenticator } from "../src/redteam/authenticator.js";
import { ADMIN_TOKEN, ORIGIN, RP, testCloud, type TestCloud } from "./support/cloud.js";
import { useCheckpointKey, type CheckpointFixture } from "./support/checkpointKey.js";

const copy = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;
const failed = (r: ProofResult) => r.checks.filter((x) => !x.ok && !x.unchecked).map((x) => x.check);
const purserCheck = (r: ProofResult) => r.checks.find((x) => x.check === "purser signature");
const full = { pqVerify: pqProofVerify };
const sample = (name: string) => JSON.parse(readFileSync(new URL(`../docs/proof/${name}`, import.meta.url), "utf8")) as ProofBundle;
const signer = (key = generateKeyPairSync("ed25519").privateKey) => withPq({ key, publicKey: rawPublicKey(key), keyId: keyIdOf(rawPublicKey(key)) });
/** The header of a signature: what both halves sign over, with the file. */
const headerOf = (b: ProofBundle) => { const { sig: _s, pq_sig: _p, ...h } = b.purser_signature!; return h; };

let fx: CheckpointFixture;
let c: TestCloud;
let paid: ProofBundle;
let refused: ProofBundle;

beforeAll(async () => {
  // The engine's checkpoints on, with a dev key (the runner's way; in Purser Cloud each company's key is derived from the
  // Worker secret, below): the bundles the pay route hands back are signed with it.
  fx = useCheckpointKey();
  c = testCloud({ engine: true, tryIt: {} });
  expect((await c.req("POST", "/v1/try/admin", { key: ADMIN_TOKEN, body: { op: "set", key: "starts", value: "on" } })).status).toBe(200);
  const r = await c.req("POST", "/v1/try/start", { body: {}, headers: { "cf-connecting-ip": "203.0.113.78" } });
  const s = r.json.session as string;
  const invoice = ((await c.req("POST", "/v1/engine/samples/clean", { key: s })).json.invoice as { id: string }).id;
  const phone = new FakeAuthenticator();
  const st = await c.req("POST", "/v1/engine/passkey/start", { key: s });
  expect((await c.req("POST", "/v1/engine/passkey/finish", { key: s, body: { code: st.json.code, credential: phone.register({ challenge: st.json.challenge as string, origin: ORIGIN, rpId: RP }) } })).status).toBe(200);
  const p = (await c.req("POST", `/v1/engine/invoices/${invoice}/pay`, { key: s })).json.proposal as { id: string; challenge: string; terms_sha256: string };
  const approval = phone.sign({ challenge: p.challenge, origin: ORIGIN, rpId: RP, counter: 1 });
  expect((await c.req("POST", `/v1/engine/proposals/${p.id}/approve`, { key: s, body: { terms_sha256: p.terms_sha256, credential: approval } })).status).toBe(200);
  const terms = (await c.req("GET", `/v1/engine/proposals/${p.id}/terms`, { key: s })).json.terms as Record<string, unknown>;
  const no = await c.req("POST", `/v1/engine/proposals/${p.id}/pay`, { key: s, body: { terms: { ...terms, amount: "1850.01" }, credential: approval } });
  expect(no.json.outcome).toBe("refused");
  refused = no.json.proof as unknown as ProofBundle;
  const yes = await c.req("POST", `/v1/engine/proposals/${p.id}/pay`, { key: s, body: { terms, credential: approval } });
  expect(yes.json.outcome).toBe("paid");
  paid = yes.json.proof as unknown as ProofBundle;
});
afterAll(() => { c?.close(); fx?.restore(); });

describe("the engine signs the bundle: Ed25519 and ML-DSA-65 under the company's checkpoint keys", () => {
  it("a paid bundle and a refusal carry Purser's signature, and every check passes with both halves verified", async () => {
    const pq = pqSignerFor(fx.key.key);
    for (const b of [paid, refused]) {
      expect(b.purser_signature).toMatchObject({ v: PROOF_SIGNATURE_V, sig_scheme: "ed25519+ml-dsa-65", public_key: fx.key.publicKey, key_id: keyIdOf(fx.key.publicKey), pq_public_key: pq.publicKey, pq_key_id: pq.keyId });
      const r = await verifyProofBundle(b, { ...full, trusted: [fx.key.publicKey, pq.publicKey] });
      expect(failed(r)).toEqual([]);
      expect(r).toMatchObject({ ok: true, complete: true, purser: { state: "verified" } });
      expect(r.checks.at(-1)).toMatchObject({ check: "purser signature", ok: true });
      expect(purserCheck(r)!.detail).toContain("both halves");
      expect(purserCheck(r)!.detail).toContain("both keys pinned");
    }
    expect(proofMeans(paid)).toContain(PROOF_SIGNED_MEANS);
    expect(proofMeans(sample("try-paid.json"))).not.toContain(PROOF_SIGNED_MEANS);
  });

  it("the signature covers the whole file: a change after signing fails, even where no other check looks", async () => {
    for (const edit of [(b: ProofBundle) => { b.note = "edited"; }, (b: ProofBundle) => { b.ledger.entries[0]!.description += " "; }, (b: ProofBundle) => { b.decision.signature.reason = "edited"; }]) {
      const b = copy(paid);
      edit(b);
      const r = await verifyProofBundle(b, full);
      expect(failed(r)).toContain("purser signature");
      expect(purserCheck(r)!.detail).toMatch(/^Ed25519 \(key [0-9a-f]{16}\) does not verify/);
    }
    // The note alone: before Purser's signature, nothing caught that.
    const b = copy(paid);
    b.note = "edited";
    expect(failed(await verifyProofBundle(b, full))).toEqual(["purser signature"]);
  });

  it("npm run verify-bundle checks both halves, and says so; a changed copy is NOT VALID", () => {
    const dir = mkdtempSync(join(tmpdir(), "purser-signed-proof-"));
    const good = join(dir, "purser-proof.json");
    writeFileSync(good, JSON.stringify(paid, null, 2));
    const pq = pqSignerFor(fx.key.key);
    const out = execFileSync(process.execPath, ["--import", "tsx", "src/cli/verifyBundle.ts", good, "--trust", `${fx.key.publicKey},${pq.publicKey}`], { encoding: "utf8" });
    expect(out).toMatch(/pass {2}purser signature Purser's signature verifies, both halves/);
    expect(out).toContain(`VALID: ${good}`);
    expect(out).toContain(PROOF_SIGNED_MEANS);
    const bad = join(dir, "changed.json");
    writeFileSync(bad, JSON.stringify({ ...paid, note: "edited" }));
    let code = 0, text = "";
    try { execFileSync(process.execPath, ["--import", "tsx", "src/cli/verifyBundle.ts", bad], { encoding: "utf8" }); } catch (e) { code = (e as { status: number }).status; text = (e as { stdout: string }).stdout; }
    expect(code).toBe(1);
    expect(text).toContain("NOT VALID");
  }, 60_000);
});

describe("a forger of Ed25519 (a future quantum computer) cannot pass a changed file off as Purser's", () => {
  /** Ed25519 under the engine's key over any bytes, and nothing else (not the seed the ML-DSA-65 key comes from). */
  const oracle = (bytes: string) => edSign(null, Buffer.from(bytes, "utf8"), fx.key.key).toString("base64url");

  it("the decision rewritten and Ed25519 signed again, the ML-DSA-65 signature kept: refused on ML-DSA-65", async () => {
    const b = copy(paid);
    b.decision.signature.reason = "Approved by the board.";
    b.purser_signature!.sig = oracle(proofSigningMessage(b, headerOf(b)));
    const r = await verifyProofBundle(b, full);
    expect(failed(r)).toEqual(["purser signature"]);
    expect(purserCheck(r)!.detail).toMatch(/^ML-DSA-65 \(key [0-9a-f]{16}\) does not verify .*a forger of Ed25519 alone cannot make this half/);
  });

  it("the ML-DSA-65 half stripped: refused; Ed25519 alone is never Purser's signature", async () => {
    const { pq_sig: _p, ...noPq } = paid.purser_signature!;
    const r1 = await verifyProofBundle({ ...copy(paid), purser_signature: noPq }, full);
    expect(failed(r1)).toEqual(["purser signature"]);
    // Marker and key stripped as well, Ed25519 signed again over what is left: still not a signature the checks accept.
    const { pq_sig: _q, pq_public_key: _k, pq_key_id: _i, ...edOnly } = paid.purser_signature!;
    const b = { ...copy(paid), purser_signature: { ...edOnly, sig_scheme: "ed25519" } } as unknown as ProofBundle;
    expect(failed(await verifyProofBundle(b, full))).toEqual(["purser signature"]);
  });

  it("the whole signature stripped: the passkey checks stand, and the file is labelled as one Purser did not sign", async () => {
    const { purser_signature: _s, ...bare } = copy(paid);
    const r = await verifyProofBundle(bare, full);
    expect(failed(r)).toEqual([]);
    expect(r.checks.map((x) => x.check)).not.toContain("purser signature");
    expect(r.purser).toEqual({ state: "none", words: PROOF_UNSIGNED.after });
    expect(proofMeans(bare)).not.toContain(PROOF_SIGNED_MEANS);
  });

  it("a wrong ML-DSA-65 key: the forger's own signs a valid pair, refused once the company's keys are pinned", async () => {
    const theirs = signer();
    const b = copy(paid);
    b.purser_signature!.pq_public_key = theirs.pq!.publicKey;
    b.purser_signature!.pq_key_id = theirs.pq!.keyId;
    // The real ML-DSA-65 signature under another key: refused outright.
    expect(purserCheck(await verifyProofBundle(b, full))!.detail).toMatch(/^Ed25519 .* does not verify/);
    const msg = proofSigningMessage(b, headerOf(b));
    b.purser_signature!.sig = oracle(msg);
    expect(failed(await verifyProofBundle(b, full))).toEqual(["purser signature"]);
    // Both halves made by the forger (its own ML-DSA-65 key, Ed25519 under the engine's): it verifies as a pair, so the
    // keys are what tell it apart. Pinned, it is refused; unpinned, it is no pass, and the check names the ids to compare.
    const own = signProofBundle({ ...copy(paid), purser_signature: undefined }, { ...theirs, key: fx.key.key, publicKey: fx.key.publicKey, keyId: keyIdOf(fx.key.publicKey) });
    const pinned = await verifyProofBundle(own, { ...full, trusted: [fx.key.publicKey, pqSignerFor(fx.key.key).publicKey] });
    expect(failed(pinned)).toEqual(["purser signature"]);
    expect(purserCheck(pinned)!.detail).toContain(`ML-DSA-65 key ${theirs.pq!.keyId}, which is not the pinned key`);
    expect(purserCheck(await verifyProofBundle(own, full))!.detail).toContain("compare the key ids with the company's audit checkpoint keys");
  });
});

describe("a file signed wholly with a stranger's own keys is never called signed by Purser, or VALID, unless a pinned key says so", () => {
  /** A well-formed paid file: a stranger's own passkey over the terms, a stranger's own Ed25519 and ML-DSA keys over the file. */
  function strangers(): { b: ProofBundle; pins: string[] } {
    const { purser_signature: _s, pq_approval: _p, ...b } = copy(paid);
    const { privateKey, publicKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
    const j = publicKey.export({ format: "jwk" });
    b.public_key = { format: "cose", alg: -7, cose: Buffer.from(isoCBOR.encode(new Map<number, number | Uint8Array>([[1, 2], [3, -7], [-1, 1], [-2, Buffer.from(j.x!, "base64url")], [-3, Buffer.from(j.y!, "base64url")]]))).toString("base64url") };
    const data = Buffer.concat([Buffer.from(b.assertion.authenticatorData, "base64url"), createHash("sha256").update(Buffer.from(b.assertion.clientDataJSON, "base64url")).digest()]);
    b.assertion.signature = nodeSign("sha256", data, privateKey).toString("base64url");
    const theirs = signer();
    return { b: signProofBundle(b, theirs), pins: [theirs.publicKey, theirs.pq!.publicKey] };
  }
  const pinned = () => [fx.key.publicKey, pqSignerFor(fx.key.key).publicKey];
  const cli = (file: string, trust?: string[]) => { try { return { code: 0, out: execFileSync(process.execPath, ["--import", "tsx", "src/cli/verifyBundle.ts", file, ...(trust ? ["--trust", trust.join(",")] : [])], { encoding: "utf8" }) }; } catch (e) { const x = e as { status: number; stdout: string }; return { code: x.status, out: x.stdout }; } };

  it("the checks: nothing fails, and whose keys these are is said NOT checked; with the company's keys pinned it fails", async () => {
    for (const b of [strangers().b, paid]) {
      const r = await verifyProofBundle(b, full);
      expect(failed(r)).toEqual([]);
      expect(r).toMatchObject({ ok: true, complete: false, purser: { state: "unpinned" } });
      expect(purserCheck(r)).toMatchObject({ ok: false, unchecked: true });
      expect(purserCheck(r)!.detail).toContain("whose keys these are is NOT checked");
      expect(purserCheck(r)!.detail).not.toContain("Purser's signature verifies");
      expect(verifyProofBundleIndependent(b)).toMatchObject({ ok: true, purser: "unpinned" });
    }
    const { b, pins } = strangers();
    expect(failed(await verifyProofBundle(b, { ...full, trusted: pinned() }))).toEqual(["purser signature"]);
    expect(verifyProofBundleIndependent(b, { trusted: pinned() })).toMatchObject({ ok: false, purser: "failed" });
    // Pinned keys say who signed: the company's for its own file, the stranger's own only for who pins the stranger.
    for (const [file, trusted] of [[paid, pinned()], [b, pins]] as const) {
      expect(await verifyProofBundle(file, { ...full, trusted: [...trusted] })).toMatchObject({ ok: true, complete: true, purser: { state: "verified" } });
      expect(verifyProofBundleIndependent(file, { trusted: [...trusted] })).toMatchObject({ ok: true, purser: "verified" });
    }
    // Where the ML-DSA half cannot be checked either, both gaps are named.
    expect(purserCheck(await verifyProofBundle(b))!.detail).toMatch(/NOT checked here.*whose keys these are is NOT checked/);
  });

  it("npm run verify-bundle: UNPINNED and exit 3 without --trust, NOT VALID with the company's keys", () => {
    const file = join(mkdtempSync(join(tmpdir(), "purser-stranger-proof-")), "stranger.json");
    writeFileSync(file, JSON.stringify(strangers().b));
    const open = cli(file);
    expect(open.code, open.out).toBe(3);
    expect(open.out).toContain(`UNPINNED: ${file}`);
    expect(open.out).toContain("by whom is not known");
    expect(open.out).not.toMatch(/\bVALID\b|Purser's signature verifies|pass {2}purser signature/);
    const shut = cli(file, pinned());
    expect(shut.code).toBe(1);
    expect(shut.out).toContain(`NOT VALID: ${file} (purser signature)`);
  }, 120_000);

  it("/verify pins no key: its headline and its line say that by whom is not known, for a payment and a refusal", () => {
    expect(verdictWords(true, strangers().b, VERIFY_BUNDLE_VERDICT)).toBe("VALID · by whom is not known");
    expect(verdictWords(true, refused, VERIFY_BUNDLE_VERDICT)).toBe("Proof valid · payment refused · by whom is not known");
    expect(verdictWords(false, paid, VERIFY_BUNDLE_VERDICT)).toBe("NOT VALID");
    expect(verdictWords(true, sample("try-paid.json"), VERIFY_BUNDLE_VERDICT)).toBe("VALID");
    const line = VERIFY_BUNDLE_VERDICT.unpinned.replace("{p}", "11").replace("{n}", "12");
    expect(line).toContain("whose keys signed this file is NOT checked");
    // The recorder of a /try walk takes that one gap, and no other, for a valid file.
    expect(validVerdict(`VALID · by whom is not known ${line}`)).toBe(true);
    expect(validVerdict(`VALID · by whom is not known ${line.replace("11 of", "10 of")}`)).toBe(false);
  });

  it("/verify's line names what this browser could not check: the ML-DSA signature only when that is what it was", () => {
    const pass = { check: "terms hash", ok: true }, un = (check: string) => ({ check, ok: false, unchecked: true });
    const line = (state: ProofResult["purser"]["state"] | "ml-dsa only", ...unk: string[]) =>
      uncheckedLine([pass, ...unk.map(un)], state === "ml-dsa only" ? { state: "unchecked", ml_dsa_only: true } : { state }, VERIFY_BUNDLE_VERDICT);
    expect(line("unpinned", "purser signature")).toMatch(/^1 of 2 checks pass; whose keys signed this file is NOT checked/);
    expect(line("ml-dsa only", "purser signature")).toMatch(/^1 of 2 checks pass; the ML-DSA signature is NOT checked/);
    expect(line("ml-dsa only", "post-quantum signature", "purser signature")).toMatch(/^1 of 3 checks pass; the ML-DSA signature is NOT checked/);
    expect(line("none", "post-quantum signature")).toMatch(/the ML-DSA signature is NOT checked/);
    for (const [state, unk] of [["unpinned", ["stark proof", "purser signature"]], ["none", ["stark proof"]], ["unpinned", ["post-quantum signature", "purser signature"]],
      ["unchecked", ["purser signature"]], ["unchecked", ["post-quantum signature", "purser signature"]]] as const) {
      const l = line(state, ...unk);
      expect(l).toContain(`NOT checked in this browser: ${unk.join(", ")}`);
      expect(l).not.toContain("the ML-DSA signature is");
    }
  });

  it("what the signature proves is said for pinned keys only", () => {
    expect(PROOF_SIGNED_MEANS).toMatch(/^Purser's signature .* only when its keys are pinned/);
    expect(PROOF_SIGNED_MEANS).toContain("by whom is not known");
  });
});

describe("each company's own key (Purser Cloud: derived from the Worker secret and the company's id)", () => {
  const SECRET = "test-only-cloud-checkpoint-secret-bundle-0123456789abcdef";
  it("a bundle signed for one company verifies under its keys, and not under another company's", async () => {
    const a = companyCheckpointKey(SECRET, "t_try_aaaaaaaa"), b = companyCheckpointKey(SECRET, "t_try_bbbbbbbb");
    expect(a.publicKey).not.toBe(b.publicKey);
    expect(a.pq!.publicKey).not.toBe(b.pq!.publicKey);
    const { purser_signature: _s, ...bare } = copy(paid);
    const signed = signProofBundle(bare, a);
    expect(await verifyProofBundle(signed, { ...full, trusted: [a.publicKey, a.pq!.publicKey] })).toMatchObject({ ok: true, complete: true });
    const other = await verifyProofBundle(signed, { ...full, trusted: [b.publicKey, b.pq!.publicKey] });
    expect(failed(other)).toEqual(["purser signature"]);
    expect(purserCheck(other)!.detail).toContain("are not the pinned keys");
  });
});

describe("where ML-DSA-65 cannot be checked: the Ed25519 half is, and the ML-DSA-65 half is said NOT checked, never a pass", () => {
  it("the plain checks alone (as in a browser: no ML-DSA-65 in WebCrypto)", async () => {
    const r = await verifyProofBundle(paid);
    expect(r).toMatchObject({ ok: true, complete: false, purser: { state: "unchecked" } });
    expect(purserCheck(r)).toMatchObject({ ok: false, unchecked: true });
    expect(purserCheck(r)!.detail).toMatch(/Ed25519 \(key [0-9a-f]{16}\) verifies .*; ML-DSA-65 \(key [0-9a-f]{16}\) NOT checked here/);
    expect(uncheckedLine(r.checks, r.purser, VERIFY_BUNDLE_VERDICT)).toContain("the ML-DSA signature is NOT checked in this browser");
    // A change is still found by the Ed25519 half.
    expect(failed(await verifyProofBundle({ ...copy(paid), note: "edited" }))).toEqual(["purser signature"]);
  });

  // The review of 24 Dec: /verify then said that the ML-DSA signature was not checked, the one half that was.
  it("a browser with no Ed25519 in WebCrypto, where ML-DSA-65 was checked or not: /verify's line never says it was ML-DSA alone", async () => {
    const real = crypto.subtle.importKey.bind(crypto.subtle) as (...a: unknown[]) => Promise<CryptoKey>;
    const spy = vi.spyOn(crypto.subtle, "importKey").mockImplementation(((...a: unknown[]) =>
      (a[2] as { name?: string }).name === "Ed25519" ? Promise.reject(new DOMException("no Ed25519", "NotSupportedError")) : real(...a)) as typeof crypto.subtle.importKey);
    try {
      for (const [pq, said] of [[true, /ML-DSA-65 \(key [0-9a-f]{16}\) verifies/], ["unavailable", /ML-DSA-65 \(key [0-9a-f]{16}\) NOT checked/]] as const) {
        const r = await verifyProofBundle(paid, { pqVerify: () => pq });
        expect(r).toMatchObject({ ok: true, complete: false, purser: { state: "unchecked" } });
        expect(purserCheck(r)!.detail).toMatch(/Ed25519 \(key [0-9a-f]{16}\) NOT checked: this browser has no Ed25519/);
        expect(purserCheck(r)!.detail).toMatch(said);
        const line = uncheckedLine(r.checks, r.purser, VERIFY_BUNDLE_VERDICT);
        expect(line).toContain("NOT checked in this browser: purser signature");
        expect(line).not.toContain("the ML-DSA signature is");
      }
    } finally {
      spy.mockRestore();
    }
  });

  it("the library missing in Node: NOT checked; npm run verify-bundle then exits 1 (NOT FULLY CHECKED)", async () => {
    try {
      simulatePqMissing(true);
      const r = await verifyProofBundle(paid, full);
      expect(r).toMatchObject({ ok: true, complete: false });
      expect(purserCheck(r)).toMatchObject({ ok: false, unchecked: true });
    } finally {
      simulatePqMissing(false);
    }
  });
});

describe("bundles made before: verified as before, labelled", () => {
  it("the committed samples (15 Nov) pass the same checks as before, no Purser signature (before hybrid bundles)", async () => {
    for (const name of ["try-paid.json", "try-refused.json"]) {
      const r = await verifyProofBundle(sample(name), full);
      expect(failed(r)).toEqual([]);
      expect(r).toMatchObject({ ok: true, complete: true, purser: { state: "none", words: PROOF_UNSIGNED.before } });
      expect(r.checks.map((x) => x.check)).not.toContain("purser signature");
    }
    const out = execFileSync(process.execPath, ["--import", "tsx", "src/cli/verifyBundle.ts", "docs/proof/try-paid.json"], { encoding: "utf8" });
    expect(out).toContain(`note  ${PROOF_UNSIGNED.before}`);
    expect(out).toContain("VALID: docs/proof/try-paid.json");
  }, 60_000);

  it("the words and the moment the page's plain JavaScript uses are the ones named here", () => {
    expect(PROOF_VERIFY_JS).toContain(`PV_SIG_V = "${PROOF_SIGNATURE_V}"`);
    expect(PROOF_VERIFY_JS).toContain(`PV_SIGNED_SINCE = "${PROOF_SIGNED_SINCE}"`);
    expect(PROOF_VERIFY_JS).toContain(`PV_UNSIGNED_BEFORE = "${PROOF_UNSIGNED.before}"`);
    expect(PROOF_VERIFY_JS).toContain(`PV_UNSIGNED_AFTER = "${PROOF_UNSIGNED.after}"`);
  });
});
