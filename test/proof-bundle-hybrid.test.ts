// The proof file's post-quantum signature (21 Dec 2026): an approval signed by the passkey and by the ML-DSA-87 key bound
// to it (docs/security/post-quantum.md) puts both in the file the pay route hands back, and /verify's checks, Node's and
// the second verifier check both. Breaks if: the file of a hybrid payment lacks the second signature; a signature by
// another key, over other terms, by the passkey itself, for another site or without the user verified passes; one cent
// changed passes; taking it off a file Purser signed passes; a file with the passkey alone does not say so; or a
// signature nothing here can check counts as a pass.
import { createHash, randomBytes } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { isoCBOR } from "@simplewebauthn/server/helpers";
import { ml_dsa44, ml_dsa87 } from "@noble/post-quantum/ml-dsa.js";
import type { DB } from "../src/db/open.js";
import { prfExtension, prfOutputOf, withoutPrf, type LegRecord } from "../src/passkey/pqClient.js";
import { handle } from "../src/passkey/pqWorker.js";
import { verifyProofBundle, type ProofBundle } from "../src/proof/bundle.js";
import { verifyProofBundleNode } from "../src/proof/bundleNode.js";
import { pqProofVerify } from "../src/proof/bundleSignature.js";
import { verifyProofBundleIndependent } from "../src/proof/verifyIndependent.js";
import { VERIFY_BUNDLE_CSP, VERIFY_BUNDLE_PAGE } from "../src/servers/dashboard.js";
import { ADMIN_TOKEN, ORIGIN, RP, testCloud, type TestCloud } from "./support/cloud.js";
import { PrfAuthenticator } from "./support/prfAuthenticator.js";

const SALT = prfExtension().prf.eval.first, at = { origin: ORIGIN, rpId: RP };
const sha = (d: Uint8Array | string) => createHash("sha256").update(d).digest();
const b64u = (d: Uint8Array) => Buffer.from(d).toString("base64url");
const copy = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;
let ids = 0;
async function ask<T>(m: Record<string, unknown>): Promise<T> {
  const r = await handle({ id: ++ids, ...m } as never);
  if (!r.ok) throw new Error(r.error);
  return r.value as T;
}
const prf = (c: { clientExtensionResults: unknown }) => { const p = prfOutputOf(c.clientExtensionResults as never)!; return p.buffer.slice(p.byteOffset, p.byteOffset + p.byteLength); };

let c: TestCloud;
let hybrid: ProofBundle, alone: ProofBundle, refused: ProofBundle;

/** One payment of a new demo company, by the passkey and its post-quantum key, or by the passkey alone. */
async function payment(second: boolean, ip: string): Promise<{ paid: ProofBundle; refused: ProofBundle }> {
  const s = (await c.req("POST", "/v1/try/start", { body: {}, headers: { "cf-connecting-ip": ip } })).json.session as string;
  const phone = new PrfAuthenticator(), rp = { rpId: RP, origin: ORIGIN };
  let n = 0;
  const st = await c.req("POST", "/v1/engine/passkey/start", { key: s });
  expect((await c.req("POST", "/v1/engine/passkey/finish", { key: s, body: { code: st.json.code, credential: withoutPrf(phone.registerWithPrf({ challenge: st.json.challenge as string, ...at })) } })).status).toBe(200);
  if (second) {
    const ps = (await c.req("POST", "/v1/engine/passkey/pq/start", { key: s })).json as { challenge: string; partner: string };
    const { company_id } = (await c.req("GET", "/v1/engine/passkey/pq/wraps", { key: s })).json as { company_id: string };
    const k = await ask<{ handle: string; registration: unknown; bind_challenge: string }>({ op: "create", partner: ps.partner, challenge: ps.challenge, rp });
    const hw = phone.assert({ challenge: k.bind_challenge, ...at, counter: ++n }, SALT);
    const b = await ask<{ pq_binding: unknown; wrap: unknown }>({ op: "bind", handle: k.handle, prf: prf(hw), company_id });
    expect((await c.req("POST", "/v1/engine/passkey/pq/finish", { key: s, body: { credential: k.registration, partner_binding: withoutPrf(hw), ...b } })).status).toBe(200);
  }
  const invoice = ((await c.req("POST", "/v1/engine/samples/clean", { key: s })).json.invoice as { id: string }).id;
  const p = (await c.req("POST", `/v1/engine/invoices/${invoice}/pay`, { key: s })).json.proposal as { id: string; challenge: string; terms_sha256: string };
  const hw = phone.assert({ challenge: p.challenge, ...at, counter: n + 1 }, SALT);
  const leg = second ? ((await c.req("GET", "/v1/engine/passkey/pq/wraps", { key: s })).json as { legs: LegRecord[] }).legs[0] : null;
  const signed = { credential: withoutPrf(hw), ...(leg ? { pq: await ask({ op: "assert", record: leg, prf: prf(hw), challenge: p.challenge, rp }) } : {}) };
  expect((await c.req("POST", `/v1/engine/proposals/${p.id}/approve`, { key: s, body: { terms_sha256: p.terms_sha256, ...signed } })).json).toMatchObject({ status: "approved" });
  const terms = (await c.req("GET", `/v1/engine/proposals/${p.id}/terms`, { key: s })).json.terms as Record<string, unknown>;
  const no = await c.req("POST", `/v1/engine/proposals/${p.id}/pay`, { key: s, body: { terms: { ...terms, amount: "1850.01" }, ...signed } });
  expect(no.json.outcome).toBe("refused");
  const yes = await c.req("POST", `/v1/engine/proposals/${p.id}/pay`, { key: s, body: { terms, ...signed } });
  expect(yes.json.outcome, JSON.stringify(yes.json).slice(0, 300)).toBe("paid");
  return { paid: yes.json.proof as unknown as ProofBundle, refused: no.json.proof as unknown as ProofBundle };
}

beforeAll(async () => {
  c = testCloud({ engine: true, tryIt: {}, onLedger: (_t: string, _db: DB) => undefined });
  expect((await c.req("POST", "/v1/try/admin", { key: ADMIN_TOKEN, body: { op: "set", key: "starts", value: "on" } })).status).toBe(200);
  ({ paid: hybrid, refused } = await payment(true, "203.0.113.41"));
  ({ paid: alone } = await payment(false, "203.0.113.42"));
}, 120_000);
afterAll(() => c.close());

/** What all three say of a file: /verify's checks in Node with ML-DSA, and the second verifier; they must agree. */
async function verdict(b: unknown) {
  const r = await verifyProofBundleNode(b, { pqVerify: pqProofVerify }), two = verifyProofBundleIndependent(b);
  expect(two.ok, "the second verifier agrees").toBe(r.ok);
  return { ok: r.ok, failed: r.checks.filter((x) => !x.ok).map((x) => x.check), approval: r.approval, pq: r.checks.find((x) => x.check === "post-quantum signature") };
}
/** The file with a second signature made here: by `key` over `challengeOf` for `site`. */
function resigned(b: ProofBundle, o: { alg?: number; terms?: string; origin?: string; flags?: number; bytes?: (cdj: Buffer) => Buffer } = {}): ProofBundle {
  const x = copy(b), alg = o.alg ?? -50, lib = alg === -48 ? ml_dsa44 : ml_dsa87;
  const { publicKey, secretKey } = lib.keygen(new Uint8Array(randomBytes(32)));
  const challenge = sha(Buffer.concat([Buffer.from("purser/approve/v1"), Buffer.from(o.terms ?? b.terms_sha256, "hex")]));
  const cdj = (o.bytes ?? ((c: Buffer) => c))(Buffer.from(JSON.stringify({ type: "webauthn.get", challenge: b64u(challenge), origin: o.origin ?? b.origin, crossOrigin: false, note: "~" })));
  const ad = Buffer.concat([sha(b.rp_id), Buffer.from([o.flags ?? 0x05, 0, 0, 0, 1])]);
  const cose = isoCBOR.encode(new Map<number, number | Uint8Array>([[1, 7], [3, alg], [-1, publicKey]]));
  x.pq_approval = { credential_id: b64u(randomBytes(16)), authenticatorData: b64u(ad), clientDataJSON: b64u(cdj), signature: b64u(lib.sign(Buffer.concat([ad, sha(cdj)]), secretKey)), public_key: { format: "cose", cose: b64u(cose), alg } };
  return x;
}
/** Only what the file's own signatures prove: Purser's countersignature set aside. */
const unsigned = (b: ProofBundle) => { const x = copy(b) as unknown as Record<string, unknown>; delete x.purser_signature; return x as unknown as ProofBundle; };

describe("a payment signed by the passkey and its post-quantum key", () => {
  it("carries both signatures, and both verify over the same terms, in a paid file and a refused one", async () => {
    expect(hybrid.pq_approval).toMatchObject({ public_key: { format: "cose", alg: -50 } });
    expect(Object.keys(hybrid.pq_approval!).sort()).toEqual(["authenticatorData", "clientDataJSON", "credential_id", "public_key", "signature"]);
    for (const b of [hybrid, refused]) {
      const v = await verdict(b);
      expect(v).toMatchObject({ ok: true, failed: [], approval: { state: "hybrid" } });
      expect(v.pq!.detail).toMatch(/^ML-DSA-87 verifies over the same terms/);
    }
  }, 60_000);

  it("fails with one cent changed: neither signature covers it", async () => {
    const b = unsigned(hybrid);
    b.terms.amount = "1850.01";
    const v = await verdict(b);
    expect(v.ok).toBe(false);
    expect(v.failed).toEqual(expect.arrayContaining(["terms hash", "challenge", "post-quantum signature"]));
  }, 60_000);

  it("fails with the second signature by another key, over other terms, for another site, unverified, or below ML-DSA-65", async () => {
    const good = unsigned(hybrid);
    const otherKey = copy(good);
    otherKey.pq_approval!.public_key = resigned(good).pq_approval!.public_key;
    const itself = copy(good);
    itself.pq_approval = { ...copy(good.assertion), public_key: copy(good.public_key) };
    const extra = copy(good) as unknown as { pq_approval: Record<string, unknown> };
    extra.pq_approval.note = "trust me";
    const cases: [string, unknown][] = [
      ["another key", otherKey], ["other terms", resigned(good, { terms: "ab".repeat(32) })], ["another site", resigned(good, { origin: "https://evil.example" })],
      ["user not verified", resigned(good, { flags: 0x01 })], ["ML-DSA-44", resigned(good, { alg: -48 })], ["the passkey itself", itself], ["an unknown field", extra],
      ["not an object", { ...good, pq_approval: "yes" }], ["null", { ...good, pq_approval: null }],
      ["client data after a byte-order mark", resigned(good, { bytes: (c) => Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), c]) })],
      ["client data with a byte that is not UTF-8", resigned(good, { bytes: (c) => Buffer.from(c.map((x) => (x === 0x7e ? 0xff : x))) })],
    ];
    for (const [what, b] of cases) expect(await verdict(b), what).toMatchObject({ ok: false, failed: ["post-quantum signature"], approval: { state: "failed" } });
  }, 60_000);

  it("taken off, the file no longer passes Purser's signature, and without that it says the passkey signed alone", async () => {
    const off = copy(hybrid);
    delete off.pq_approval;
    if (hybrid.purser_signature) expect(await verdict(off)).toMatchObject({ ok: false, failed: ["purser signature"] });
    expect(await verdict(unsigned(off))).toMatchObject({ ok: true, approval: { state: "passkey-alone", words: expect.stringContaining("signed by the passkey alone") } });
  }, 60_000);

  it("is NOT checked, never a pass, where nothing can check ML-DSA", async () => {
    const r = await verifyProofBundle(unsigned(hybrid), { mlDsaVerify: () => { throw new Error("no ML-DSA here"); } });
    expect(r.checks.find((x) => x.check === "post-quantum signature")).toMatchObject({ ok: false, unchecked: true });
    expect(r).toMatchObject({ complete: false, approval: { state: "unchecked" } });
  });
});

describe("a payment signed by the passkey alone (a device without PRF)", () => {
  it("passes, and the file says so: no post-quantum signature is claimed", async () => {
    expect(alone.pq_approval).toBeUndefined();
    const v = await verdict(alone);
    expect(v).toMatchObject({ ok: true, approval: { state: "passkey-alone" } });
    expect(v.pq).toBeUndefined();
  });
});

describe("/verify's own ML-DSA check", () => {
  it("runs in the site's worker: right for a true signature, false for a changed one, an error for what it cannot check", async () => {
    const { publicKey, secretKey } = ml_dsa87.keygen(new Uint8Array(32).fill(7)), data = new Uint8Array([1, 2, 3]);
    const signature = ml_dsa87.sign(data, secretKey), m = { op: "verify", name: "ML-DSA-87", public_key: publicKey, signature, data };
    expect(await ask(m)).toBe(true);
    expect(await ask({ ...m, data: new Uint8Array([1, 2, 4]) })).toBe(false);
    expect(await ask({ ...m, context: "purser.proof-bundle/v2" })).toBe(false);
    expect(await ask({ ...m, signature: new Uint8Array(3) })).toBe(false);
    await expect(ask({ ...m, name: "ML-DSA-44" })).rejects.toThrow("cannot be checked here");
  });

  it("the page may start only that worker, and still connects to nothing", () => {
    expect(VERIFY_BUNDLE_CSP).toContain("connect-src 'none'");
    expect(VERIFY_BUNDLE_CSP.match(/worker-src [^;]+/g)).toEqual(["worker-src 'self'"]);
    expect(VERIFY_BUNDLE_PAGE).toContain('new Worker("/assets/pq-approval-worker.mjs"');
  });
});
