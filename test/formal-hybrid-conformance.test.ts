// The models of Purser's two hybrids and the code cannot drift apart silently (P03-034, docs/evidence/formal-model.md).
// formal/vectors/hybrid.json is what formal/HybridGuard.tla decides, as TLC printed it for formal/HybridVectors.tla; here
// every vector is replayed against the REAL code:
//   derive  the shared secret of X-Wing, and of X-Wing with a second family (FrodoKEM), recomputed here from the legs'
//           own secrets with node:crypto, some of them unknown: it is the key only when every one is known;
//   open    a sealed envelope with one thing changed, among them X25519's ciphertext in other bytes for the SAME secret;
//   bind    finishPqLeg (src/passkey/pqLeg.ts): a post-quantum leg bound to an approval passkey, or refused.
// Breaks if a file's key can be had without one of its legs, if a changed envelope opens, or if a leg binds where the model
// says no.
import { createHash, createHmac } from "node:crypto";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { x25519 } from "@noble/curves/ed25519.js";
import { ml_kem768 } from "@noble/post-quantum/ml-kem.js";
import { beforeAll, describe, expect, it } from "vitest";
import { openWithRecipient, parseEnvelope, MAGIC, sealToRecipient, type RecipientSecret } from "../src/crypto/pqenc/envelope.js";
import { FRODOKEM_976_SHAKE } from "../src/crypto/pqenc/frodokem.js";
import { generateRecipient } from "../src/crypto/pqenc/keys.js";
import { loadXWing, X_WING } from "../src/crypto/pqenc/kems.js";
import { resolveSuite, SUITE_X_WING, SUITE_X_WING_FRODO } from "../src/crypto/pqenc/suites.js";
import { openDb, type DB } from "../src/db/open.js";
import { confirmPasskey, fingerprintOf, openEnrolment } from "../src/passkey/ledger.js";
import { activeLegs, finishPqLeg, pqBindHash, pqRequired, startPqLeg } from "../src/passkey/pqLeg.js";
import { confirmLegRecovery, requestLegRecovery } from "../src/passkey/pqLegRecovery.js";
import { revokeLegsOfPasskey } from "../src/passkey/pqLegRevoke.js";
import { processRegistration, type InboxItem } from "../src/passkey/process.js";
import { challengeFor } from "../src/passkey/webauthn.js";
import { FakeAuthenticator } from "../src/redteam/authenticator.js";
import { SoftLeg } from "./support/pqLeg.js";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
interface V<T> { group: string; view: T; pass: boolean; refusal: string }
type Leg = "m" | "x" | "s";
type Suite = "one" | "two";
const file = JSON.parse(readFileSync(join(ROOT, "formal/vectors/hybrid.json"), "utf8")) as { guard_sha256: string; groups: Record<string, { vectors: number; pass: number }>; vectors: V<unknown>[] };
const group = <T>(g: string) => file.vectors.filter((v) => v.group === g) as V<T>[];

const SUITE_OF: Record<Suite, string> = { one: SUITE_X_WING, two: SUITE_X_WING_FRODO };
/** The experimental second family is off by default: allowed here, as the owner would. */
const O = { allowedSuites: [SUITE_X_WING, SUITE_X_WING_FRODO] };
const CT_M = 1088, CT_X = 32, XWING_CT = CT_M + CT_X, XWING_PK = 1216, XWING_SK = 32;
const cat = (...b: Uint8Array[]) => Buffer.concat(b);

/** X25519's own keys inside an X-Wing secret (draft-connolly-cfrg-xwing-kem-11, section 5.2). */
function legsOfSeed(seed: Uint8Array) {
  const expanded = createHash("shake256", { outputLength: 96 }).update(seed).digest();
  return { mlkem: ml_kem768.keygen(new Uint8Array(expanded.subarray(0, 64))), skX: new Uint8Array(expanded.subarray(64, 96)) };
}
/** The key of an encapsulation, computed here from the legs' secrets; a leg not in `known` is a guess (zeroes). */
function keyFrom(suite: Suite, r: RecipientSecret, enc: Uint8Array, known: readonly Leg[]): Buffer {
  const { mlkem, skX } = legsOfSeed(r.secretKey.subarray(0, XWING_SK)), guess = Buffer.alloc(32);
  const ctX = enc.subarray(CT_M, XWING_CT), pkX = x25519.getPublicKey(skX);
  const ssM = known.includes("m") ? ml_kem768.decapsulate(enc.subarray(0, CT_M), mlkem.secretKey) : guess;
  const ssX = known.includes("x") ? x25519.getSharedSecret(skX, ctX) : guess;
  const xwing = createHash("sha3-256").update(ssM).update(ssX).update(ctX).update(pkX).update("\\.//^\\").digest();
  if (suite === "one") return xwing;
  const e1 = enc.subarray(0, XWING_CT), e2 = enc.subarray(XWING_CT), pk1 = r.publicKey.subarray(0, XWING_PK), pk2 = r.publicKey.subarray(XWING_PK);
  const real = FRODOKEM_976_SHAKE.decap(e2, r.secretKey.subarray(XWING_SK), pk2), ss2 = known.includes("s") ? real : Buffer.alloc(real.length);
  // RFC 9180 LabeledExtract, written out: HMAC(32 zero bytes, "HPKE-v1" || suite || label || secrets, ciphertexts, keys).
  return createHmac("sha256", Buffer.alloc(32)).update("HPKE-v1").update(`purser.pqenc/kem/x-wing+${FRODOKEM_976_SHAKE.id}/v1`).update("two_family_shared_secret").update(cat(xwing, ss2, e1, e2, pk1, pk2)).digest();
}

describe("the models of the two hybrids and the real code decide alike (formal/vectors/hybrid.json)", () => {
  beforeAll(async () => { expect(await loadXWing()).toBe(true); });

  it("the vectors are the model's operators', each group with both verdicts", () => {
    expect(file.guard_sha256).toBe(createHash("sha256").update(readFileSync(join(ROOT, "formal/HybridGuard.tla"))).digest("hex"));
    expect(Object.keys(file.groups).sort()).toEqual(["bind", "derive", "open"]);
    for (const [g, n] of Object.entries(file.groups)) expect([g, group(g).length === n.vectors && n.pass > 0 && n.pass < n.vectors]).toEqual([g, true]);
  });

  it(`a sealed file's key takes every leg's secret (${group("derive").length} vectors)`, () => {
    for (const suite of ["one", "two"] as const) {
      const r = generateRecipient(SUITE_OF[suite], O), kem = resolveSuite(SUITE_OF[suite], O);
      if (kem.kind !== "kem" || "async" in kem.kem) throw new Error("a synchronous KEM");
      const { enc, sharedSecret } = kem.kem.encap(r.publicKey, new Uint8Array(kem.kem.encapRandomBytes).fill(9));
      for (const v of group<{ suite: Suite; known: Leg[] }>("derive").filter((x) => x.view.suite === suite)) {
        expect({ view: v.view, isTheKey: keyFrom(suite, r, enc, v.view.known).equals(Buffer.from(sharedSecret)) }).toEqual({ view: v.view, isTheKey: v.pass });
      }
    }
  }, 60_000);

  it(`only the envelope as it was sealed opens (${group("open").length} vectors), also when X25519's ciphertext is other bytes for the same secret`, () => {
    for (const suite of ["one", "two"] as const) {
      const r = generateRecipient(SUITE_OF[suite], O), expectOf = { tenant: "t_north", purpose: "evidence" as const };
      const plaintext = new TextEncoder().encode("the evidence of one month");
      const sealed = sealToRecipient({ plaintext, tenant: "t_north", purpose: "evidence", contentType: "application/json" }, r, O);
      const p = parseEnvelope(sealed);
      const rewritten = (change: (h: typeof p.header, ct: Buffer[]) => void): Uint8Array => {
        const h = structuredClone(p.header), ct = h.enc.map((e) => Buffer.from(e.value, "base64url"));
        change(h, ct);
        h.enc = h.enc.map((e, i) => ({ kem: e.kem, value: ct[i]!.toString("base64url") }));
        const header = Buffer.from(JSON.stringify(h)), len = Buffer.alloc(4);
        len.writeUInt32BE(header.length);
        return cat(MAGIC, len, header, p.body);
      };
      const changes: Record<string, () => Uint8Array> = {
        none: () => rewritten(() => undefined),
        ct_m: () => rewritten((_h, ct) => { ct[0]![5]! ^= 1; }),
        ct_x: () => rewritten((_h, ct) => { ct[0]![CT_M]! ^= 1; }),
        ct_x_twin: () => rewritten((_h, ct) => {
          const { skX } = legsOfSeed(r.secretKey.subarray(0, XWING_SK)), own = Buffer.from(x25519.getSharedSecret(skX, ct[0]!.subarray(CT_M, XWING_CT)));
          // RFC 7748: the top bit of the last byte is ignored. The same shared secret, another ciphertext.
          ct[0]![XWING_CT - 1]! ^= 0x80;
          expect(Buffer.from(x25519.getSharedSecret(skX, ct[0]!.subarray(CT_M, XWING_CT))).equals(own)).toBe(true);
          expect(Buffer.from(X_WING.decap(ct[0]!, r.secretKey.subarray(0, XWING_SK), r.publicKey.subarray(0, XWING_PK)))
            .equals(Buffer.from(X_WING.decap(Buffer.from(p.header.enc[0]!.value, "base64url"), r.secretKey.subarray(0, XWING_SK), r.publicKey.subarray(0, XWING_PK))))).toBe(false);
        }),
        ct_s: () => rewritten((_h, ct) => { ct[1]![5]! ^= 1; }),
        tenant: () => rewritten((h) => { h.tenant = "t_south"; }),
        to_one: () => rewritten((h, ct) => { h.suite = SUITE_X_WING; h.enc.pop(); ct.pop(); h.recipient.kems = ["x-wing"]; }),
      };
      for (const v of group<{ suite: Suite; change: string }>("open").filter((x) => x.view.suite === suite)) {
        const bytes = changes[v.view.change]!();
        // Asked as whoever the changed header names: the header's own check never saves a changed envelope.
        const open = () => openWithRecipient(bytes, r, { ...expectOf, tenant: v.view.change === "tenant" ? "t_south" : "t_north" }, O).plaintext;
        if (v.pass) expect(Buffer.from(open()).equals(Buffer.from(plaintext))).toBe(true);
        else expect(open, JSON.stringify(v.view)).toThrow(/decrypt_failed|bad_key|wrong_recipient|downgrade/);
      }
    }
  }, 120_000);

  const RP = "hybrid.example.workers.dev", C = { origin: `https://${RP}`, rpId: RP };
  const T = new Date("2026-12-04T10:00:00Z"), HOUR = 3_600_000;
  let tickets = 0;
  interface Person { hw: FakeAuthenticator; counter: number }
  async function person(db: DB, label: string): Promise<Person> {
    const hw = new FakeAuthenticator(), first = !db.prepare("SELECT 1 FROM passkeys").get();
    const { window, code } = openEnrolment(db, first ? C : { ...C, addPerson: label }, T);
    const item: InboxItem = { ticket: `hy-${++tickets}`, kind: "registration", proposal_id: null, body: JSON.stringify({ code, credential: hw.register({ challenge: window.challenge, ...C }) }), received_at: T.toISOString() };
    await processRegistration(db, item, { label }, T);
    confirmPasskey(db, fingerprintOf(hw.spkiSha256), T);
    return { hw, counter: 0 };
  }
  async function bind(db: DB, p: Person, leg: SoftLeg, o: { passkey?: boolean; leg?: boolean; vouch?: { by: SoftLeg; as?: string } } = {}) {
    const w = startPqLeg(db, { partner: p.hw.credentialId, ...C }, T), credential = await leg.register({ challenge: w.challenge, ...C });
    const ch = challengeFor(pqBindHash(p.hw.credentialId, leg.id, leg.spkiSha256)), other = challengeFor(pqBindHash(p.hw.credentialId, "another-leg-0001", leg.spkiSha256));
    const vouch = o.vouch ? await o.vouch.by.sign({ challenge: ch, ...C }) : undefined;
    return finishPqLeg(db, { partner: p.hw.credentialId, credential,
      partner_binding: p.hw.sign({ challenge: o.passkey === false ? other : ch, ...C, counter: ++p.counter }), pq_binding: await leg.sign({ challenge: o.leg === false ? other : ch, ...C }),
      ...(vouch ? { vouch: o.vouch!.as ? { ...vouch, id: o.vouch!.as, rawId: o.vouch!.as } : vouch } : {}) }, T);
  }

  it(`a post-quantum leg binds exactly when the model says so (${group("bind").length} vectors)`, async () => {
    interface B { passkey: boolean; leg: boolean; own: boolean; others: boolean; required: boolean; vouch: "none" | "own" | "other" | "forged"; recovery: boolean }
    for (const { view: v, pass } of group<B>("bind")) {
      const db = openDb(":memory:"), max = await person(db, "max"), anna = await person(db, "anna");
      const mine = new SoftLeg(), hers = new SoftLeg();
      const ok = (r: { ok: boolean }) => { if (!r.ok) throw new Error(JSON.stringify(r)); };
      if (v.others || v.required) ok(await bind(db, anna, hers));
      if (v.own) ok(await bind(db, max, mine, { vouch: { by: hers } }));
      // Without it her leg goes again: the company still requires one, and nobody is left to vouch.
      if (v.required && !v.others) revokeLegsOfPasskey(db, anna.hw.credentialId, "own", T);
      expect({ required: pqRequired(db), legs: activeLegs(db).map((l) => l.credential_id).sort() }).toEqual({ required: v.required, legs: [...(v.own ? [mine.id] : []), ...(v.others ? [hers.id] : [])].sort() });
      if (v.recovery) {
        const at = new Date(T.getTime() - 73 * HOUR), r = requestLegRecovery(db, { partner: max.hw.credentialId, by: "max", reason: "the laptop holding the post-quantum key was stolen" }, "human", at);
        for (const p of [max, anna]) confirmLegRecovery(db, { recoveryId: r.recovery_id, response: p.hw.sign({ challenge: r.challenge, ...C, counter: ++p.counter }) }, "human", at);
      }
      const next = new SoftLeg(), named = v.own ? mine.id : hers.id;
      const got = await bind(db, max, next, { passkey: v.passkey, leg: v.leg,
        ...(v.vouch === "own" ? { vouch: { by: mine } } : v.vouch === "other" ? { vouch: { by: hers } } : v.vouch === "forged" ? { vouch: { by: new SoftLeg(), as: named } } : {}) });
      expect({ view: v, binds: got.ok, why: got.ok ? null : got.reason }).toEqual({ view: v, binds: pass, why: got.ok ? null : got.reason });
      expect(activeLegs(db).some((l) => l.credential_id === next.id)).toBe(pass);
      db.close();
    }
  }, 300_000);
});
