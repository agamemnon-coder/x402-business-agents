// The A2A Agent Card's post-quantum half (21 Dec 2026, surface review item 3a; cloud/src/cardSignature.ts): beside the
// Ed25519 JWS, a second JWS in the card's `signatures`, ML-DSA-65 (FIPS 204) as RFC 9964 puts it in JOSE (alg
// "ML-DSA-65", a kty "AKP" JWK with "pub", the empty context), over the same canonical card, its key derived from the
// same Worker secret under its own HKDF info. Purser's verifier requires both. Refusals first: a card with either half
// stripped, swapped, made by another key or changed by one character does not verify. Vectors: the key id and the
// signature's SHA-256 for a fixed secret and card, deterministic; and the signature checked by a second, independent
// implementation (OpenSSL through node:crypto) where Node has it.
import { createHash, createPublicKey, verify } from "node:crypto";
import { beforeAll, describe, expect, it } from "vitest";
import { ml_dsa65 } from "@noble/post-quantum/ml-dsa.js";
import { jcs, type Json } from "@metalntwx/metal-pay/mandates";
import { CARD_ML_DSA_INFO, CARD_PQ_ALG, CARD_PQ_SIZES, CARD_SIGNATURE_HEADER, cardSigner, keyIdOf, loadCardPq, signAgentCard, verifyAgentCard, verifyAgentCardHybrid } from "../cloud/src/cardSignature.js";
import { agentCard, discoveryRoutes } from "../cloud/src/discovery.js";
import { mlDsaSpkiDer } from "../src/crypto/pqVerify.js";

const SECRET = "c2VjcmV0LWZvci10aGUtYWdlbnQtY2FyZC1vbmx5LWEtdGVzdA==";
type Sig = { protected: string; signature: string };
type Card = Record<string, unknown> & { signatures?: Sig[]; capabilities?: { extensions: { params: Record<string, unknown> }[] } };
const header = (s: Sig) => JSON.parse(Buffer.from(s.protected, "base64url").toString("utf8")) as Record<string, unknown>;

beforeAll(async () => {
  expect(await loadCardPq()).toBe(true);
});

describe("the card signed twice: Ed25519 and ML-DSA-65 over the same canonical card", () => {
  it("carries the Ed25519 JWS first (as before) and an RFC 9964 ML-DSA-65 JWS second, with its own key", () => {
    const s = cardSigner(SECRET)!;
    expect(s.pq).toBeTruthy();
    const card = agentCard("https://cloud.test", "1.7.0", s) as Card;
    expect(card.signatures).toHaveLength(2);
    const [ed, pq] = card.signatures!;
    expect(header(ed!)).toMatchObject({ alg: "EdDSA", kid: s.keyId });
    expect(header(pq!)).toEqual({ alg: CARD_PQ_ALG, typ: "JOSE", kid: s.pq!.keyId, jwk: { kty: "AKP", alg: "ML-DSA-65", pub: s.pq!.publicKey } });
    expect(Buffer.from(s.pq!.publicKey, "base64url")).toHaveLength(CARD_PQ_SIZES.publicKey);
    expect(Buffer.from(pq!.signature, "base64url")).toHaveLength(CARD_PQ_SIZES.signature);
    expect(s.pq!.keyId).not.toBe(s.keyId);
    expect(s.pq!.keyId).toBe(keyIdOf(s.pq!.publicKey));
    // The signing input is RFC 7515's: protected header "." the canonical card without its signatures; empty context.
    const { signatures: _s, ...body } = card;
    const input = new Uint8Array(Buffer.from(`${pq!.protected}.${Buffer.from(jcs(body as Json), "utf8").toString("base64url")}`));
    expect(ml_dsa65.verify(new Uint8Array(Buffer.from(pq!.signature, "base64url")), input, new Uint8Array(Buffer.from(s.pq!.publicKey, "base64url")))).toBe(true);
    expect(verifyAgentCard(card, s.publicKey)).toBe(true);
    expect(verifyAgentCardHybrid(card, { ed25519: s.publicKey, mlDsa65: s.pq!.publicKey })).toBe(true);
    expect(card.capabilities!.extensions[0]!.params.card_signature).toBe(`signed twice over the same canonical card: JWS (EdDSA, Ed25519), key id ${s.keyId}, and JWS (ML-DSA-65, RFC 9964), key id ${s.pq!.keyId}; Purser's verifier requires both`);
  });

  it("refuses a card with either half stripped, the two swapped, a changed character, or another secret's keys", () => {
    const s = cardSigner(SECRET)!;
    const keys = { ed25519: s.publicKey, mlDsa65: s.pq!.publicKey };
    const card = agentCard("https://cloud.test", "1.7.0", s) as Card;
    const [ed, pq] = card.signatures!;
    expect(verifyAgentCardHybrid({ ...card, signatures: [ed!] }, keys)).toBe(false);
    expect(verifyAgentCardHybrid({ ...card, signatures: [pq!] }, keys)).toBe(false);
    expect(verifyAgentCardHybrid({ ...card, signatures: [pq!, ed!] }, keys)).toBe(false);
    expect(verifyAgentCardHybrid({ ...card, signatures: [ed!, pq!, pq!] }, keys)).toBe(false);
    expect(verifyAgentCardHybrid({ ...card, description: `${String(card.description)}!` }, keys)).toBe(false);
    // The ML-DSA signature with one byte changed; its header naming the Ed25519 alg; its key swapped for another's.
    const flipped = Buffer.from(pq!.signature, "base64url");
    flipped[100] = flipped[100]! ^ 1;
    expect(verifyAgentCardHybrid({ ...card, signatures: [ed!, { ...pq!, signature: flipped.toString("base64url") }] }, keys)).toBe(false);
    const other = cardSigner(`${SECRET}x`)!;
    expect(verifyAgentCardHybrid(card, { ed25519: s.publicKey, mlDsa65: other.pq!.publicKey })).toBe(false);
    expect(verifyAgentCardHybrid(card, { ed25519: other.publicKey, mlDsa65: s.pq!.publicKey })).toBe(false);
    // A card signed by another secret whose JWKs are inside it is still refused: the verifier pins, never trusts the card's keys.
    const forged = agentCard("https://cloud.test", "1.7.0", other) as Card;
    expect(verifyAgentCardHybrid(forged, keys)).toBe(false);
  });

  it("vector: a fixed secret and card give the same key id and the same signature bytes every time (deterministic)", () => {
    const s = cardSigner(SECRET)!;
    const vector = signAgentCard({ protocolVersion: "0.3.0", name: "Purser card vector", url: "https://cloud.test/mcp" }, s) as Card;
    const pqSig = vector.signatures![1]!.signature;
    expect(CARD_ML_DSA_INFO).toBe("agent-card/ml-dsa-65");
    expect({ ed25519_key_id: s.keyId, ml_dsa_65_key_id: s.pq!.keyId, ml_dsa_65_signature_sha256: createHash("sha256").update(Buffer.from(pqSig, "base64url")).digest("hex") }).toMatchInlineSnapshot(`
      {
        "ed25519_key_id": "c0c8756ab6417dd0",
        "ml_dsa_65_key_id": "553b2be4ccbf638e",
        "ml_dsa_65_signature_sha256": "23236e41ea57baf7410e6996792970df90ab887e91754c94854b41723c6f645e",
      }
    `);
    expect(signAgentCard({ protocolVersion: "0.3.0", name: "Purser card vector", url: "https://cloud.test/mcp" }, cardSigner(SECRET)!).signatures[1]!.signature).toBe(pqSig);
  });

  it("is accepted by a second, independent ML-DSA implementation (OpenSSL through node:crypto) where Node has one", () => {
    const s = cardSigner(SECRET)!;
    const card = agentCard("https://cloud.test", "1.7.0", s) as Card;
    const pq = card.signatures![1]!;
    const { signatures: _s, ...body } = card;
    const input = Buffer.from(`${pq.protected}.${Buffer.from(jcs(body as Json), "utf8").toString("base64url")}`);
    let key: ReturnType<typeof createPublicKey>;
    try { key = createPublicKey({ key: Buffer.from(mlDsaSpkiDer(65, new Uint8Array(Buffer.from(s.pq!.publicKey, "base64url")))), format: "der", type: "spki" }); }
    catch { return; } // no native ML-DSA in this Node: noble's verdict above stands alone, as src/crypto/pqVerify.ts says
    expect(verify(null, input, key, Buffer.from(pq.signature, "base64url"))).toBe(true);
    const bad = Buffer.from(pq.signature, "base64url");
    bad[7] = bad[7]! ^ 1;
    expect(verify(null, input, key, bad)).toBe(false);
  });

  it("served: both well-known names carry both signatures when the secret is set; unsigned without it", async () => {
    const routes = discoveryRoutes({ json: (status, body) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } }), openApi: () => ({}) });
    const s = cardSigner(SECRET)!;
    for (const path of ["/.well-known/agent.json", "/.well-known/agent-card.json"]) {
      const r = routes.find((x) => x.path === path)!;
      const signed = await r.run({ env: { origin: "https://cloud.test", version: "1.7.0", agentCardKey: SECRET } });
      expect(signed.headers.get(CARD_SIGNATURE_HEADER)).toBe("signed");
      const card = (await signed.json()) as Card;
      expect(verifyAgentCardHybrid(card, { ed25519: s.publicKey, mlDsa65: s.pq!.publicKey })).toBe(true);
      const plain = await r.run({ env: { origin: "https://cloud.test", version: "1.7.0" } });
      expect(((await plain.json()) as Card).signatures).toBeUndefined();
    }
  });
});
