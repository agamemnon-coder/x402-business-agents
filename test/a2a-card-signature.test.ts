// The A2A Agent Card, signed (AI-governance review, v1.7.0; A2A 0.3 AgentCard.signatures): a JWS over the card in its
// canonical JSON form (RFC 8785, the signatures field left out), EdDSA with an Ed25519 key derived from the Worker
// secret PURSER_CLOUD_CARD_KEY the way the checkpoint key is (HKDF-SHA256 over the secret). Without the secret the card
// is served unsigned and says so, in the card and in a header. A changed card no longer verifies.
import { createPublicKey, verify } from "node:crypto";
import { describe, expect, it } from "vitest";
import { jcs, type Json } from "@metalntwx/metal-pay/mandates";
import { CARD_SECRET, CARD_SIGNATURE_HEADER, cardSigner, keyIdOf, rawPublicKey, verifyAgentCard } from "../cloud/src/cardSignature.js";
import * as checkpoint from "../src/audit/checkpoint.js";
import { agentCard, discoveryRoutes } from "../cloud/src/discovery.js";

const SECRET = "c2VjcmV0LWZvci10aGUtYWdlbnQtY2FyZC1vbmx5LWEtdGVzdA==";
type Card = Record<string, unknown> & { signatures?: { protected: string; signature: string }[]; capabilities: { extensions: { params: Record<string, unknown> }[] } };

describe("the A2A Agent Card's signature", () => {
  it("is a JWS (EdDSA) over the canonical card without its signatures, with the key id in the protected header", () => {
    const signer = cardSigner(SECRET)!;
    expect(signer.keyId).toMatch(/^[0-9a-f]{16}$/);
    const card = agentCard("https://cloud.test", "1.7.0", signer) as Card;
    expect(card.signatures).toHaveLength(1);
    const sig = card.signatures![0]!;
    const header = JSON.parse(Buffer.from(sig.protected, "base64url").toString("utf8")) as Record<string, unknown>;
    expect(header).toMatchObject({ alg: "EdDSA", typ: "JOSE", kid: signer.keyId, jwk: { kty: "OKP", crv: "Ed25519", x: signer.publicKey } });
    const { signatures: _s, ...body } = card;
    const input = `${sig.protected}.${Buffer.from(jcs(body as Json), "utf8").toString("base64url")}`;
    const pub = createPublicKey({ key: { kty: "OKP", crv: "Ed25519", x: signer.publicKey }, format: "jwk" });
    expect(verify(null, Buffer.from(input), pub, Buffer.from(sig.signature, "base64url"))).toBe(true);
    expect(verifyAgentCard(card, signer.publicKey)).toBe(true);
    expect(card.capabilities.extensions[0]!.params.card_signature).toBe(`signed: JWS (EdDSA, Ed25519), key id ${signer.keyId}`);
    // One changed word and it no longer verifies; nor with another key.
    expect(verifyAgentCard({ ...card, description: `${String(card.description)}!` }, signer.publicKey)).toBe(false);
    expect(verifyAgentCard(card, cardSigner(`${SECRET}x`)!.publicKey)).toBe(false);
  });

  it("names its key as the checkpoints name theirs (the same key id and raw public key)", () => {
    const s = cardSigner(SECRET)!;
    expect(rawPublicKey(s.key)).toBe(checkpoint.rawPublicKey(s.key));
    expect(keyIdOf(s.publicKey)).toBe(checkpoint.keyIdOf(s.publicKey));
  });

  it("is absent without the secret, or with one too short to be a key: the card says it is unsigned", () => {
    for (const s of [undefined, "", "short"]) {
      expect(cardSigner(s)).toBeNull();
      const card = agentCard("https://cloud.test", "1.7.0", null) as Card;
      expect(card.signatures).toBeUndefined();
      expect(card.capabilities.extensions[0]!.params.card_signature).toBe(`unsigned: ${CARD_SECRET} is not set on this deployment`);
    }
  });

  it("is served at both well-known names, with a header that says signed or unsigned", async () => {
    const routes = discoveryRoutes({ json: (status, body) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } }), openApi: () => ({}) });
    for (const path of ["/.well-known/agent.json", "/.well-known/agent-card.json"]) {
      const r = routes.find((x) => x.path === path)!;
      const signed = await r.run({ env: { origin: "https://cloud.test", version: "1.7.0", agentCardKey: SECRET } });
      expect(signed.headers.get(CARD_SIGNATURE_HEADER)).toBe("signed");
      expect(verifyAgentCard(await signed.json() as Card, cardSigner(SECRET)!.publicKey)).toBe(true);
      const plain = await r.run({ env: { origin: "https://cloud.test", version: "1.7.0" } });
      expect(plain.headers.get(CARD_SIGNATURE_HEADER)).toBe("unsigned");
      expect((await plain.json() as Card).signatures).toBeUndefined();
    }
  });
});
