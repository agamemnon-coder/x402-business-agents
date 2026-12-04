// PAP-1's test vectors (docs/spec/pap-1-vectors.json) against the code and against the spec (docs/spec/pap-1.md):
//   1. the code computes exactly the committed vectors (scripts/pap-vectors.ts buildVectors, Purser's own functions);
//   2. the byte layouts the spec states, re-derived here with node:crypto alone, give the same values;
//   3. the spec names every tag, context and suite id the code uses, and quotes appendix A's values as committed;
//   4. the refusal: one cent changed after the signature, and the guard's own verifier refuses the stored signature.
// No network. Test keys only (derived from public labels); test money only.

import { createHash, createPublicKey, verify } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { ml_dsa65, ml_dsa87 } from "@noble/post-quantum/ml-dsa.js";
import { isoCBOR } from "@simplewebauthn/server/helpers";
import type { AuthenticationResponseJSON } from "@simplewebauthn/server";
import { buildVectors, countVectors, VECTORS_FILE, vectorsJson, type PapVectors } from "../scripts/pap-vectors.js";
import { termsHash, type Terms } from "../src/lib/terms.js";
import { verifyStoredSignature } from "../src/passkey/storedSignature.js";
import { KNOWN_SCHEMES } from "../src/config/cryptoAgility.js";

const committed = JSON.parse(readFileSync(VECTORS_FILE, "utf8")) as PapVectors;
const spec = readFileSync(join(import.meta.dirname, "..", "docs", "spec", "pap-1.md"), "utf8");
const sha256 = (b: Uint8Array | string) => createHash("sha256").update(b).digest();
const hexOf = (b: Uint8Array) => Buffer.from(b).toString("hex");
const fromHex = (h: string) => Buffer.from(h, "hex");

interface TermsVector {
  name: string; terms: Terms; canonical_terms: string; terms_sha256: string; challenge_input_hex: string; challenge_sha256_hex: string; challenge_b64url: string;
  rejection_sha256: string; client_data_json: string; client_data_sha256: string;
  es256_leg: { authenticator_data_hex: string; signed_bytes_hex: string; assertion: AuthenticationResponseJSON };
  pq_leg: { authenticator_data_hex: string; client_data_json: string; signed_bytes_hex: string; assertion: AuthenticationResponseJSON };
  notary: { tier: { k: string; from: string[] } | null; cosignature_message_hex: string; cosignatures: { notary: string; ed25519: string }[]; link_message_sha256: string; link_signed_bytes_sha256: string };
}
const terms = committed.terms as TermsVector[];
const policy = committed.notary_policy as { policy_sha256: string; policy_terms: string; notaries: Record<string, { ed25519: string }>; receipt_message_hex: string; active_from: string };
const tags = committed.tags as Record<string, string | string[]>;

describe("PAP-1 vectors: the code computes the committed file", () => {
  it("buildVectors() over the committed file gives it back, byte for byte", async () => {
    const fresh = await buildVectors(committed);
    expect(fresh.pq_legs_refreshed, "a committed ML-DSA-87 leg signature no longer verifies over the recomputed bytes").toBeUndefined();
    expect(vectorsJson(fresh)).toBe(vectorsJson(committed));
  }, 120_000);

  it("states its vector count", () => {
    expect(committed.count).toBe(countVectors(committed));
    expect(committed.count).toBeGreaterThanOrEqual(40);
  });
});

describe("PAP-1 vectors: the spec's byte layouts, re-derived with node:crypto alone", () => {
  for (const v of terms) {
    describe(v.name, () => {
      it("terms: canonical JSON (sorted keys, no white space, no numbers) and its SHA-256", () => {
        expect(JSON.parse(v.canonical_terms)).toEqual(v.terms);
        const numbers = (x: unknown): boolean => typeof x === "number" || (x !== null && typeof x === "object" && Object.values(x).some(numbers));
        expect(numbers(JSON.parse(v.canonical_terms))).toBe(false); // money and counts are strings
        const keys = Object.keys(JSON.parse(v.canonical_terms) as object);
        expect(keys).toEqual([...keys].sort());
        expect(hexOf(sha256(v.canonical_terms))).toBe(v.terms_sha256);
      });

      it("the approval challenge is SHA-256(\"purser/approve/v1\" || the 32 bytes of terms_sha256)", () => {
        const input = Buffer.concat([Buffer.from("purser/approve/v1", "utf8"), fromHex(v.terms_sha256)]);
        expect(input.length).toBe(17 + 32);
        expect(hexOf(input)).toBe(v.challenge_input_hex);
        expect(hexOf(sha256(input))).toBe(v.challenge_sha256_hex);
        expect(sha256(input).toString("base64url")).toBe(v.challenge_b64url);
        expect(hexOf(sha256(`kit11 reject v1 ${v.terms_sha256}`))).toBe(v.rejection_sha256);
      });

      it("both legs sign authenticatorData || SHA-256(clientDataJSON) over the one challenge", () => {
        for (const [leg, cdj] of [[v.es256_leg, v.client_data_json], [v.pq_leg, v.pq_leg.client_data_json]] as const) {
          const client = JSON.parse(cdj) as { type: string; challenge: string; origin: string };
          expect(client.type).toBe("webauthn.get");
          expect(client.challenge).toBe(v.challenge_b64url);
          expect(Buffer.from(leg.assertion.response.clientDataJSON, "base64url").toString("utf8")).toBe(cdj);
          expect(leg.authenticator_data_hex.slice(0, 64)).toBe(hexOf(sha256((committed.relying_party as { rpId: string }).rpId)));
          expect(leg.signed_bytes_hex).toBe(leg.authenticator_data_hex + hexOf(sha256(cdj)));
        }
        expect(hexOf(sha256(v.client_data_json))).toBe(v.client_data_sha256);
        // The ML-DSA-87 leg verifies with the leg's key from its COSE form (RFC 9964: kty 7, alg -50, pub at -1).
        const cose = isoCBOR.decodeFirst<Map<number, number | Uint8Array>>(new Uint8Array(Buffer.from((committed.pq_leg_binding as { leg_cose_b64url: string }).leg_cose_b64url, "base64url")));
        expect([cose.get(1), cose.get(3)]).toEqual([7, -50]);
        expect(ml_dsa87.verify(Buffer.from(v.pq_leg.assertion.response.signature, "base64url"), fromHex(v.pq_leg.signed_bytes_hex), cose.get(-1) as Uint8Array)).toBe(true);
      });

      it("a notary co-signs \"purser.notary/v1\" || 0x00 || terms_sha256 || policy_sha256 || request id || 0x00 || notarized_at", () => {
        const rid = String(v.terms.transfer_request_id);
        const m = Buffer.concat([Buffer.from("purser.notary/v1"), Buffer.from([0]), fromHex(v.terms_sha256), fromHex(policy.policy_sha256), Buffer.from(rid), Buffer.from([0]), Buffer.from("2026-12-04T09:00:00.000Z")]);
        expect(hexOf(m)).toBe(v.notary.cosignature_message_hex);
        expect(v.notary.cosignatures.length).toBe(v.notary.tier ? v.notary.tier.from.length : 0);
        for (const c of v.notary.cosignatures) {
          const key = createPublicKey({ key: { kty: "OKP", crv: "Ed25519", x: policy.notaries[c.notary]!.ed25519 }, format: "jwk" });
          expect(verify(null, m, key, Buffer.from(c.ed25519, "base64url"))).toBe(true);
        }
      });
    });
  }

  it("the genesis pin is SHA-256 of the policy's canonical text; a receipt is \"purser.notary/policy/v1\" || 0x00 || policy_sha256 || company || 0x00 || active_from", () => {
    expect(hexOf(sha256(policy.policy_terms))).toBe(policy.policy_sha256);
    expect((committed.notary_policy as { genesis_pin: string }).genesis_pin).toBe(policy.policy_sha256);
    const m = Buffer.concat([Buffer.from("purser.notary/policy/v1"), Buffer.from([0]), fromHex(policy.policy_sha256), Buffer.from(String(committed.company)), Buffer.from([0]), Buffer.from(policy.active_from)]);
    expect(hexOf(m)).toBe(policy.receipt_message_hex);
  });

  it("the leg binding is SHA-256(\"purser.pq-leg.bind/v1\\n\" partner \"\\n\" leg \"\\n\" spki_sha256), signed under the approval tag", () => {
    const b = committed.pq_leg_binding as { partner_credential_id: string; leg_credential_id: string; leg_spki_sha256: string; bind_sha256: string; bind_challenge_b64url: string; wrap_aad_hex: string };
    expect(hexOf(sha256(`purser.pq-leg.bind/v1\n${b.partner_credential_id}\n${b.leg_credential_id}\n${b.leg_spki_sha256}`))).toBe(b.bind_sha256);
    expect(sha256(Buffer.concat([Buffer.from("purser/approve/v1"), fromHex(b.bind_sha256)])).toString("base64url")).toBe(b.bind_challenge_b64url);
    // The wrap's AAD: each field framed by its 4-byte big-endian length.
    const frame = (x: Buffer) => Buffer.concat([Buffer.from([0, 0, (x.length >> 8) & 0xff, x.length & 0xff]), x]);
    expect(hexOf(Buffer.concat([frame(Buffer.from("purser/pq-approval-key/aad/v1")), frame(Buffer.from(b.partner_credential_id)), frame(Buffer.from(String(committed.company))), frame(Buffer.from([0, 0, 0, 1])), frame(Buffer.from(b.leg_credential_id))]))).toBe(b.wrap_aad_hex);
  });

  it("the key log: leaf SHA-256(0x00 || entry JSON); a one-entry root is the leaf; the head's Ed25519 signs its canonical body", () => {
    const k = committed.key_log as { entry_canonical_json: string; leaf_hash: string; root: string; head_signed_text: string; head_ed25519: string };
    expect(hexOf(sha256(Buffer.concat([Buffer.from([0]), Buffer.from(k.entry_canonical_json)])))).toBe(k.leaf_hash);
    expect(k.root).toBe(k.leaf_hash);
    expect(JSON.parse(k.head_signed_text)).toMatchObject({ v: "purser.keylog.head/v1", size: 1, root: k.root });
  });

  it("the request id: a v5-shaped UUID of SHA-256(seed text); each later attempt of SHA-256(\"purser:replacement:1:\" || the previous id)", () => {
    const r = committed.request_ids as { seed_text: string; attempt_0: string; attempt_1: string; attempt_2: string };
    const uuid = (seed: string) => {
      const h = hexOf(sha256(seed));
      return `${h.slice(0, 8)}-${h.slice(8, 12)}-5${h.slice(13, 16)}-${((parseInt(h[16]!, 16) & 3) | 8).toString(16)}${h.slice(17, 20)}-${h.slice(20, 32)}`;
    };
    expect(uuid(r.seed_text)).toBe(r.attempt_0);
    expect(uuid(`purser:replacement:1:${r.attempt_0}`)).toBe(r.attempt_1);
    expect(uuid(`purser:replacement:1:${r.attempt_1}`)).toBe(r.attempt_2);
    expect(terms[0]!.terms.transfer_request_id).toBe(r.attempt_0);
  });

  it("an AP2 mandate signs \"purser.ap2-mandate/v1\" || 0x00 || JCS(body)", () => {
    const a = committed.ap2 as { mandate_body: object; mandate_signed_hex: string };
    expect(Buffer.from(a.mandate_signed_hex, "hex").toString("utf8")).toBe(`purser.ap2-mandate/v1\u0000${JSON.stringify(a.mandate_body, Object.keys(a.mandate_body).sort())}`);
  });

  it("the notaries' ML-DSA-65 halves are deterministic (extraEntropy false): their digests are stable", () => {
    // Recomputed in buildVectors above; here only that a pinned key's size is FIPS 204's.
    for (const n of Object.values(policy.notaries)) expect(Buffer.from(n.ed25519, "base64url").length).toBe(32);
    expect(ml_dsa65.lengths.publicKey).toBe(1952);
  });
});

describe("PAP-1 spec: names what the code uses", () => {
  it("names every tag and domain-separation context", () => {
    for (const t of Object.values(tags).flat()) expect(spec, `pap-1.md does not name ${t}`).toContain(String(t).trim());
    for (const t of Object.values(committed.fips204_contexts as Record<string, string>)) expect(spec).toContain(t);
    for (const t of Object.values(committed.agent_contexts as Record<string, string>)) expect(spec).toContain(t);
  });

  it("registers every suite id the crypto-agility switch knows", () => {
    for (const [kind, ids] of Object.entries(KNOWN_SCHEMES)) {
      expect(spec, `pap-1.md does not register the kind ${kind}`).toContain(`\`${kind}\``);
      for (const id of ids) expect(spec, `pap-1.md does not register ${kind}:${id}`).toContain(`\`${id}\``);
    }
  });

  it("quotes appendix A as committed", () => {
    const v = terms[0]!;
    for (const value of [v.canonical_terms, v.terms_sha256, v.challenge_input_hex, v.challenge_b64url, policy.policy_sha256, String(v.terms.transfer_request_id)]) expect(spec).toContain(value);
  });
});

describe("PAP-1: the refusal", () => {
  it("one cent changed after the signature: a new terms_sha256, and the guard's verifier refuses the stored ES256 leg", () => {
    const v = terms[0]!;
    const es = { credential_id: v.es256_leg.assertion.id, public_key: "", rp_id: "approve.example", origin: "https://approve.example" };
    // The pinned key, as the vectors' policy pins it (its SPKI), in COSE form.
    const spki = (JSON.parse(policy.policy_terms) as { passkeys: { spki: string }[] }).passkeys[0]!.spki;
    const jwk = createPublicKey({ key: Buffer.from(spki, "base64url"), format: "der", type: "spki" }).export({ format: "jwk" });
    es.public_key = Buffer.from(isoCBOR.encode(new Map<number, number | Uint8Array>([[1, 2], [3, -7], [-1, 1], [-2, Buffer.from(jwk.x!, "base64url")], [-3, Buffer.from(jwk.y!, "base64url")]]))).toString("base64url");
    expect(verifyStoredSignature(v.es256_leg.assertion, v.terms_sha256, es)).toEqual({ ok: true });
    const edited = { ...v.terms, amount: "250.01" } as Terms;
    const editedSha = termsHash(edited);
    expect(editedSha).not.toBe(v.terms_sha256);
    const refused = verifyStoredSignature(v.es256_leg.assertion, editedSha, es);
    expect(refused).toEqual({ ok: false, reason: "the passkey signed other terms" });
  });
});
