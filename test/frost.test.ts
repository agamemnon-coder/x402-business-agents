// FROST(Ed25519, SHA-512) (src/crypto/frost/frost.ts, docs/security/key-custody.md): RFC 9591 Appendix E.1, byte for
// byte; the aggregate is a standard Ed25519 signature (noble's verifier and node:crypto's both accept it); and the
// refusals: a forged share named, fewer than t refused, a commitment list that differs between signers refused, a nonce
// used twice or for another message refused.
import { createPublicKey, generateKeyPairSync, verify as nodeVerify } from "node:crypto";
import { ed25519 } from "@noble/curves/ed25519.js";
import { describe, expect, it } from "vitest";
import {
  aggregate, bindingFactorInput, combineShares, commit, commitmentId, computeBindingFactors, deriveGroupInfo, deserializeElement, ed25519SeedScalar, FrostError,
  fromHex, H3, serializeScalar, sign, SigningNonces, toHex, trustedDealerKeygen, verifySignatureShare, type KeyShare, type SignatureShare, type SigningPackage,
} from "../src/crypto/frost/frost.js";
import { dkgPart1, dkgPart2, dkgPart3 } from "../src/crypto/frost/dkg.js";

/** RFC 9591 Appendix E.1, FROST(Ed25519, SHA-512), copied from https://www.rfc-editor.org/rfc/rfc9591.txt. */
const E1 = {
  min: 2, max: 3, participants: [1, 3],
  groupSecretKey: "7b1c33d3f5291d85de664833beb1ad469f7fb6025a0ec78b3a790c6e13a98304",
  groupPublicKey: "15d21ccd7ee42959562fc8aa63224c8851fb3ec85a3faf66040d380fb9738673",
  message: "74657374",
  coefficient1: "178199860edd8c62f5212ee91eff1295d0d670ab4ed4506866bae57e7030b204",
  shares: {
    1: "929dcc590407aae7d388761cddb0c0db6f5627aea8e217f4a033f2ec83d93509",
    2: "a91e66e012e4364ac9aaa405fcafd370402d9859f7b6685c07eed76bf409e80d",
    3: "d3cb090a075eb154e82fdb4b3cb507f110040905468bb9c46da8bdea643a9a02",
  } as Record<number, string>,
  round1: {
    1: {
      hidingRandomness: "0fd2e39e111cdc266f6c0f4d0fd45c947761f1f5d3cb583dfcb9bbaf8d4c9fec",
      bindingRandomness: "69cd85f631d5f7f2721ed5e40519b1366f340a87c2f6856363dbdcda348a7501",
      hidingNonce: "812d6104142944d5a55924de6d49940956206909f2acaeedecda2b726e630407",
      bindingNonce: "b1110165fc2334149750b28dd813a39244f315cff14d4e89e6142f262ed83301",
      hidingCommitment: "b5aa8ab305882a6fc69cbee9327e5a45e54c08af61ae77cb8207be3d2ce13de3",
      bindingCommitment: "67e98ab55aa310c3120418e5050c9cf76cf387cb20ac9e4b6fdb6f82a469f932",
      bindingFactorInput: "15d21ccd7ee42959562fc8aa63224c8851fb3ec85a3faf66040d380fb9738673504df914fa965023fb75c25ded4bb260f417de6d32e5c442c6ba313791cc9a4948d6273e8d3511f93348ea7a708a9b862bc73ba2a79cfdfe07729a193751cbc973af46d8ac3440e518d4ce440a0e7d4ad5f62ca8940f32de6d8dc00fc12c660b817d587d82f856d277ce6473cae6d2f5763f7da2e8b4d799a3f3e725d4522ec70100000000000000000000000000000000000000000000000000000000000000",
      bindingFactor: "f2cb9d7dd9beff688da6fcc83fa89046b3479417f47f55600b106760eb3b5603",
    },
    3: {
      hidingRandomness: "86d64a260059e495d0fb4fcc17ea3da7452391baa494d4b00321098ed2a0062f",
      bindingRandomness: "13e6b25afb2eba51716a9a7d44130c0dbae0004a9ef8d7b5550c8a0e07c61775",
      hidingNonce: "c256de65476204095ebdc01bd11dc10e57b36bc96284595b8215222374f99c0e",
      bindingNonce: "243d71944d929063bc51205714ae3c2218bd3451d0214dfb5aeec2a90c35180d",
      hidingCommitment: "cfbdb165bd8aad6eb79deb8d287bcc0ab6658ae57fdcc98ed12c0669e90aec91",
      bindingCommitment: "7487bc41a6e712eea2f2af24681b58b1cf1da278ea11fe4e8b78398965f13552",
      bindingFactorInput: "15d21ccd7ee42959562fc8aa63224c8851fb3ec85a3faf66040d380fb9738673504df914fa965023fb75c25ded4bb260f417de6d32e5c442c6ba313791cc9a4948d6273e8d3511f93348ea7a708a9b862bc73ba2a79cfdfe07729a193751cbc973af46d8ac3440e518d4ce440a0e7d4ad5f62ca8940f32de6d8dc00fc12c660b817d587d82f856d277ce6473cae6d2f5763f7da2e8b4d799a3f3e725d4522ec70300000000000000000000000000000000000000000000000000000000000000",
      bindingFactor: "b087686bf35a13f3dc78e780a34b0fe8a77fef1b9938c563f5573d71d8d7890f",
    },
  } as Record<number, Record<string, string>>,
  sigShares: {
    1: "001719ab5a53ee1a12095cd088fd149702c0720ce5fd2f29dbecf24b7281b603",
    3: "bd86125de990acc5e1f13781d8e32c03a9bbd4c53539bbc106058bfd14326007",
  } as Record<number, string>,
  sig: "36282629c383bb820a88b71cae937d41f2f2adfcc3d02e55507e2fb9e2dd3cbebd9d2b0844e49ae0f3fa935161e1419aab7b47d21a37ebeae1f17d4987b3160b",
};

const SPKI_ED25519 = Buffer.from("302a300506032b6570032100", "hex");
const nodeVerifies = (sig: Uint8Array, msg: Uint8Array, pub: Uint8Array) =>
  nodeVerify(null, msg, createPublicKey({ key: Buffer.concat([SPKI_ED25519, pub]), format: "der", type: "spki" }), sig);

function e1Dealer() {
  return trustedDealerKeygen({ min: E1.min, max: E1.max, secret: fromHex(E1.groupSecretKey, 32), coefficients: [fromHex(E1.coefficient1, 32)], labels: ["CFO", "director", "safe"] });
}

/** A full signing run among `ids`, with fresh randomness. */
function run(shares: KeyShare[], ids: number[], message: Uint8Array) {
  const signers = ids.map((id) => shares.find((s) => s.id === id)!);
  const nonces = signers.map((s) => commit(s, message));
  const pkg: SigningPackage = { groupPublicKey: signers[0]!.group.groupPublicKey, message, commitments: nonces.map((n) => n.commitment) };
  const sigShares = signers.map((s, i) => sign(s, nonces[i]!, pkg));
  return { pkg, nonces, sigShares, sig: aggregate(signers[0]!.group, pkg, sigShares) };
}

function refusal(fn: () => unknown): FrostError {
  try { fn(); } catch (e) { if (e instanceof FrostError) return e; throw e; }
  throw new Error("expected a refusal");
}

describe("RFC 9591 Appendix E.1, FROST(Ed25519, SHA-512), byte for byte", () => {
  const { shares, group } = e1Dealer();
  const msg = fromHex(E1.message);

  it("the trusted dealer: group public key and every participant's share", () => {
    expect(toHex(group.groupPublicKey)).toBe(E1.groupPublicKey);
    for (const s of shares) expect(toHex(s.secret)).toBe(E1.shares[s.id]);
    expect(toHex(ed25519.getPublicKey(fromHex(E1.groupSecretKey)))).not.toBe(E1.groupPublicKey); // a scalar, not an RFC 8032 seed
    expect(toHex(combineShares([shares[0]!, shares[2]!], 2))).toBe(E1.groupSecretKey);
  });

  it("round one: nonces from the fixed randomness, commitments, binding factor inputs and binding factors", () => {
    const nonces = E1.participants.map((id) => {
      const r = E1.round1[id]!;
      const share = shares.find((s) => s.id === id)!;
      expect(toHex(serializeScalar(H3(new Uint8Array([...fromHex(r.hidingRandomness!), ...share.secret]))))).toBe(r.hidingNonce);
      const n = commit(share, msg, [fromHex(r.hidingRandomness!), fromHex(r.bindingRandomness!)]);
      expect(n.exportSecret()).toEqual({ hiding: fromHex(r.hidingNonce!), binding: fromHex(r.bindingNonce!) });
      expect(toHex(n.commitment.hiding)).toBe(r.hidingCommitment);
      expect(toHex(n.commitment.binding)).toBe(r.bindingCommitment);
      return n;
    });
    const list = nonces.map((n) => n.commitment);
    const rho = computeBindingFactors(group.groupPublicKey, list, msg);
    for (const id of E1.participants) {
      expect(toHex(bindingFactorInput(group.groupPublicKey, list, msg, id))).toBe(E1.round1[id]!.bindingFactorInput);
      expect(toHex(serializeScalar(rho.get(id)!))).toBe(E1.round1[id]!.bindingFactor);
    }
  });

  it("round two: each signature share, and the aggregate signature", () => {
    const nonces = E1.participants.map((id) => commit(shares.find((s) => s.id === id)!, msg, [fromHex(E1.round1[id]!.hidingRandomness!), fromHex(E1.round1[id]!.bindingRandomness!)]));
    const pkg: SigningPackage = { groupPublicKey: group.groupPublicKey, message: msg, commitments: nonces.map((n) => n.commitment) };
    const sigShares = E1.participants.map((id, i) => sign(shares.find((s) => s.id === id)!, nonces[i]!, pkg));
    for (const s of sigShares) expect(toHex(s.share)).toBe(E1.sigShares[s.id]);
    const sig = aggregate(group, pkg, sigShares);
    expect(toHex(sig)).toBe(E1.sig);
  });

  it("the RFC's signature is a standard Ed25519 signature: noble's and node:crypto's verifiers accept it", () => {
    const sig = fromHex(E1.sig), pub = fromHex(E1.groupPublicKey);
    expect(ed25519.verify(sig, msg, pub)).toBe(true);
    expect(ed25519.verify(sig, msg, pub, { zip215: false })).toBe(true);
    expect(nodeVerifies(sig, msg, pub)).toBe(true);
    expect(nodeVerifies(sig, new TextEncoder().encode("tesT"), pub)).toBe(false);
  });
});

describe("a 2-of-3 group signs standard Ed25519 signatures", { timeout: 30_000 }, () => {
  const { shares, group } = trustedDealerKeygen({ min: 2, max: 3, labels: ["CFO", "director", "safe"] });
  const msg = new TextEncoder().encode('{"v":"purser.checkpoint/v1","n":7}');

  it("any two of the three sign; every signature verifies with noble and node:crypto under the one group key", () => {
    for (const ids of [[1, 2], [1, 3], [2, 3], [1, 2, 3]]) {
      const { sig } = run(shares, ids, msg);
      expect(ed25519.verify(sig, msg, group.groupPublicKey)).toBe(true);
      expect(nodeVerifies(sig, msg, group.groupPublicKey)).toBe(true);
    }
  });

  it("an existing Ed25519 key can be split, keeping its public key (verifiers change nothing)", () => {
    const { privateKey, publicKey } = generateKeyPairSync("ed25519");
    const seed = new Uint8Array(privateKey.export({ format: "der", type: "pkcs8" }).subarray(-32));
    const pub = new Uint8Array(publicKey.export({ format: "der", type: "spki" }).subarray(-32));
    const split = trustedDealerKeygen({ min: 2, max: 3, secret: ed25519SeedScalar(seed) });
    seed.fill(0);
    expect(toHex(split.group.groupPublicKey)).toBe(toHex(pub));
    const { sig } = run(split.shares, [2, 3], msg);
    expect(nodeVerify(null, msg, publicKey, sig)).toBe(true);
  });

  it("the dealer zeroes the secret it was given", () => {
    const secret = serializeScalar(12345n);
    trustedDealerKeygen({ min: 2, max: 3, secret });
    expect([...secret].every((b) => b === 0)).toBe(true);
  });
});

describe("refusals", { timeout: 30_000 }, () => {
  const { shares, group } = trustedDealerKeygen({ min: 2, max: 3, labels: ["CFO", "director", "safe"] });
  const msg = new TextEncoder().encode("terms_sha256=ab12");

  it("a forged signature share is detected and its signer named", () => {
    const { pkg, sigShares } = run(shares, [1, 3], msg);
    const forged: SignatureShare[] = sigShares.map((s) => (s.id === 3 ? { ...s, share: serializeScalar(BigInt(`0x${toHex(s.share.slice().reverse())}`) + 1n) } : s));
    expect(verifySignatureShare(group, pkg, forged[0]!)).toBe(true);
    expect(verifySignatureShare(group, pkg, forged[1]!)).toBe(false);
    const e = refusal(() => aggregate(group, pkg, forged));
    expect(e.code).toBe("bad_share");
    expect(e.participants).toEqual([3]);
    expect(e.message).toContain("safe");
  });

  it("a share made with another participant's key share is named too", () => {
    const signers = [shares[0]!, shares[1]!];
    const nonces = signers.map((s) => commit(s, msg));
    const pkg: SigningPackage = { groupPublicKey: group.groupPublicKey, message: msg, commitments: nonces.map((n) => n.commitment) };
    const honest = sign(signers[0]!, nonces[0]!, pkg);
    // Participant 2 signs with participant 3's key material under its own identifier.
    const impostor: KeyShare = { ...shares[2]!, id: 2 };
    expect(refusal(() => sign(impostor, nonces[1]!, pkg)).code).toBe("bad_share");
    const e = refusal(() => aggregate(group, pkg, [honest, { id: 2, share: serializeScalar(99n), packageDigest: honest.packageDigest }]));
    expect([e.code, e.participants]).toEqual(["bad_share", [2]]);
  });

  it("fewer than t participants: refused by the signer and by the coordinator", () => {
    const n1 = commit(shares[0]!, msg);
    const alone: SigningPackage = { groupPublicKey: group.groupPublicKey, message: msg, commitments: [n1.commitment] };
    expect(refusal(() => sign(shares[0]!, n1, alone)).code).toBe("too_few_participants");
    expect(n1.used).toBe(false); // refused before the nonces were touched
    const { pkg, sigShares } = run(shares, [1, 2], msg);
    const e = refusal(() => aggregate(group, pkg, [sigShares[0]!]));
    expect([e.code, e.participants]).toEqual(["too_few_participants", [2]]);
    expect(refusal(() => aggregate(group, { ...pkg, commitments: [pkg.commitments[0]!] }, [sigShares[0]!])).code).toBe("too_few_participants");
  });

  it("a commitment list that differs between participants is refused, naming who saw another one", () => {
    const signers = [shares[0]!, shares[1]!, shares[2]!];
    const nonces = signers.map((s) => commit(s, msg));
    const full: SigningPackage = { groupPublicKey: group.groupPublicKey, message: msg, commitments: nonces.map((n) => n.commitment) };
    // A coordinator shows participant 1 the list {1, 2} and participant 2 the list {1, 2, 3}.
    const forOne: SigningPackage = { ...full, commitments: full.commitments.slice(0, 2) };
    const s1 = sign(signers[0]!, nonces[0]!, forOne);
    const s2 = sign(signers[1]!, nonces[1]!, full);
    const e = refusal(() => aggregate(group, forOne, [s1, s2]));
    expect([e.code, e.participants]).toEqual(["commitment_list_mismatch", [2]]);
    // Signers given an unsorted or duplicated list refuse it.
    const n = commit(shares[0]!, msg), m = commit(shares[1]!, msg);
    expect(refusal(() => sign(shares[0]!, n, { ...full, commitments: [m.commitment, n.commitment] })).code).toBe("bad_commitment_list");
    expect(refusal(() => sign(shares[0]!, n, { ...full, commitments: [n.commitment, n.commitment] })).code).toBe("bad_commitment_list");
    // A list that does not carry the signer's own commitment, unchanged, is refused.
    const other = commit(shares[0]!, msg);
    expect(refusal(() => sign(shares[0]!, n, { ...full, commitments: [other.commitment, m.commitment] })).code).toBe("commitment_missing");
  });

  it("a nonce is used once: the second use is refused, its bytes are zeroed, and a spent-list refuses a restored copy", () => {
    const n1 = commit(shares[0]!, msg), n2 = commit(shares[1]!, msg);
    const pkg: SigningPackage = { groupPublicKey: group.groupPublicKey, message: msg, commitments: [n1.commitment, n2.commitment] };
    const secret = n1.exportSecret();
    sign(shares[0]!, n1, pkg);
    expect(n1.used).toBe(true);
    const again = refusal(() => sign(shares[0]!, n1, pkg));
    expect([again.code, again.participants]).toEqual(["nonce_reused", [1]]);
    expect(refusal(() => n1.exportSecret()).code).toBe("nonce_reused");
    // A copy of the nonces restored from somewhere (a backup of the nonce file) is refused by the spent-list.
    const restored = new SigningNonces(1, secret.hiding, secret.binding, n1.messageHash);
    const spent = new Set([commitmentId(n1.commitment)]);
    expect(refusal(() => sign(shares[0]!, restored, pkg, { spent })).code).toBe("nonce_reused");
  });

  it("nonces committed to one message are refused for another", () => {
    const n1 = commit(shares[0]!, msg), n2 = commit(shares[1]!, msg);
    const other = new TextEncoder().encode("terms_sha256=ff99");
    const pkg: SigningPackage = { groupPublicKey: group.groupPublicKey, message: other, commitments: [n1.commitment, n2.commitment] };
    expect(refusal(() => sign(shares[0]!, n1, pkg)).code).toBe("message_mismatch");
    expect(n1.used).toBe(false);
  });

  it("bad elements and scalars are refused: the identity, a small-order point, a non-canonical encoding, a scalar >= L", () => {
    expect(refusal(() => deserializeElement(ed25519.Point.ZERO.toBytes())).code).toBe("bad_element");
    const smallOrder = fromHex("26e8958fc2b227b045c3f489f2ef98f0d5dfac05d3c63339b13802886d53fc05", 32); // order 8
    expect(refusal(() => deserializeElement(smallOrder)).code).toBe("bad_element");
    const nonCanonical = fromHex("edffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff7f", 32); // y = p
    expect(refusal(() => deserializeElement(nonCanonical)).code).toBe("bad_element");
    const L = fromHex("edd3f55c1a631258d69cf7a2def9de1400000000000000000000000000000010", 32);
    const n = commit(shares[0]!, msg), m = commit(shares[1]!, msg);
    const pkg: SigningPackage = { groupPublicKey: group.groupPublicKey, message: msg, commitments: [n.commitment, m.commitment] };
    const s = sign(shares[0]!, n, pkg), t = sign(shares[1]!, m, pkg);
    expect(refusal(() => aggregate(group, pkg, [s, { ...t, share: L }])).code).toBe("bad_share");
  });

  it("bad parameters: t below 2, t above n, a VSS commitment of the wrong length", () => {
    expect(refusal(() => trustedDealerKeygen({ min: 1, max: 3 })).code).toBe("bad_parameters");
    expect(refusal(() => trustedDealerKeygen({ min: 4, max: 3 })).code).toBe("bad_parameters");
    expect(refusal(() => deriveGroupInfo(2, 3, [group.groupPublicKey])).code).toBe("bad_parameters");
  });
});

describe("distributed key generation (Pedersen with proofs of knowledge; not part of RFC 9591)", { timeout: 30_000 }, () => {
  const msg = new TextEncoder().encode("checkpoint 42");
  const labels = ["CFO", "director", "safe"];

  function dkg() {
    const r1 = [1, 2, 3].map((id) => dkgPart1(id, 2, 3));
    const pub1 = r1.map((r) => r.package);
    const r2 = r1.map((r) => dkgPart2(r.secret, pub1.filter((p) => p.id !== r.secret.id)));
    const shares = r1.map((r) => dkgPart3(r.secret, pub1, r2.flatMap((x) => x.packages.filter((p) => p.to === r.secret.id)), labels));
    return { r1, pub1, r2, shares };
  }

  it("three participants make a 2-of-3 key no one ever held; every pair signs a standard Ed25519 signature", () => {
    const { shares } = dkg();
    const gpk = toHex(shares[0]!.group.groupPublicKey);
    for (const s of shares) expect(toHex(s.group.groupPublicKey)).toBe(gpk);
    for (const s of shares) expect(s.group.participants.map((p) => toHex(p.publicKey))).toEqual(shares[0]!.group.participants.map((p) => toHex(p.publicKey)));
    for (const ids of [[1, 2], [1, 3], [2, 3]]) {
      const { sig } = run(shares, ids, msg);
      expect(nodeVerifies(sig, msg, shares[0]!.group.groupPublicKey)).toBe(true);
    }
  });

  it("a bad proof of knowledge and a share that does not match its sender's commitment are refused, naming the sender", () => {
    const r1 = [1, 2, 3].map((id) => dkgPart1(id, 2, 3));
    const pub1 = r1.map((r) => r.package);
    const forged = { ...pub1[1]!, proof: { ...pub1[1]!.proof, z: serializeScalar(7n) } };
    const e = refusal(() => dkgPart2(r1[0]!.secret, [forged, pub1[2]!]));
    expect([e.code, e.participants]).toEqual(["bad_proof", [2]]);
    const r2 = r1.map((r) => dkgPart2(r.secret, pub1.filter((p) => p.id !== r.secret.id)));
    const toOne = r2.flatMap((x) => x.packages.filter((p) => p.to === 1)).map((p) => (p.from === 3 ? { ...p, share: serializeScalar(5n) } : p));
    const e2 = refusal(() => dkgPart3(r1[0]!.secret, pub1, toOne, labels));
    expect([e2.code, e2.participants]).toEqual(["bad_share", [3]]);
  });
});
